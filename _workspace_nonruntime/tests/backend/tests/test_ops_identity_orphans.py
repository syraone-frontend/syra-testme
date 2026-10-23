import json
import uuid
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace

import pytest
from sqlalchemy import func, select, update
from sqlalchemy.exc import DataError, OperationalError

import src.app.services.attempt_lifecycle as lifecycle
from src.app.models import (
    Attempt,
    AttemptAnswer,
    AttemptStatus,
    AuditLog,
    Course,
    CourseStatus,
    Exam,
    ExamStatus,
    ExamType,
    Node,
    ProctoringEvent,
    Question,
    RoleEnum,
    Schedule,
    SeverityEnum,
)
from src.app.ops import identity_orphans_repair as repair
from src.app.services.normalized_relations import set_exam_proctoring

SINCE = "2026-08-17"
RECENT = datetime(2026, 9, 21, 9, 0, tzinfo=timezone.utc)
OLD = datetime(2026, 8, 1, 9, 0, tzinfo=timezone.utc)
LIMIT_MINUTES = 30
REMOVAL_ACTION = "ATTEMPT_REMOVED_UNVERIFIED_TIMEOUT"


# ---------------------------------------------------------------------------------------------------------------------
# fixtures
# ---------------------------------------------------------------------------------------------------------------------

def _exam(db, node, owner, title, *, identity, max_attempts=1):
    """identity: True / False set the stored config; None leaves the exam without any proctoring config row."""
    exam = Exam(
        node_id=node.id,
        title=title,
        type=ExamType.MCQ,
        status=ExamStatus.OPEN,
        time_limit=LIMIT_MINUTES,
        max_attempts=max_attempts,
        created_by_id=owner.id,
    )
    if identity is not None:
        set_exam_proctoring(exam, {"identity_required": identity})
    db.add(exam)
    db.flush()
    return exam


def _learner(make_user, admin_user, tag):
    return make_user(
        email=f"{tag}@corp.test",
        name=f"Learner {tag}",
        user_id=f"LRN-{tag}".upper(),
        role=RoleEnum.LEARNER,
        created_by_id=admin_user.id,
    )


def _note(attempt, *, severity=SeverityEnum.LOW, event_type=lifecycle.TIMEOUT_EVENT_TYPE):
    return ProctoringEvent(
        attempt_id=attempt.id,
        event_type=event_type,
        severity=severity,
        detail="Attempt auto-submitted after timeout",
        meta={"source": "legacy"},
        occurred_at=attempt.submitted_at or attempt.started_at,
    )


def _legacy_attempt(
    db, exam, learner, started_at, *, status=AttemptStatus.SUBMITTED, timeout_note=True, severity=SeverityEnum.MEDIUM
):
    """The state the old sweeper left behind: closed at the deadline with score 0 and a timeout note."""
    closed = status != AttemptStatus.IN_PROGRESS
    attempt = Attempt(
        exam_id=exam.id,
        user_id=learner.id,
        status=status,
        score=0.0 if closed else None,
        started_at=started_at,
        submitted_at=started_at + timedelta(minutes=LIMIT_MINUTES) if closed else None,
    )
    db.add(attempt)
    db.flush()
    if timeout_note:
        db.add(_note(attempt, severity=severity))
    db.flush()
    return attempt


