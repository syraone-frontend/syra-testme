"""Attempt lifecycle: deadlines, the stale-attempt sweeper and lazy closing of overdue attempts."""
import asyncio
import uuid
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace

import pytest
from sqlalchemy import func, select

import src.app.main as app_main
import src.app.modules.attempts.routes_public as attempts_routes
from src.app.models import Attempt, AttemptStatus, ProctoringEvent, Question, RoleEnum, Schedule
from src.app.schemas import AttemptAnswerBase
import src.app.services.attempt_lifecycle as lifecycle


class _Stop(BaseException):
    pass


# ---------------------------------------------------------------------------------------------------------------------
# helpers
# ---------------------------------------------------------------------------------------------------------------------

def _exam(client, admin_headers, *, time_limit=1, max_attempts=1, proctoring=None, questions=2):
    payload = {
        "title": "Lifecycle Test",
        "exam_type": "MCQ",
        "status": "CLOSED",
        "max_attempts": max_attempts,
        "passing_score": 60,
    }
    if time_limit is not None:
        payload["time_limit_minutes"] = time_limit
    if proctoring is not None:
        payload["proctoring_config"] = proctoring
    response = client.post("/api/exams/", headers=admin_headers, json=payload)
    assert response.status_code == 200, response.text
    exam_id = response.json()["id"]
    question_ids = []
    for index in range(questions):
        question = client.post(
            "/api/questions/",
            headers=admin_headers,
            json={
                "exam_id": exam_id,
                "question_type": "MCQ",
                "text": f"Question {index + 1}: what is 2 + 2?",
                "options": ["3", "4"],
                "correct_answer": "B",
                "points": 1,
                "order": index,
            },
        )
        assert question.status_code == 200, question.text
        question_ids.append(question.json()["id"])
    published = client.put(f"/api/exams/{exam_id}", headers=admin_headers, json={"status": "OPEN"})
    assert published.status_code == 200, published.text
    return exam_id, question_ids


def _assign(client, admin_headers, exam_id, learner_id, db):
    response = client.post(
        "/api/schedules/",
        headers=admin_headers,
        json={
            "exam_id": exam_id,
            "user_id": str(learner_id),
            "scheduled_at": (datetime.now(timezone.utc) + timedelta(minutes=5)).isoformat(),
            "access_mode": "OPEN",
        },
    )
    assert response.status_code == 200, response.text
    schedule = db.get(Schedule, response.json()["id"])
    schedule.scheduled_at = datetime.now(timezone.utc) - timedelta(minutes=5)
    db.add(schedule)
    db.commit()
    db.refresh(schedule)
    return response.json()


def _resolve(client, learner_headers, exam_id):
    response = client.post("/api/attempts/resolve", headers=learner_headers, json={"exam_id": exam_id})
    assert response.status_code == 200, response.text
    return response.json()["id"]


def _backdate(session_factory, attempt_id, seconds):
    session = session_factory()
    try:
        attempt = session.get(Attempt, attempt_id)
        attempt.started_at = datetime.now(timezone.utc) - timedelta(seconds=seconds)
        session.add(attempt)
        session.commit()
        return attempt.started_at
    finally:
        session.close()


def _sweep(session_factory):
    return lifecycle.sweep_overdue_attempts(session_factory=session_factory)


def _load(session_factory, attempt_id):
    session = session_factory()
    try:
        return session.get(Attempt, attempt_id)
    finally:
        session.close()


def _timeout_notes(session_factory, attempt_id):
    session = session_factory()
    try:
        return session.scalars(
            select(ProctoringEvent).where(
                ProctoringEvent.attempt_id == attempt_id,
                ProctoringEvent.event_type == lifecycle.TIMEOUT_EVENT_TYPE,
            )
        ).all()
    finally:
        session.close()


def _parse(value):
    return datetime.fromisoformat(value.replace("Z", "+00:00"))


def _answer(client, learner_headers, attempt_id, question_id, answer="B"):
    return client.post(
        f"/api/attempts/{attempt_id}/answers",
        headers=learner_headers,
        json={"question_id": question_id, "answer": answer},
    )


@pytest.fixture()
def timed_attempt(client, admin_headers, learner_headers, learner_user, db):
    """A 1-minute, 2-question exam assigned to the learner, with a resolved IN_PROGRESS attempt."""
    def _make(*, max_attempts=1, time_limit=1):
        exam_id, question_ids = _exam(client, admin_headers, time_limit=time_limit, max_attempts=max_attempts)
        _assign(client, admin_headers, exam_id, learner_user.id, db)
        attempt_id = _resolve(client, learner_headers, exam_id)
        return exam_id, question_ids, attempt_id

    return _make


