"""Attempt lifecycle: deadlines, the stale-attempt sweeper and lazy closing of overdue attempts."""
import asyncio
import json
import uuid
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace

import pytest
from sqlalchemy import func, select

import src.app.main as app_main
import src.app.modules.attempts.routes_public as attempts_routes
import src.app.api.routes.precheck as precheck_routes
from src.app.models import (
    Attempt, AttemptAnswer, AttemptStatus, AuditLog, Exam, ProctoringEvent, Question, RoleEnum, Schedule,
    SeverityEnum,
)
from src.app.schemas import AttemptAnswerBase
import src.app.services.attempt_lifecycle as lifecycle


class _Stop(BaseException):
    pass


# ---------------------------------------------------------------------------------------------------------------------
# helpers
# ---------------------------------------------------------------------------------------------------------------------

def _exam(client, admin_headers, *, time_limit=1, max_attempts=1, proctoring=None, questions=2, title=None):
    payload = {
        "title": title or "Lifecycle Test",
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
    def _make(*, max_attempts=1, time_limit=1, proctoring=None, title=None):
        exam_id, question_ids = _exam(
            client, admin_headers, time_limit=time_limit, max_attempts=max_attempts, proctoring=proctoring, title=title
        )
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


# ---------------------------------------------------------------------------------------------------------------------
# E. C1b: never-verified, empty attempts on identity tests are removed at timeout (not scored 0 %)
# ---------------------------------------------------------------------------------------------------------------------

IDENTITY_EXAM = {"identity_required": True}
NO_LONGER_ACTIVE = "This attempt is no longer active. Please start the test again."


def _removal_logs(session_factory, attempt_id):
    session = session_factory()
    try:
        return session.scalars(
            select(AuditLog).where(
                AuditLog.action == lifecycle.AUDIT_ACTION_UNVERIFIED_TIMEOUT_REMOVED,
                AuditLog.resource_id == str(attempt_id),
            )
        ).all()
    finally:
        session.close()


def _assert_removed(session_factory, attempt_id, *, exam_id, learner_id, source, started):
    assert _load(session_factory, attempt_id) is None
    session = session_factory()
    try:
        assert session.scalar(
            select(func.count()).select_from(AttemptAnswer).where(AttemptAnswer.attempt_id == attempt_id)
        ) == 0
        assert session.scalar(
            select(func.count()).select_from(ProctoringEvent).where(ProctoringEvent.attempt_id == attempt_id)
        ) == 0
    finally:
        session.close()
    logs = _removal_logs(session_factory, attempt_id)
    assert len(logs) == 1
    log = logs[0]
    assert log.action == "ATTEMPT_REMOVED_UNVERIFIED_TIMEOUT"
    assert log.resource_type == "attempt"
    assert log.resource_id == str(attempt_id)
    assert log.user_id is None
    detail = json.loads(log.detail)
    assert detail["exam_id"] == str(exam_id)
    assert detail["user_id"] == str(learner_id)
    assert detail["source"] == source
    assert _parse(detail["deadline"]) == started + timedelta(seconds=60)
    assert detail["selfie_path"] is None and detail["id_doc_path"] is None


def _set_identity(session_factory, attempt_id, *, verified, passed_at):
    session = session_factory()
    try:
        attempt = session.get(Attempt, attempt_id)
        attempt.id_verified = verified
        attempt.identity_verified = verified
        attempt.precheck_passed_at = passed_at
        session.add(attempt)
        session.commit()
    finally:
        session.close()


@pytest.fixture()
def overdue_unverified_identity_attempt(timed_attempt, session_factory):
    """Identity-required 1-minute test (max_attempts=1), resolved, never verified, nothing saved, 120 s old."""
    exam_id, question_ids, attempt_id = timed_attempt(max_attempts=1, proctoring=IDENTITY_EXAM)
    started = _backdate(session_factory, attempt_id, 120)
    return SimpleNamespace(id=attempt_id, exam_id=exam_id, question_ids=question_ids, started_at=started)


def test_exam_requires_identity_defaults_to_true_without_config():
    assert lifecycle.exam_requires_identity(SimpleNamespace(proctoring_config=None, proctoring_config_rel=None)) is True
    assert lifecycle.exam_requires_identity(Exam(title="no config row")) is True
    assert lifecycle.exam_requires_identity(
        SimpleNamespace(proctoring_config={"identity_required": False}, proctoring_config_rel=None)
    ) is False


def test_identity_passed_in_time_uses_the_journey_definition():
    start = datetime(2026, 1, 1, tzinfo=timezone.utc)
    deadline = start + timedelta(minutes=1)

    def _attempt(id_verified=False, identity_verified=False, passed_at=None):
        return SimpleNamespace(id_verified=id_verified, identity_verified=identity_verified, precheck_passed_at=passed_at)

    assert lifecycle.identity_passed_in_time(_attempt(True, True, start + timedelta(seconds=10)), deadline) is True
    assert lifecycle.identity_passed_in_time(_attempt(False, True, start + timedelta(seconds=10)), deadline) is True
    # face matched but another check failed: verified flag set, precheck never passed -> not passed
    assert lifecycle.identity_passed_in_time(_attempt(False, True, None), deadline) is False
    assert lifecycle.identity_passed_in_time(_attempt(False, False, start + timedelta(seconds=10)), deadline) is False
    assert lifecycle.identity_passed_in_time(_attempt(True, True, deadline + timedelta(seconds=1)), deadline) is False
    assert lifecycle.identity_passed_in_time(_attempt(True, True, deadline + timedelta(seconds=1)), None) is True
    # naive timestamps are UTC
    assert lifecycle.identity_passed_in_time(_attempt(True, True, deadline.replace(tzinfo=None)), deadline) is True


def test_unverified_empty_attempt_on_identity_test_is_removed_by_sweeper(
    overdue_unverified_identity_attempt, client, learner_headers, learner_user, session_factory, monkeypatch
):
    attempt = overdue_unverified_identity_attempt
    session = session_factory()
    try:   # a non-answer row tied to the attempt: must be removed with it
        session.add(ProctoringEvent(
            attempt_id=attempt.id, event_type="PRECHECK_NOTE", severity=SeverityEnum.LOW, detail="x",
            occurred_at=datetime.now(timezone.utc),
        ))
        session.commit()
    finally:
        session.close()
    messages = []
    monkeypatch.setattr(lifecycle.logger, "info", lambda msg, *args, **_kw: messages.append(msg % args))

    assert _sweep(session_factory) == {"removed": 1}

    _assert_removed(
        session_factory, attempt.id, exam_id=attempt.exam_id, learner_id=learner_user.id, source="sweeper",
        started=attempt.started_at,
    )
    assert "Removed 1 never-verified empty attempt(s) at timeout" in messages
    assert _sweep(session_factory) == {}

    resolved = client.post("/api/attempts/resolve", headers=learner_headers, json={"exam_id": attempt.exam_id})
    assert resolved.status_code == 200, resolved.text
    assert resolved.json()["id"] != attempt.id
    assert resolved.json()["status"] == "IN_PROGRESS"


@pytest.mark.parametrize("path", ["get", "submit", "resolve", "create"])
def test_unverified_empty_attempt_removed_by_lazy_paths(
    path, overdue_unverified_identity_attempt, client, learner_headers, learner_user, session_factory
):
    attempt = overdue_unverified_identity_attempt
    if path == "get":
        response = client.get(f"/api/attempts/{attempt.id}", headers=learner_headers)
        assert response.status_code == 404
        assert response.json()["detail"] == "Attempt not found"
    elif path == "submit":
        response = client.post(f"/api/attempts/{attempt.id}/submit", headers=learner_headers)
        assert response.status_code == 404
        assert response.json()["detail"] == "Attempt not found"
    else:
        url = "/api/attempts/resolve" if path == "resolve" else "/api/attempts/"
        response = client.post(url, headers=learner_headers, json={"exam_id": attempt.exam_id})
        assert response.status_code == 200, response.text
        assert response.json()["id"] != attempt.id
        assert response.json()["status"] == "IN_PROGRESS"
    _assert_removed(
        session_factory, attempt.id, exam_id=attempt.exam_id, learner_id=learner_user.id, source=path,
        started=attempt.started_at,
    )


def test_identity_attempt_with_saved_answer_is_scored_not_removed(
    overdue_unverified_identity_attempt, session_factory
):
    attempt = overdue_unverified_identity_attempt
    session = session_factory()
    try:   # verified, answered, then identity reset: any saved row keeps the attempt
        session.add(AttemptAnswer(attempt_id=attempt.id, question_id=attempt.question_ids[0], answer="B"))
        session.commit()
    finally:
        session.close()

    assert _sweep(session_factory) == {"finalized": 1}
    assert _load(session_factory, attempt.id).status == AttemptStatus.SUBMITTED
    assert _removal_logs(session_factory, attempt.id) == []


def test_identity_passed_in_time_with_no_answers_is_scored(overdue_unverified_identity_attempt, session_factory):
    attempt = overdue_unverified_identity_attempt
    _set_identity(session_factory, attempt.id, verified=True, passed_at=attempt.started_at + timedelta(seconds=10))

    assert _sweep(session_factory) == {"finalized": 1}
    closed = _load(session_factory, attempt.id)
    assert closed.status == AttemptStatus.SUBMITTED
    assert closed.score == 0.0
    assert _removal_logs(session_factory, attempt.id) == []


def test_identity_passed_after_deadline_counts_as_not_passed(
    overdue_unverified_identity_attempt, learner_user, session_factory
):
    attempt = overdue_unverified_identity_attempt
    _set_identity(session_factory, attempt.id, verified=True, passed_at=attempt.started_at + timedelta(seconds=65))

    assert _sweep(session_factory) == {"removed": 1}
    _assert_removed(
        session_factory, attempt.id, exam_id=attempt.exam_id, learner_id=learner_user.id, source="sweeper",
        started=attempt.started_at,
    )


def test_non_identity_test_empty_attempt_is_scored_zero(timed_attempt, session_factory):
    _exam_id, _question_ids, attempt_id = timed_attempt(proctoring={"identity_required": False})
    _backdate(session_factory, attempt_id, 120)

    assert _sweep(session_factory) == {"finalized": 1}
    closed = _load(session_factory, attempt_id)
    assert closed.status == AttemptStatus.SUBMITTED
    assert closed.score == 0.0
    assert _removal_logs(session_factory, attempt_id) == []


def test_removed_attempt_identity_files_are_deleted(
    overdue_unverified_identity_attempt, session_factory, monkeypatch, tmp_path
):
    attempt = overdue_unverified_identity_attempt
    monkeypatch.setattr(lifecycle, "IDENTITY_STORAGE_DIR", tmp_path)
    mine = [tmp_path / f"{attempt.id}_selfie_1.bin", tmp_path / f"{attempt.id}_id_1.bin", tmp_path / f"{attempt.id}_2.bin"]
    other = tmp_path / f"{uuid.uuid4()}_selfie_1.bin"
    for path in [*mine, other]:
        path.write_bytes(b"x")

    assert _sweep(session_factory) == {"removed": 1}
    assert [path.exists() for path in mine] == [False, False, False]
    assert other.exists()


def test_removal_audit_detail_records_identity_paths(overdue_unverified_identity_attempt, session_factory):
    # A failed precheck stores images before deciding: the audit row is the only trace of them after the delete.
    attempt = overdue_unverified_identity_attempt
    selfie, id_doc = f"identity/{attempt.id}_selfie_1.bin", f"identity/{attempt.id}_id_1.bin"
    session = session_factory()
    try:
        row = session.get(Attempt, attempt.id)
        row.selfie_path, row.id_doc_path = selfie, id_doc
        session.commit()
    finally:
        session.close()

    assert _sweep(session_factory) == {"removed": 1}
    detail = json.loads(_removal_logs(session_factory, attempt.id)[0].detail)
    assert detail["selfie_path"] == selfie
    assert detail["id_doc_path"] == id_doc


def test_removal_audit_detail_stays_valid_json_within_the_column(overdue_unverified_identity_attempt, session_factory):
    attempt = overdue_unverified_identity_attempt
    session = session_factory()
    try:   # worst case: both paths at the column limit (512), full of characters JSON must escape
        row = session.get(Attempt, attempt.id)
        selfie, id_doc = '"\\' * 256, "\u00e9" * 512   # 512 chars each; escaped they need ~4 kB
        row.selfie_path, row.id_doc_path = selfie, id_doc
        session.commit()
    finally:
        session.close()

    assert _sweep(session_factory) == {"removed": 1}
    raw = _removal_logs(session_factory, attempt.id)[0].detail
    assert len(raw) <= 2048
    detail = json.loads(raw)
    assert set(detail) == {"exam_id", "user_id", "source", "deadline", "selfie_path", "id_doc_path"}
    assert detail["source"] == "sweeper"
    # the path values are shortened prefixes, the rest of the record is intact
    assert 0 < len(detail["id_doc_path"]) < len(id_doc) and id_doc.startswith(detail["id_doc_path"])
    assert selfie.startswith(detail["selfie_path"])
    assert detail["exam_id"] == str(attempt.exam_id)


def test_removed_attempt_get_is_404_and_resolve_starts_fresh(
    client, learner_headers, overdue_unverified_identity_attempt, session_factory
):
    attempt_id = overdue_unverified_identity_attempt.id
    lifecycle.sweep_overdue_attempts(session_factory=session_factory)
    assert client.get(f"/api/attempts/{attempt_id}", headers=learner_headers).status_code == 404
    resolved = client.post(
        "/api/attempts/resolve",
        json={"exam_id": str(overdue_unverified_identity_attempt.exam_id)},
        headers=learner_headers,
    )
    assert resolved.status_code == 200, resolved.text
    assert resolved.json()["id"] != str(attempt_id)
    assert resolved.json()["status"] == "IN_PROGRESS"


def _delete_attempt_elsewhere(session_factory, attempt_id):
    other = session_factory()
    try:
        other.delete(other.get(Attempt, attempt_id))
        other.commit()
    finally:
        other.close()


def test_precheck_on_removed_attempt_returns_409_not_500(
    timed_attempt, client, learner_headers, session_factory, monkeypatch
):
    # Default test (no identity): precheck runs straight to its final commit, also under PRECHECK_ALLOW_TEST_BYPASS.
    _exam_id, _question_ids, attempt_id = timed_attempt()
    original = precheck_routes._build_id_text_payload
    fired = []

    def _removed_mid_flight(*args, **kwargs):   # the sweeper removes the attempt while precheck is working
        fired.append(True)
        _delete_attempt_elsewhere(session_factory, attempt_id)
        return original(*args, **kwargs)

    monkeypatch.setattr(precheck_routes, "_build_id_text_payload", _removed_mid_flight)

    response = client.post(f"/api/precheck/{attempt_id}", headers=learner_headers, json={"lighting_score": 1.0})

    assert fired == [True]
    assert response.status_code == 409, response.text
    assert response.json() == {"detail": NO_LONGER_ACTIVE}
    assert _load(session_factory, attempt_id) is None


def test_verify_identity_on_removed_attempt_returns_409_not_500(
    timed_attempt, client, learner_headers, session_factory, monkeypatch
):
    _exam_id, _question_ids, attempt_id = timed_attempt(proctoring=IDENTITY_EXAM)
    fired = []

    def _face_present_then_removed(_raw):
        fired.append(True)
        _delete_attempt_elsewhere(session_factory, attempt_id)
        return True

    monkeypatch.setattr(attempts_routes.settings, "PRECHECK_ALLOW_TEST_BYPASS", True)
    monkeypatch.setattr(attempts_routes, "_face_present", _face_present_then_removed)
    monkeypatch.setattr(attempts_routes, "compute_live_face_signature", lambda _raw: [0.1, 0.2, 0.3])
    monkeypatch.setattr(attempts_routes, "_save_identity_photo", lambda *_a, **_k: None)

    response = client.post(
        f"/api/attempts/{attempt_id}/verify-identity",
        headers=learner_headers,
        json={"photo_base64": "data:image/jpeg;base64,AAAA"},
    )

    assert fired == [True]
    assert response.status_code == 409, response.text
    assert response.json() == {"detail": NO_LONGER_ACTIVE}
    assert _load(session_factory, attempt_id) is None


# ---------------------------------------------------------------------------------------------------------------------
# F. The timeout note is not a violation
# ---------------------------------------------------------------------------------------------------------------------

def _closed_attempts(timed_attempt, client, learner_headers, session_factory):
    """Two timeout-closed attempts on one exam: the first carries a new (LOW) note, the second a legacy MEDIUM one."""
    exam_id, _question_ids, first_id = timed_attempt(max_attempts=2)
    _backdate(session_factory, first_id, 120)
    assert _sweep(session_factory) == {"finalized": 1}
    second_id = _resolve(client, learner_headers, exam_id)
    assert second_id != first_id
    _backdate(session_factory, second_id, 120)
    assert _sweep(session_factory) == {"finalized": 1}
    session = session_factory()
    try:     # rows written before this fix are MEDIUM
        for note in session.scalars(
            select(ProctoringEvent).where(
                ProctoringEvent.attempt_id == second_id,
                ProctoringEvent.event_type == lifecycle.TIMEOUT_EVENT_TYPE,
            )
        ).all():
            note.severity = SeverityEnum.MEDIUM
        session.commit()
    finally:
        session.close()
    return exam_id, first_id, second_id


def _add_event(session_factory, attempt_id, event_type="FOCUS_LOSS", severity=SeverityEnum.MEDIUM):
    session = session_factory()
    try:
        session.add(ProctoringEvent(
            attempt_id=attempt_id, event_type=event_type, severity=severity, detail="x",
            occurred_at=datetime.now(timezone.utc),
        ))
        session.commit()
    finally:
        session.close()


def _csv_rows(response):
    import csv
    import io

    assert response.status_code == 200, response.text
    return list(csv.DictReader(io.StringIO(response.text)))


def test_timeout_note_not_counted_in_summary_lists_dashboard_or_reports(
    timed_attempt, client, admin_headers, learner_headers, session_factory
):
    exam_id, first_id, second_id = _closed_attempts(timed_attempt, client, learner_headers, session_factory)

    assert [n.severity for n in _timeout_notes(session_factory, first_id)] == [SeverityEnum.LOW]
    assert [n.severity for n in _timeout_notes(session_factory, second_id)] == [SeverityEnum.MEDIUM]

    for attempt_id in (first_id, second_id):
        summary = client.get(f"/api/proctoring/{attempt_id}/summary", headers=admin_headers)
        assert summary.status_code == 200, summary.text
        body = summary.json()
        assert body["total_events"] == 0
        assert body["serious_alerts"] == 0
        assert body["risk_score"] == 0
        assert body["severity_counts"] == {"HIGH": 0, "MEDIUM": 0, "LOW": 0}
        assert body["recent_events"] == []

        admin_summary = client.get(f"/api/proctoring/admin/sessions/{attempt_id}/summary", headers=admin_headers)
        assert admin_summary.status_code == 200, admin_summary.text
        assert admin_summary.json()["total_events"] == 0
        assert admin_summary.json()["risk_score"] == 0
        assert admin_summary.json()["timeline"] == []

        # the raw log still lists the note
        events = client.get(f"/api/proctoring/{attempt_id}/events", headers=admin_headers)
        assert events.status_code == 200, events.text
        assert [e["event_type"] for e in events.json()] == [lifecycle.TIMEOUT_EVENT_TYPE]

    listed = client.get("/api/attempts/", headers=admin_headers, params={"exam_id": exam_id})
    assert listed.status_code == 200, listed.text
    items = {item["id"]: item for item in listed.json()["items"]}
    assert set(items) == {first_id, second_id}
    for item in items.values():
        assert item["high_violations"] == 0
        assert item["med_violations"] == 0
    detail = client.get(f"/api/attempts/{second_id}", headers=admin_headers)
    assert detail.json()["med_violations"] == 0

    dashboard = client.get("/api/dashboard/", headers=admin_headers)
    assert dashboard.status_code == 200, dashboard.text
    data = dashboard.json()
    assert data["high_risk_attempts"] == 0
    assert data["medium_risk_attempts"] == 0
    assert data["recent_flagged_attempts"] == []
    assert [t["flagged_attempts"] for t in data["top_tests"]] == [0]

    sessions = client.get("/api/proctoring/admin/sessions", headers=admin_headers, params={"exam_id": exam_id})
    assert sessions.status_code == 200, sessions.text
    assert sessions.json()["items"] == []
    stats = client.get(f"/api/proctoring/admin/stats/{exam_id}", headers=admin_headers)
    assert stats.status_code == 200, stats.text
    assert stats.json()["proctored_attempts"] == 0
    assert stats.json()["event_type_totals"] == {}
    assert stats.json()["severity_totals"] == {"HIGH": 0, "MEDIUM": 0, "LOW": 0}

    alerts = {
        row["Attempt"]: row
        for row in _csv_rows(client.post("/api/reports/predefined/proctoring-alerts", headers=admin_headers))
    }
    assert alerts[first_id]["Medium Alerts"] == "0" and alerts[second_id]["Medium Alerts"] == "0"
    assert alerts[first_id]["High Alerts"] == "0"

    report = {row["Attempt"]: row for row in _csv_rows(client.get(f"/api/reports/test/{exam_id}", headers=admin_headers))}
    for attempt_id in (first_id, second_id):
        assert report[attempt_id]["Medium Alerts"] == "0"
        assert report[attempt_id]["Low Alerts"] == "0"
        assert report[attempt_id]["Total Events"] == "0"
        assert lifecycle.TIMEOUT_EVENT_TYPE in report[attempt_id]["Timeline"]     # the timeline keeps listing the note


def test_real_violation_still_counted(timed_attempt, client, admin_headers, learner_headers, session_factory):
    exam_id, first_id, second_id = _closed_attempts(timed_attempt, client, learner_headers, session_factory)
    _add_event(session_factory, first_id)

    summary = client.get(f"/api/proctoring/{first_id}/summary", headers=admin_headers).json()
    assert summary["total_events"] == 1
    assert summary["serious_alerts"] == 1
    assert summary["risk_score"] == 2
    assert [e["event_type"] for e in summary["recent_events"]] == ["FOCUS_LOSS"]

    listed = client.get("/api/attempts/", headers=admin_headers, params={"exam_id": exam_id}).json()["items"]
    med = {item["id"]: item["med_violations"] for item in listed}
    assert med == {first_id: 1, second_id: 0}

    data = client.get("/api/dashboard/", headers=admin_headers).json()
    assert data["medium_risk_attempts"] == 1
    assert [a["id"] for a in data["recent_flagged_attempts"]] == [first_id]
    assert [t["flagged_attempts"] for t in data["top_tests"]] == [1]

    sessions = client.get("/api/proctoring/admin/sessions", headers=admin_headers, params={"exam_id": exam_id}).json()
    assert [s["attempt_id"] for s in sessions["items"]] == [first_id]
    stats = client.get(f"/api/proctoring/admin/stats/{exam_id}", headers=admin_headers).json()
    assert stats["proctored_attempts"] == 1
    assert stats["event_type_totals"] == {"FOCUS_LOSS": 1}

    alerts = {
        row["Attempt"]: row
        for row in _csv_rows(client.post("/api/reports/predefined/proctoring-alerts", headers=admin_headers))
    }
    assert alerts[first_id]["Medium Alerts"] == "1" and alerts[second_id]["Medium Alerts"] == "0"
    report = {row["Attempt"]: row for row in _csv_rows(client.get(f"/api/reports/test/{exam_id}", headers=admin_headers))}
    assert report[first_id]["Medium Alerts"] == "1" and report[first_id]["Total Events"] == "1"


def test_positive_proctoring_certificate_not_blocked_by_timeout_note(
    timed_attempt, client, learner_headers, db, session_factory
):
    _exam_id, first_id, second_id = _closed_attempts(timed_attempt, client, learner_headers, session_factory)
    attempt = db.get(Attempt, second_id)
    ids = [db.get(Attempt, first_id).id, attempt.id]

    assert attempts_routes._attempt_ids_with_negative_proctoring_signal(db, ids) == set()
    assert attempts_routes._has_negative_proctoring_signal(attempt, db) is False

    _add_event(session_factory, second_id)
    db.expire_all()
    assert attempts_routes._attempt_ids_with_negative_proctoring_signal(db, ids) == {ids[1]}
    assert attempts_routes._has_negative_proctoring_signal(db.get(Attempt, second_id), db) is True


def test_attempt_report_ignores_timeout_note(timed_attempt, client, learner_headers, db, session_factory):
    from src.app.reporting.report_generator import build_attempt_report_data

    _exam_id, first_id, second_id = _closed_attempts(timed_attempt, client, learner_headers, session_factory)
    for attempt_id in (first_id, second_id):
        data = build_attempt_report_data(db, db.get(Attempt, attempt_id))
        metrics = {m["label"]: m["value"] for m in data["metrics"]}
        assert data["integrity_score"] == 100
        assert metrics["High severity"] == "0"
        assert metrics["Medium severity"] == "0"
        assert metrics["Total incidents"] == "0"
        assert data["timeline_rows"] == [] and data["breakdown_rows"] == []
        assert any("closed automatically" in point for point in data["summary_points"])

    _add_event(session_factory, first_id)
    db.expire_all()
    data = build_attempt_report_data(db, db.get(Attempt, first_id))
    assert {m["label"]: m["value"] for m in data["metrics"]}["Medium severity"] == "1"
    assert data["integrity_score"] < 100


# ---------------------------------------------------------------------------------------------------------------------
# G. Completion excludes attempts the timeout closed with nothing answered
# ---------------------------------------------------------------------------------------------------------------------

def _timed_out_empty_plus_submitted(timed_attempt, client, learner_headers, session_factory):
    """Exam A: closed by the sweeper with nothing answered. Exam B: a normal submit."""
    _exam_a, _questions_a, empty_id = timed_attempt(proctoring={"identity_required": False}, title="Exam A")
    _backdate(session_factory, empty_id, 120)
    assert _sweep(session_factory) == {"finalized": 1}
    _exam_b, questions_b, submitted_id = timed_attempt(proctoring={"identity_required": False}, title="Exam B")
    assert _answer(client, learner_headers, submitted_id, questions_b[0]).status_code == 200
    submit = client.post(f"/api/attempts/{submitted_id}/submit", headers=learner_headers)
    assert submit.status_code == 200, submit.text
    return empty_id, submitted_id


def test_learner_completion_excludes_timed_out_empty_attempt(timed_attempt, client, learner_headers, session_factory):
    _exam_id, _questions, empty_id = timed_attempt(proctoring={"identity_required": False})
    _backdate(session_factory, empty_id, 120)
    assert _sweep(session_factory) == {"finalized": 1}

    body = client.get("/api/dashboard/", headers=learner_headers).json()
    assert body["total_attempts"] == 1
    assert body["completed_attempts"] == 0
    assert body["in_progress_attempts"] == 0


def test_learner_completion_counts_the_normal_submit_next_to_a_timed_out_empty_one(
    timed_attempt, client, learner_headers, session_factory
):
    _timed_out_empty_plus_submitted(timed_attempt, client, learner_headers, session_factory)

    body = client.get("/api/dashboard/", headers=learner_headers).json()
    assert body["total_attempts"] == 2
    assert body["completed_attempts"] == 1
    assert body["in_progress_attempts"] == 0


def test_completion_counts_timed_out_attempt_with_answers(timed_attempt, client, learner_headers, session_factory):
    _exam_id, question_ids, attempt_id = timed_attempt(proctoring={"identity_required": False})
    assert _answer(client, learner_headers, attempt_id, question_ids[0]).status_code == 200
    _backdate(session_factory, attempt_id, 120)
    assert _sweep(session_factory) == {"finalized": 1}
    assert len(_timeout_notes(session_factory, attempt_id)) == 1

    body = client.get("/api/dashboard/", headers=learner_headers).json()
    assert body["total_attempts"] == 1
    assert body["completed_attempts"] == 1


def test_staff_dashboard_completed_uses_same_rule(timed_attempt, client, admin_headers, learner_headers, session_factory):
    _timed_out_empty_plus_submitted(timed_attempt, client, learner_headers, session_factory)

    learner = client.get("/api/dashboard/", headers=learner_headers).json()
    staff = client.get("/api/dashboard/", headers=admin_headers).json()
    assert staff["total_attempts"] == 2
    assert staff["completed_attempts"] == 1
    assert staff["completed_attempts"] == learner["completed_attempts"]