@pytest.fixture()
def world(db, admin_user, make_user, tmp_path, monkeypatch):
    """Cases a..j on three exams, plus the expected selection."""
    monkeypatch.setattr(lifecycle, "IDENTITY_STORAGE_DIR", tmp_path / "identity")
    now = datetime.now(timezone.utc)
    course = Course(title="Course", description="", status=CourseStatus.PUBLISHED, created_by_id=admin_user.id,
                    created_at=now, updated_at=now)
    db.add(course)
    db.flush()
    node = Node(course_id=course.id, title="Module 1", order=0, created_at=now, updated_at=now)
    db.add(node)
    db.flush()

    e1 = _exam(db, node, admin_user, "Identity exam", identity=True)
    e2 = _exam(db, node, admin_user, "Default config exam", identity=None)
    e3 = _exam(db, node, admin_user, "No identity exam", identity=False)
    assert e2.proctoring_config_rel is None   # the case that proves the Python predicate (SQL join would miss it)
    question = Question(exam_id=e1.id, type=ExamType.MCQ, text="2 + 2?", options=["3", "4"], correct_answer="B",
                        points=1, order=0)
    db.add(question)
    db.flush()

    learners = {tag: _learner(make_user, admin_user, tag) for tag in "abcdefghij"}
    a = _legacy_attempt(db, e1, learners["a"], RECENT)                                    # orphan, legacy MEDIUM note
    h = _legacy_attempt(db, e2, learners["h"], RECENT + timedelta(hours=1), severity=SeverityEnum.LOW)
    b = _legacy_attempt(db, e1, learners["b"], RECENT)                                    # one saved answer
    db.add(AttemptAnswer(attempt_id=b.id, question_id=question.id, answer="B"))
    c = _legacy_attempt(db, e1, learners["c"], RECENT)                                    # identity passed in time
    c.id_verified = c.identity_verified = True
    c.precheck_passed_at = RECENT + timedelta(minutes=5)
    d = _legacy_attempt(db, e3, learners["d"], RECENT)                                    # identity not required
    e = _legacy_attempt(db, e1, learners["e"], RECENT, timeout_note=False)                # no timeout note
    f = _legacy_attempt(db, e1, learners["f"], RECENT, status=AttemptStatus.IN_PROGRESS, timeout_note=False)
    g = _legacy_attempt(db, e1, learners["g"], OLD)                                       # before --since
    i = _legacy_attempt(db, e1, learners["i"], RECENT, status=AttemptStatus.GRADED)       # a human graded it
    j = _legacy_attempt(db, e1, learners["j"], RECENT)                                    # certificate review exists
    db.add(_note(j, event_type="CERTIFICATE_REVIEW_APPROVED"))
    for tag in "ah":
        learner = learners[tag]
        db.add(Schedule(exam_id=e1.id if tag == "a" else e2.id, user_id=learner.id,
                        scheduled_at=now - timedelta(days=60)))
    db.commit()
    return SimpleNamespace(
        e1=e1, e2=e2, e3=e3, question=question, learners=learners,
        a=a, b=b, c=c, d=d, e=e, f=f, g=g, h=h, i=i, j=j,
        orphans={a.id, h.id},
        untouched={b.id, c.id, d.id, e.id, f.id, g.id, i.id, j.id},
    )


def _plan_ids(session_factory, since=SINCE):
    with session_factory() as session:
        plan = repair.build_plan(session, repair.parse_since(since))
        session.rollback()
    return {item.attempt_id for item in plan.items}, plan


def _attempt_ids(session_factory):
    with session_factory() as session:
        return set(session.scalars(select(Attempt.id)))


def _removal_logs(session_factory):
    with session_factory() as session:
        return list(session.scalars(select(AuditLog).where(AuditLog.action == REMOVAL_ACTION)))


def _count(session_factory, model):
    with session_factory() as session:
        return session.scalar(select(func.count()).select_from(model))


# ---------------------------------------------------------------------------------------------------------------------
# selection
# ---------------------------------------------------------------------------------------------------------------------

def test_plan_selects_exactly_identity_orphans(session_factory, world):
    ids, plan = _plan_ids(session_factory)

    assert ids == world.orphans
    assert world.h.id in ids   # the exam without a config row counts as identity-required
    assert plan.skipped == {
        "graded": 1,
        "has_answers": 1,
        "certificate_review": 1,
        "identity_not_required": 1,
        "identity_passed_in_time": 1,
    }