# ---------------------------------------------------------------------------------------------------------------------
# A. Loop and pure helpers (no DB)
# ---------------------------------------------------------------------------------------------------------------------

def test_stale_attempt_loop_sweeps_immediately_then_every_minute(monkeypatch):
    events = []
    monkeypatch.setattr(app_main, "_auto_submit_stale_attempts", lambda: events.append("sweep"))

    async def fake_sleep(seconds):
        events.append(("sleep", seconds))
        if sum(1 for event in events if event != "sweep") >= 3:
            raise _Stop()

    with pytest.raises(_Stop):
        asyncio.run(app_main._stale_attempt_cleanup_loop(sleep=fake_sleep))
    # First run 5 s after startup (not 30 min), then every 60 s.
    assert events == [("sleep", 5), "sweep", ("sleep", 60), "sweep", ("sleep", 60)]


def test_stale_attempt_loop_keeps_running_after_sweep_error(monkeypatch):
    calls = []

    def boom():
        calls.append(1)
        raise RuntimeError("db down")

    monkeypatch.setattr(app_main, "_auto_submit_stale_attempts", boom)

    async def fake_sleep(_seconds):
        if len(calls) >= 2:
            raise _Stop()

    with pytest.raises(_Stop):
        asyncio.run(app_main._stale_attempt_cleanup_loop(sleep=fake_sleep))
    assert len(calls) == 2


def test_deadline_helpers_timed_untimed_and_missing_start():
    start = datetime(2026, 9, 21, 10, 0, 0, tzinfo=timezone.utc)

    timed = SimpleNamespace(started_at=start, exam=SimpleNamespace(time_limit=1))
    deadline = start + timedelta(minutes=1)
    close_at = deadline + lifecycle.SUBMIT_GRACE
    assert lifecycle.SUBMIT_GRACE == timedelta(seconds=30)
    assert lifecycle.time_limit_minutes(timed.exam) == 1
    assert lifecycle.attempt_deadline(timed) == deadline
    assert lifecycle.close_at_from(start, 1) == close_at
    assert lifecycle.attempt_is_overdue(timed, close_at) is False
    assert lifecycle.attempt_is_overdue(timed, close_at + timedelta(microseconds=1)) is True

    for limit in (None, 0):
        untimed = SimpleNamespace(started_at=start, exam=SimpleNamespace(time_limit=limit))
        assert lifecycle.time_limit_minutes(untimed.exam) is None
        assert lifecycle.attempt_deadline(untimed) == start + timedelta(hours=24)
        assert lifecycle.close_at_from(start, lifecycle.time_limit_minutes(untimed.exam)) == start + timedelta(hours=24)
        assert lifecycle.attempt_is_overdue(untimed, start + timedelta(hours=24)) is False
        assert lifecycle.attempt_is_overdue(untimed, start + timedelta(hours=24, microseconds=1)) is True
    assert lifecycle.UNTIMED_MAX_DURATION == timedelta(hours=24)
    assert lifecycle.time_limit_minutes(None) is None

    missing = SimpleNamespace(started_at=None, exam=SimpleNamespace(time_limit=1))
    assert lifecycle.attempt_deadline(missing) is None
    assert lifecycle.attempt_is_overdue(missing, start + timedelta(days=365)) is False

    naive = SimpleNamespace(started_at=start.replace(tzinfo=None), exam=SimpleNamespace(time_limit=1))
    assert lifecycle.attempt_deadline(naive) == deadline
    assert lifecycle.attempt_is_overdue(naive, close_at + timedelta(seconds=1)) is True


def test_deadline_helpers_treat_naive_started_at_as_utc():
    naive = datetime(2026, 9, 21, 19, 28, 59)               # naive = UTC
    aware_now = datetime(2026, 9, 21, 20, 29, 30, tzinfo=timezone.utc)
    assert lifecycle.deadline_from(naive, 60) == datetime(2026, 9, 21, 20, 28, 59, tzinfo=timezone.utc)
    assert lifecycle.is_overdue_from(naive, 60, aware_now) is True     # 31 s past the deadline, grace is 30 s
    assert lifecycle.is_overdue_from(naive, 60, aware_now - timedelta(seconds=2)) is False