def test_predicate_is_the_shared_runtime_predicate(session_factory, world, monkeypatch):
    assert _plan_ids(session_factory)[0] == world.orphans

    for name, always in (
        ("identity_passed_in_time", lambda attempt, deadline: True),
        ("exam_requires_identity", lambda exam: False),
        ("attempt_has_answers", lambda db, attempt_id: True),
    ):
        with monkeypatch.context() as patched:
            patched.setattr(lifecycle, name, always)
            assert _plan_ids(session_factory)[0] == set(), name

    seen = []
    original = lifecycle.attempt_deadline
    monkeypatch.setattr(lifecycle, "attempt_deadline", lambda attempt: seen.append(attempt.id) or original(attempt))
    assert _plan_ids(session_factory)[0] == world.orphans
    assert set(seen) >= world.orphans


def test_since_filter_excludes_older_attempts(session_factory, world):
    assert world.g.id not in _plan_ids(session_factory, "2026-08-17")[0]
    assert world.g.id in _plan_ids(session_factory, "2026-08-01")[0]
    assert _plan_ids(session_factory, "2026-09-22")[0] == set()   # started 2026-09-21 09:00 and 10:00 UTC


# ---------------------------------------------------------------------------------------------------------------------
# dry run
# ---------------------------------------------------------------------------------------------------------------------

def test_dry_run_is_read_only(session_factory, db, world, capsys):
    before = (_attempt_ids(session_factory), _count(session_factory, ProctoringEvent), _count(session_factory, AuditLog))

    code = repair.main(["--since", SINCE], session_factory=session_factory)

    out = capsys.readouterr().out
    assert code == 0
    assert out.startswith("Target database: ")
    assert "DRY RUN" in out
    for attempt, learner_tag, exam in ((world.a, "a", world.e1), (world.h, "h", world.e2)):
        line = next(row for row in out.splitlines() if str(attempt.id) in row)
        assert f"{learner_tag}@corp.test" in line
        assert attempt.started_at.strftime("%Y-%m-%d %H:%M") in line
        assert exam.title in out
    for other in world.untouched:
        assert str(other) not in out
    assert "assword" not in out
    assert before == (_attempt_ids(session_factory), _count(session_factory, ProctoringEvent), _count(session_factory, AuditLog))


def test_dry_run_runs_in_a_read_only_transaction(session_factory, world, monkeypatch, capsys):
    def sneaky_plan(session, since):
        session.execute(update(Attempt).values(score=100.0))

    monkeypatch.setattr(repair, "build_plan", sneaky_plan)

    code = repair.main(["--since", SINCE], session_factory=session_factory)

    assert code == 2   # Postgres rejected the write; the run ends with a summary, not a traceback
    assert "read-only" in capsys.readouterr().err.lower()
    with session_factory() as session:
        assert session.scalar(select(func.max(Attempt.score))) == 0.0


@pytest.mark.parametrize("argv", [[], ["--since", "17-08-2026"], ["--since", "2026-13-40"], ["--since", SINCE, "--bogus"]])
def test_usage_errors_exit_1_without_touching_the_database(argv, session_factory, world, capsys):
    assert repair.main(argv, session_factory=session_factory) == 1
    captured = capsys.readouterr()
    assert captured.err.startswith("error: ")
    assert "Target database" not in captured.out


def test_apply_without_backup_json_is_a_usage_error_and_deletes_nothing(session_factory, world, capsys):
    code = repair.main(["--since", SINCE, "--apply"], session_factory=session_factory)

    captured = capsys.readouterr()
    assert code == 1
    assert captured.err.startswith("error: ")
    assert "--backup-json" in captured.err and "required" in captured.err
    assert "Target database" not in captured.out
    assert _attempt_ids(session_factory) == world.orphans | world.untouched
    assert _removal_logs(session_factory) == []


# ---------------------------------------------------------------------------------------------------------------------
# apply
# ---------------------------------------------------------------------------------------------------------------------

def test_apply_deletes_orphans_and_writes_system_audit_rows(session_factory, world, tmp_path, capsys):
    identity_dir = lifecycle.IDENTITY_STORAGE_DIR
    identity_dir.mkdir(parents=True)
    (identity_dir / f"{world.a.id}_selfie.jpg").write_bytes(b"x")
    (identity_dir / f"{world.b.id}_selfie.jpg").write_bytes(b"x")   # not removed: that attempt stays

    code = repair.main(
        ["--since", SINCE, "--apply", "--backup-json", str(tmp_path / "backup.json")], session_factory=session_factory
    )

    out = capsys.readouterr().out
    assert code == 0
    assert "APPLY" in out and "removed 2" in out.lower()
    assert _attempt_ids(session_factory) == world.untouched
    with session_factory() as session:
        for gone in world.orphans:
            assert session.scalar(select(func.count()).select_from(ProctoringEvent).where(ProctoringEvent.attempt_id == gone)) == 0
        for kept in world.untouched - {world.e.id, world.f.id}:
            assert session.scalar(select(func.count()).select_from(ProctoringEvent).where(ProctoringEvent.attempt_id == kept)) >= 1
        assert session.scalar(select(func.count()).select_from(AttemptAnswer).where(AttemptAnswer.attempt_id == world.b.id)) == 1
    logs = _removal_logs(session_factory)
    assert {log.resource_id for log in logs} == {str(attempt_id) for attempt_id in world.orphans}
    for log in logs:
        assert log.user_id is None
        assert log.resource_type == "attempt"
        detail = json.loads(log.detail)
        assert detail["source"] == "repair_script"
    assert not (identity_dir / f"{world.a.id}_selfie.jpg").exists()
    assert (identity_dir / f"{world.b.id}_selfie.jpg").exists()
    for row in (world.a, world.h):
        assert str(row.id) in out


def test_apply_twice_is_idempotent(session_factory, world, tmp_path, capsys):
    first = ["--since", SINCE, "--apply", "--backup-json", str(tmp_path / "first.json")]
    assert repair.main(first, session_factory=session_factory) == 0
    capsys.readouterr()

    second = ["--since", SINCE, "--apply", "--backup-json", str(tmp_path / "second.json")]
    assert repair.main(second, session_factory=session_factory) == 0

    assert "nothing to do" in capsys.readouterr().out.lower()
    assert len(_removal_logs(session_factory)) == 2


def test_apply_skips_an_attempt_that_changed_after_the_plan(session_factory, world, tmp_path, capsys, monkeypatch):
    """The row lock is taken per attempt, after the plan: a learner who gained an answer meanwhile keeps the attempt."""
    original = repair.write_backup

    def write_then_change(db, plan, path):
        original(db, plan, path)
        with session_factory() as other:
            other.add(AttemptAnswer(attempt_id=world.a.id, question_id=world.question.id, answer="A"))
            other.commit()

    monkeypatch.setattr(repair, "write_backup", write_then_change)

    code = repair.main(
        ["--since", SINCE, "--apply", "--backup-json", str(tmp_path / "backup.json")], session_factory=session_factory
    )

    captured = capsys.readouterr()
    assert code == 2
    assert world.a.id in _attempt_ids(session_factory)
    assert world.h.id not in _attempt_ids(session_factory)
    assert str(world.a.id) in captured.err
    assert [log.resource_id for log in _removal_logs(session_factory)] == [str(world.h.id)]


def test_apply_skips_an_attempt_whose_events_changed_after_the_backup(session_factory, world, tmp_path, capsys, monkeypatch):
    """The backup must hold everything that is deleted: a new event after it was written keeps the attempt."""
    original = repair.write_backup

    def write_then_add_event(db, plan, path):
        original(db, plan, path)
        with session_factory() as other:
            other.add(_note(world.a, event_type="LATE_NOTE"))
            other.commit()

    monkeypatch.setattr(repair, "write_backup", write_then_add_event)

    code = repair.main(
        ["--since", SINCE, "--apply", "--backup-json", str(tmp_path / "backup.json")], session_factory=session_factory
    )

    assert code == 2
    assert "events_changed" in capsys.readouterr().err
    assert world.a.id in _attempt_ids(session_factory)
    assert world.h.id not in _attempt_ids(session_factory)