# ---------------------------------------------------------------------------------------------------------------------
# B. Sweeper
# ---------------------------------------------------------------------------------------------------------------------

def test_sweeper_closes_at_deadline_and_scores_saved_answers(timed_attempt, client, learner_headers, session_factory):
    _exam_id, question_ids, attempt_id = timed_attempt()
    assert _answer(client, learner_headers, attempt_id, question_ids[0]).status_code == 200
    started = _backdate(session_factory, attempt_id, 120)

    assert _sweep(session_factory) == {"finalized": 1}

    attempt = _load(session_factory, attempt_id)
    assert attempt.status == AttemptStatus.SUBMITTED
    assert attempt.submitted_at == started + timedelta(seconds=60)
    assert attempt.score == 50.0
    notes = _timeout_notes(session_factory, attempt_id)
    assert len(notes) == 1
    assert notes[0].meta["source"] == "sweeper"
    assert notes[0].meta["answered_count"] == 1

    assert _sweep(session_factory) == {}


def test_sweeper_leaves_attempt_inside_grace_open(timed_attempt, session_factory):
    _exam_id, _question_ids, attempt_id = timed_attempt()
    _backdate(session_factory, attempt_id, 75)

    assert _sweep(session_factory) == {}
    assert _load(session_factory, attempt_id).status == AttemptStatus.IN_PROGRESS
    assert _timeout_notes(session_factory, attempt_id) == []


def test_sweeper_skips_row_locked_by_concurrent_request(timed_attempt, session_factory):
    _exam_id, _question_ids, attempt_id = timed_attempt()
    _backdate(session_factory, attempt_id, 120)

    holder = session_factory()
    try:
        assert holder.scalar(select(Attempt).where(Attempt.id == attempt_id).with_for_update()) is not None
        assert _sweep(session_factory) == {"skipped": 1}
        assert _load(session_factory, attempt_id).status == AttemptStatus.IN_PROGRESS
    finally:
        holder.rollback()
        holder.close()

    assert _sweep(session_factory) == {"finalized": 1}
    assert _load(session_factory, attempt_id).status == AttemptStatus.SUBMITTED


def test_untimed_attempt_closes_after_24_hours(timed_attempt, session_factory):
    _exam_id, _question_ids, attempt_id = timed_attempt(time_limit=None)

    _backdate(session_factory, attempt_id, 23 * 3600)
    assert _sweep(session_factory) == {}
    assert _load(session_factory, attempt_id).status == AttemptStatus.IN_PROGRESS

    started = _backdate(session_factory, attempt_id, 25 * 3600)
    assert _sweep(session_factory) == {"finalized": 1}
    attempt = _load(session_factory, attempt_id)
    assert attempt.status == AttemptStatus.SUBMITTED
    assert attempt.submitted_at == started + timedelta(hours=24)


def test_main_wrapper_uses_patched_session_factory(timed_attempt, session_factory):
    # The `client` fixture (through timed_attempt) patches src.app.main.SessionLocal to the test database.
    _exam_id, _question_ids, attempt_id = timed_attempt()
    started = _backdate(session_factory, attempt_id, 120)

    app_main._auto_submit_stale_attempts()

    attempt = _load(session_factory, attempt_id)
    assert attempt.status == AttemptStatus.SUBMITTED
    assert attempt.submitted_at == started + timedelta(seconds=60)


# ---------------------------------------------------------------------------------------------------------------------
# C. Late submit and answers
# ---------------------------------------------------------------------------------------------------------------------