def test_apply_stops_on_a_database_error_and_keeps_every_removal_complete(
    session_factory, world, tmp_path, capsys, monkeypatch
):
    original = lifecycle.remove_unverified_attempt
    calls = []

    def flaky(db, attempt, **kwargs):
        calls.append(attempt.id)
        if len(calls) == 2:
            raise OperationalError("DELETE", {}, Exception("lock timeout"))
        return original(db, attempt, **kwargs)

    monkeypatch.setattr(lifecycle, "remove_unverified_attempt", flaky)

    code = repair.main(
        ["--since", SINCE, "--apply", "--backup-json", str(tmp_path / "first.json")], session_factory=session_factory
    )

    captured = capsys.readouterr()
    assert code == 2
    assert "ABORTED" in captured.err
    first, second = calls
    remaining = _attempt_ids(session_factory)
    assert first not in remaining and second in remaining
    assert [log.resource_id for log in _removal_logs(session_factory)] == [str(first)]   # audit row only with its delete
    with session_factory() as session:   # the interrupted attempt is whole: its events are still there
        assert session.scalar(select(func.count()).select_from(ProctoringEvent).where(ProctoringEvent.attempt_id == second)) == 1
    # a re-run finishes the job
    monkeypatch.setattr(lifecycle, "remove_unverified_attempt", original)
    rerun = ["--since", SINCE, "--apply", "--backup-json", str(tmp_path / "rerun.json")]
    assert repair.main(rerun, session_factory=session_factory) == 0
    assert _attempt_ids(session_factory) == world.untouched


@pytest.mark.parametrize(
    "error, summary",
    [
        (DataError("DELETE", {}, Exception("invalid input value")), "invalid input value"),
        (RuntimeError("unexpected state"), "RuntimeError: unexpected state"),
    ],
    ids=["DataError", "RuntimeError"],
)
def test_apply_unexpected_error_exits_2_with_a_summary_and_the_removals_so_far(
    session_factory, world, tmp_path, capsys, monkeypatch, error, summary
):
    original = lifecycle.remove_unverified_attempt
    calls = []

    def fail_on_second(db, attempt, **kwargs):
        calls.append(attempt.id)
        if len(calls) == 2:
            raise error
        return original(db, attempt, **kwargs)

    monkeypatch.setattr(lifecycle, "remove_unverified_attempt", fail_on_second)

    code = repair.main(
        ["--since", SINCE, "--apply", "--backup-json", str(tmp_path / "backup.json")], session_factory=session_factory
    )

    err = capsys.readouterr().err
    assert code == 2
    assert "ABORTED" in err and summary in err
    assert "Traceback" not in err
    first, second = calls
    assert f"removed {first}" in err                     # what was removed so far
    remaining = _attempt_ids(session_factory)
    assert first not in remaining and second in remaining
    assert [log.resource_id for log in _removal_logs(session_factory)] == [str(first)]
    with session_factory() as session:                   # nothing half-written: the failed attempt is whole
        assert session.scalar(select(func.count()).select_from(ProctoringEvent).where(ProctoringEvent.attempt_id == second)) == 1


def test_apply_error_while_planning_exits_2_and_removes_nothing(session_factory, world, tmp_path, capsys, monkeypatch):
    def broken_plan(*args, **kwargs):
        raise DataError("SELECT", {}, Exception("invalid input syntax"))

    monkeypatch.setattr(repair, "build_plan", broken_plan)
    backup = tmp_path / "backup.json"

    code = repair.main(["--since", SINCE, "--apply", "--backup-json", str(backup)], session_factory=session_factory)

    err = capsys.readouterr().err
    assert code == 2
    assert "ABORTED" in err and "invalid input syntax" in err
    assert "removed 0 of" in err
    assert not backup.exists()
    assert _attempt_ids(session_factory) == world.orphans | world.untouched
    assert _removal_logs(session_factory) == []


def test_dry_run_database_error_exits_2_with_a_summary(session_factory, world, monkeypatch, capsys):
    def timed_out(*args, **kwargs):
        raise OperationalError("SELECT", {}, Exception("canceling statement due to statement timeout"))

    monkeypatch.setattr(repair, "build_plan", timed_out)

    code = repair.main(["--since", SINCE], session_factory=session_factory)

    err = capsys.readouterr().err
    assert code == 2
    assert "ABORTED" in err and "canceling statement due to statement timeout" in err


def test_apply_ctrl_c_re_raises_and_keeps_every_removal_complete(session_factory, world, tmp_path, monkeypatch):
    original = lifecycle.remove_unverified_attempt
    calls = []

    def interrupt_on_second(db, attempt, **kwargs):
        calls.append(attempt.id)
        if len(calls) == 2:
            raise KeyboardInterrupt
        return original(db, attempt, **kwargs)

    monkeypatch.setattr(lifecycle, "remove_unverified_attempt", interrupt_on_second)

    with pytest.raises(KeyboardInterrupt):
        repair.main(
            ["--since", SINCE, "--apply", "--backup-json", str(tmp_path / "backup.json")], session_factory=session_factory
        )
    first, second = calls
    remaining = _attempt_ids(session_factory)
    assert first not in remaining and second in remaining
    assert [log.resource_id for log in _removal_logs(session_factory)] == [str(first)]


def test_apply_frees_the_attempt_slot(
    client, session_factory, db, admin_headers, learner_headers, learner_user, admin_user, tmp_path, monkeypatch
):
    monkeypatch.setattr(lifecycle, "IDENTITY_STORAGE_DIR", tmp_path / "identity")
    exam_response = client.post(
        "/api/exams/",
        headers=admin_headers,
        json={"title": "Slot exam", "exam_type": "MCQ", "status": "CLOSED", "max_attempts": 1, "passing_score": 60,
              "time_limit_minutes": LIMIT_MINUTES, "proctoring_config": {"identity_required": True}},
    )
    assert exam_response.status_code == 200, exam_response.text
    exam_id = exam_response.json()["id"]
    question = client.post(
        "/api/questions/",
        headers=admin_headers,
        json={"exam_id": exam_id, "question_type": "MCQ", "text": "2 + 2?", "options": ["3", "4"],
              "correct_answer": "B", "points": 1, "order": 0},
    )
    assert question.status_code == 200, question.text
    assert client.put(f"/api/exams/{exam_id}", headers=admin_headers, json={"status": "OPEN"}).status_code == 200
    schedule = client.post(
        "/api/schedules/",
        headers=admin_headers,
        json={"exam_id": exam_id, "user_id": str(learner_user.id), "access_mode": "OPEN",
              "scheduled_at": (datetime.now(timezone.utc) + timedelta(minutes=5)).isoformat()},
    )
    assert schedule.status_code == 200, schedule.text
    row = db.get(Schedule, schedule.json()["id"])
    row.scheduled_at = datetime.now(timezone.utc) - timedelta(days=3)
    db.add(row)
    db.commit()
    resolved = client.post("/api/attempts/resolve", headers=learner_headers, json={"exam_id": exam_id})
    assert resolved.status_code == 200, resolved.text
    attempt_id = resolved.json()["id"]
    started = datetime.now(timezone.utc) - timedelta(days=2)
    legacy = db.get(Attempt, attempt_id)    # what the old sweeper did to it: closed at the deadline, scored 0
    legacy.status = AttemptStatus.SUBMITTED
    legacy.score = 0.0
    legacy.started_at = started
    legacy.submitted_at = started + timedelta(minutes=LIMIT_MINUTES)
    db.add(legacy)
    db.add(_note(legacy))
    db.commit()

    blocked = client.post("/api/attempts/resolve", headers=learner_headers, json={"exam_id": exam_id})
    assert blocked.status_code == 400
    assert blocked.json()["detail"] == "Max attempts reached"

    since = (started - timedelta(days=1)).strftime("%Y-%m-%d")
    assert repair.main(
        ["--since", since, "--apply", "--backup-json", str(tmp_path / "backup.json")], session_factory=session_factory
    ) == 0

    assert uuid.UUID(attempt_id) not in _attempt_ids(session_factory)
    fresh = client.post("/api/attempts/resolve", headers=learner_headers, json={"exam_id": exam_id})
    assert fresh.status_code == 200, fresh.text
    assert fresh.json()["id"] != attempt_id
    assert fresh.json()["status"] == "IN_PROGRESS"