def test_late_submit_finalizes_with_deadline_and_saved_answers(
    timed_attempt, client, learner_headers, session_factory, monkeypatch
):
    _exam_id, question_ids, attempt_id = timed_attempt()
    notified = []
    real_notify = attempts_routes._notify_attempt_result

    def spy_notify(db, attempt, *, result_kind):
        notified.append((str(attempt.id), result_kind, attempt.score))
        return real_notify(db, attempt, result_kind=result_kind)

    monkeypatch.setattr(attempts_routes, "_notify_attempt_result", spy_notify)
    assert _answer(client, learner_headers, attempt_id, question_ids[0]).status_code == 200
    started = _backdate(session_factory, attempt_id, 180)

    late_answer = _answer(client, learner_headers, attempt_id, question_ids[1])
    assert late_answer.status_code == 409
    assert late_answer.json()["detail"] == "Time limit exceeded"

    submitted = client.post(f"/api/attempts/{attempt_id}/submit", headers=learner_headers)
    assert submitted.status_code == 200, submitted.text
    body = submitted.json()
    assert body["status"] == "SUBMITTED"
    assert body["score"] == 50.0
    assert _parse(body["submitted_at"]) == started + timedelta(seconds=60)

    attempt = _load(session_factory, attempt_id)
    assert attempt.status == AttemptStatus.SUBMITTED
    assert attempt.submitted_at == started + timedelta(seconds=60)
    notes = _timeout_notes(session_factory, attempt_id)
    assert [note.meta["source"] for note in notes] == ["submit"]

    # Same "Attempt result available" notification call as a normal submit.
    assert notified == [(attempt_id, "scored", 50.0)]

    again = client.post(f"/api/attempts/{attempt_id}/submit", headers=learner_headers)
    assert again.status_code == 400
    assert again.json()["detail"] == "Attempt already submitted"


def test_paused_late_submit_still_returns_409(timed_attempt, client, admin_headers, learner_headers, session_factory):
    _exam_id, _question_ids, attempt_id = timed_attempt()
    paused = client.post(f"/api/proctoring/{attempt_id}/pause", headers=admin_headers)
    assert paused.status_code == 200, paused.text
    _backdate(session_factory, attempt_id, 120)

    submitted = client.post(f"/api/attempts/{attempt_id}/submit", headers=learner_headers)
    assert submitted.status_code == 409
    assert submitted.json()["detail"] == "Attempt is paused"
    assert _load(session_factory, attempt_id).status == AttemptStatus.IN_PROGRESS
    assert _timeout_notes(session_factory, attempt_id) == []

    # Pause never stopped the clock: the sweeper still closes it (design open question 1).
    assert _sweep(session_factory) == {"finalized": 1}
    assert _load(session_factory, attempt_id).status == AttemptStatus.SUBMITTED


def test_submit_inside_grace_is_a_normal_submit(timed_attempt, client, learner_headers, session_factory):
    _exam_id, _question_ids, attempt_id = timed_attempt()
    started = _backdate(session_factory, attempt_id, 75)

    submitted = client.post(f"/api/attempts/{attempt_id}/submit", headers=learner_headers)
    assert submitted.status_code == 200, submitted.text
    assert submitted.json()["status"] == "SUBMITTED"
    assert _parse(submitted.json()["submitted_at"]) > started + timedelta(seconds=60)
    assert _timeout_notes(session_factory, attempt_id) == []


def test_untimed_answer_save_after_24_hours_is_409(timed_attempt, client, learner_headers, session_factory):
    _exam_id, question_ids, attempt_id = timed_attempt(time_limit=None)

    _backdate(session_factory, attempt_id, 23 * 3600)
    assert _answer(client, learner_headers, attempt_id, question_ids[0]).status_code == 200

    _backdate(session_factory, attempt_id, 25 * 3600)
    late = _answer(client, learner_headers, attempt_id, question_ids[1])
    assert late.status_code == 409
    assert late.json()["detail"] == "Time limit exceeded"
    # A save never finalizes: the attempt stays open until submit, GET, resolve, create or the sweeper closes it.
    assert _load(session_factory, attempt_id).status == AttemptStatus.IN_PROGRESS
    assert _timeout_notes(session_factory, attempt_id) == []


def test_answer_save_with_naive_started_at_does_not_raise():
    # Postgres timestamptz always comes back tz-aware, so a naive started_at (SQLite paths, legacy rows) can only be
    # produced with a session double, like the existing test_submit_answer_* tests.
    attempt_id = uuid.uuid4()
    user_id = uuid.uuid4()
    exam_id = uuid.uuid4()
    question_id = uuid.uuid4()
    naive_started_at = datetime.now(timezone.utc).replace(tzinfo=None) - timedelta(minutes=5)
    attempt = Attempt(
        id=attempt_id,
        user_id=user_id,
        exam_id=exam_id,
        status=AttemptStatus.IN_PROGRESS,
        started_at=naive_started_at,
    )
    attempt.__dict__["exam"] = SimpleNamespace(time_limit=60, proctoring_config={}, settings={})
    question = Question(id=question_id, exam_id=exam_id)
    current_user = SimpleNamespace(id=user_id, role=RoleEnum.LEARNER)

    class DummySession:
        def __init__(self):
            self.saved = None

        def get(self, model, _key):
            if model is Attempt:
                return attempt
            if model is Question:
                return question
            return None

        def scalar(self, _query):
            return self.saved

        def add(self, obj):
            if isinstance(obj, attempts_routes.AttemptAnswer):
                self.saved = obj

        def commit(self):
            pass

        def rollback(self):
            pass

        def refresh(self, _obj):
            pass

    db = DummySession()
    saved = attempts_routes.submit_answer(
        str(attempt_id),
        AttemptAnswerBase(question_id=question_id, answer="B"),
        db=db,
        current=current_user,
    )
    assert saved is db.saved
    assert saved.answer == "B"
    assert attempt.status == AttemptStatus.IN_PROGRESS