# ---------------------------------------------------------------------------------------------------------------------
# backup
# ---------------------------------------------------------------------------------------------------------------------

def test_backup_json_written_before_delete(session_factory, world, tmp_path, capsys, monkeypatch):
    backup = tmp_path / "nested" / "repair" / "backup.json"   # parent directories do not exist yet
    (tmp_path / "identity").mkdir()
    with session_factory() as session:
        stored = session.get(Attempt, world.a.id)
        stored.selfie_path = f"{world.a.id}_selfie.jpg"
        stored.id_doc_path = "supabase://bucket/id-doc.jpg"
        session.commit()
    snapshots = []
    original = lifecycle.remove_unverified_attempt

    def spy(db, attempt, **kwargs):
        snapshots.append(json.loads(backup.read_text(encoding="utf-8")))   # the file must exist at the first delete
        return original(db, attempt, **kwargs)

    monkeypatch.setattr(lifecycle, "remove_unverified_attempt", spy)

    code = repair.main(["--since", SINCE, "--apply", "--backup-json", str(backup)], session_factory=session_factory)

    assert code == 0
    assert len(snapshots) == 2
    data = snapshots[0]
    assert {entry["attempt"]["id"] for entry in data["attempts"]} == {str(i) for i in world.orphans}
    entry = next(item for item in data["attempts"] if item["attempt"]["id"] == str(world.a.id))
    assert entry["attempt"]["status"] == "SUBMITTED"
    assert entry["attempt"]["started_at"] == RECENT.isoformat()
    assert entry["attempt"]["selfie_path"] == f"{world.a.id}_selfie.jpg"
    assert entry["attempt"]["id_doc_path"] == "supabase://bucket/id-doc.jpg"
    assert entry["answers"] == []
    assert [event["event_type"] for event in entry["events"]] == [lifecycle.TIMEOUT_EVENT_TYPE]
    assert entry["events"][0]["severity"] == "MEDIUM"
    assert entry["events"][0]["meta"] == {"source": "legacy"}
    assert entry["learner"]["email"] == "a@corp.test"
    assert entry["exam"]["id"] == str(world.e1.id) and entry["exam"]["title"] == "Identity exam"
    assert "face_signature" not in entry["attempt"] and "id_text" not in entry["attempt"]
    assert data["since"] == SINCE
    assert "password" not in backup.read_text(encoding="utf-8").lower()
    assert str(backup) in capsys.readouterr().out


def test_backup_json_refuses_to_overwrite_and_failure_aborts_before_any_delete(session_factory, world, tmp_path, capsys):
    existing = tmp_path / "backup.json"
    existing.write_text("earlier backup", encoding="utf-8")
    assert repair.main(
        ["--since", SINCE, "--apply", "--backup-json", str(existing)], session_factory=session_factory
    ) == 1
    assert existing.read_text(encoding="utf-8") == "earlier backup"
    assert _attempt_ids(session_factory) == world.orphans | world.untouched

    blocker = tmp_path / "file"
    blocker.write_text("x", encoding="utf-8")
    capsys.readouterr()
    assert repair.main(
        ["--since", SINCE, "--apply", "--backup-json", str(blocker / "backup.json")], session_factory=session_factory
    ) == 2
    assert "ABORTED" in capsys.readouterr().err
    assert _attempt_ids(session_factory) == world.orphans | world.untouched
    assert _removal_logs(session_factory) == []


def test_dry_run_does_not_write_the_backup(session_factory, world, tmp_path):
    backup = tmp_path / "backup.json"
    assert repair.main(["--since", SINCE, "--backup-json", str(backup)], session_factory=session_factory) == 0
    assert not backup.exists()