# ---------------------------------------------------------------------------------------------------------------------
# D. Lazy expiry
# ---------------------------------------------------------------------------------------------------------------------

def _assert_get_finalizes(client, headers, attempt_id, started, session_factory):
    response = client.get(f"/api/attempts/{attempt_id}", headers=headers)
    assert response.status_code == 200, response.text
    assert response.json()["status"] == "SUBMITTED"
    assert _parse(response.json()["submitted_at"]) == started + timedelta(seconds=60)
    notes = _timeout_notes(session_factory, attempt_id)
    assert [note.meta["source"] for note in notes] == ["get"]

    repeated = client.get(f"/api/attempts/{attempt_id}", headers=headers)
    assert repeated.status_code == 200
    assert repeated.json()["status"] == "SUBMITTED"
    assert len(_timeout_notes(session_factory, attempt_id)) == 1


def test_get_attempt_finalizes_overdue_attempt(timed_attempt, client, learner_headers, session_factory):
    _exam_id, _question_ids, attempt_id = timed_attempt()
    started = _backdate(session_factory, attempt_id, 120)
    _assert_get_finalizes(client, learner_headers, attempt_id, started, session_factory)


def test_admin_get_also_finalizes(timed_attempt, client, admin_headers, session_factory):
    _exam_id, _question_ids, attempt_id = timed_attempt()
    started = _backdate(session_factory, attempt_id, 120)
    _assert_get_finalizes(client, admin_headers, attempt_id, started, session_factory)


def test_resolve_with_overdue_attempt_applies_max_attempts(timed_attempt, client, learner_headers, session_factory):
    exam_id, _question_ids, attempt_id = timed_attempt(max_attempts=1)
    _backdate(session_factory, attempt_id, 120)

    response = client.post("/api/attempts/resolve", headers=learner_headers, json={"exam_id": exam_id})
    assert response.status_code == 400
    # VerifyIdentityPage.jsx compares this text with an English literal: it must stay untranslated and unchanged.
    assert response.json()["detail"] == "Max attempts reached"

    assert _load(session_factory, attempt_id).status == AttemptStatus.SUBMITTED
    assert [note.meta["source"] for note in _timeout_notes(session_factory, attempt_id)] == ["resolve"]


def test_resolve_with_overdue_attempt_starts_new_when_retake_allowed(
    timed_attempt, client, learner_headers, session_factory
):
    exam_id, _question_ids, attempt_id = timed_attempt(max_attempts=2)
    _backdate(session_factory, attempt_id, 120)

    response = client.post("/api/attempts/resolve", headers=learner_headers, json={"exam_id": exam_id})
    assert response.status_code == 200, response.text
    assert response.json()["id"] != attempt_id
    assert response.json()["status"] == "IN_PROGRESS"
    assert _load(session_factory, attempt_id).status == AttemptStatus.SUBMITTED


def test_create_endpoint_closes_overdue_attempt_before_creating(
    timed_attempt, client, learner_headers, learner_user, session_factory
):
    exam_id, _question_ids, attempt_id = timed_attempt(max_attempts=2)
    _backdate(session_factory, attempt_id, 120)

    response = client.post("/api/attempts/", headers=learner_headers, json={"exam_id": exam_id})
    assert response.status_code == 200, response.text
    assert response.json()["id"] != attempt_id
    assert response.json()["status"] == "IN_PROGRESS"
    assert _load(session_factory, attempt_id).status == AttemptStatus.SUBMITTED

    session = session_factory()
    try:
        in_progress = session.scalar(
            select(func.count(Attempt.id)).where(
                Attempt.user_id == learner_user.id,
                Attempt.status == AttemptStatus.IN_PROGRESS,
            )
        )
    finally:
        session.close()
    assert in_progress == 1
