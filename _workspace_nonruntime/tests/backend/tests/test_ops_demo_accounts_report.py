import json
from datetime import datetime, timedelta, timezone

import pytest
from sqlalchemy import event, func, select, update
from sqlalchemy.exc import DBAPIError

from src.app.models import (
    Attempt,
    AttemptStatus,
    AuditLog,
    Course,
    CourseStatus,
    Exam,
    ExamStatus,
    ExamType,
    Node,
    RoleEnum,
    Survey,
    User,
)
from src.app.ops import demo_accounts

NOW = datetime(2026, 10, 23, 12, 0, tzinfo=timezone.utc)
TAG_A = "20260407131958"
TAG_B = "20260512090000"


def _login(db, user, *, days_ago, ip):
    db.add(
        AuditLog(
            user_id=user.id,
            action="USER_LOGIN",
            resource_type="user",
            resource_id=str(user.id),
            detail="Successful login",
            ip_address=ip,
            created_at=NOW - timedelta(days=days_ago),
        )
    )
    db.commit()


def _state(db):
    db.expire_all()
    return {
        "users": sorted((u.email, u.is_active, u.hashed_password) for u in db.scalars(select(User))),
        "audit": db.scalar(select(func.count(AuditLog.id))),
    }


@pytest.fixture()
def accounts(db, make_user):
    admin = make_user(email="admin@example.com", name="Admin User", user_id="ADM001", role=RoleEnum.ADMIN)
    instructor = make_user(
        email="instructor@example.com", name="Lead Instructor", user_id="INS001", role=RoleEnum.INSTRUCTOR,
        is_active=False, created_by_id=admin.id,
    )
    make_user(email="realadmin@corp.test", name="Real", user_id="ADM900", role=RoleEnum.ADMIN)
    return admin, instructor


def test_report_lists_known_accounts_with_last_login(db, accounts):
    admin, instructor = accounts
    now = datetime.now(timezone.utc)
    course = Course(title="C", description="", status=CourseStatus.DRAFT, created_by_id=admin.id, created_at=now, updated_at=now)
    db.add(course)
    db.flush()
    node = Node(course_id=course.id, title="M", order=0, created_at=now, updated_at=now)
    db.add(node)
    db.flush()
    exam = Exam(node_id=node.id, title="E", type=ExamType.MCQ, status=ExamStatus.OPEN, max_attempts=1, created_by_id=admin.id)
    db.add(exam)
    db.add(Survey(title="S", questions=[], is_active=True, created_by_id=admin.id))
    db.flush()
    db.add(Attempt(exam_id=exam.id, user_id=instructor.id, status=AttemptStatus.SUBMITTED))
    db.commit()
    _login(db, admin, days_ago=2, ip="10.0.0.1")
    _login(db, admin, days_ago=1, ip="10.0.0.2")
    _login(db, admin, days_ago=1, ip="10.0.0.2")
    _login(db, admin, days_ago=60, ip="10.0.0.9")

    report = demo_accounts.build_report(db, now=NOW)

    by_email = {row["email"]: row for row in report["accounts"]}
    assert set(by_email) == {"admin@example.com", "instructor@example.com"}
    row = by_email["admin@example.com"]
    assert row["group"] == "known"
    assert row["role"] == "ADMIN"
    assert row["is_active"] is True
    assert row["created_by_email"] is None
    assert row["last_login_at"] == (NOW - timedelta(days=1)).isoformat()
    assert row["logins_last_30d"] == 3
    assert row["distinct_ips_last_30d"] == 2
    assert row["owned"] == {"courses": 1, "exams": 1, "surveys": 1, "attempts": 0}
    assert "NOT checked" in row["note"]
    for field in ("created_at", "updated_at"):
        assert row[field]
    other = by_email["instructor@example.com"]
    assert other["is_active"] is False
    assert other["created_by_email"] == "admin@example.com"
    assert other["last_login_at"] is None
    assert other["logins_last_30d"] == 0 and other["distinct_ips_last_30d"] == 0
    assert other["owned"]["attempts"] == 1
    assert "student1@example.com" in report["missing_known_accounts"]
    assert "admin@example.com" not in report["missing_known_accounts"]

    serialised = json.dumps(report)
    text = "\n".join(demo_accounts.render_text(report))
    stored_hashes = [user.hashed_password for user in db.scalars(select(User))]
    assert stored_hashes and all(stored_hashes)
    for output in (serialised, text, repr(report)):
        assert "hashed_password" not in output
        assert "$2b$" not in output  # bcrypt
        for stored in stored_hashes:
            assert stored not in output
        assert "realadmin@corp.test" not in output
    assert "10.0.0.1" not in serialised  # counts only, never the addresses
    assert "admin@example.com" in text and "ADMIN" in text


def test_report_groups_seed_learners_by_tag(db, accounts, make_user):
    for tag, count, inactive in ((TAG_A, 3, 1), (TAG_B, 2, 0)):
        for index in range(count):
            make_user(
                email=f"learner{tag}_{index:03d}@example.com", name="Seed", user_id=f"L{tag[-6:]}{index}",
                role=RoleEnum.LEARNER, is_active=index >= inactive,
            )
    seed_a0 = db.scalar(select(User).where(User.email == f"learner{TAG_A}_001@example.com"))
    _login(db, seed_a0, days_ago=3, ip="10.1.1.1")
    make_user(email="learner1@example.com", name="L1", user_id="LRN901", role=RoleEnum.LEARNER)
    make_user(email="learner2@example.com", name="L2", user_id="LRN902", role=RoleEnum.LEARNER)
    for index in range(25):
        make_user(email=f"extra{index:02d}@example.com", name="X", user_id=f"EXT{index:02d}", role=RoleEnum.LEARNER)
    make_user(email="learner123_001@example.com", name="Short tag", user_id="LRN903", role=RoleEnum.LEARNER)
    make_user(email="system-ab12cd34@local.invalid", name="System Admin", user_id="SYSAB12CD", role=RoleEnum.ADMIN)

    report = demo_accounts.build_report(db, now=NOW)

    groups = {group["tag"]: group for group in report["seed_learner_groups"]}
    assert set(groups) == {TAG_A, TAG_B}
    assert groups[TAG_A]["count"] == 3
    assert groups[TAG_A]["active_count"] == 2
    assert groups[TAG_A]["last_login_at"] == (NOW - timedelta(days=3)).isoformat()
    assert groups[TAG_B]["count"] == 2 and groups[TAG_B]["active_count"] == 2
    assert groups[TAG_B]["last_login_at"] is None
    emails = {row["email"]: row for row in report["accounts"]}
    assert emails["learner1@example.com"]["group"] == "reset_seed"
    assert emails["learner2@example.com"]["group"] == "reset_seed"
    assert not any(email.startswith("learner2026") for email in emails)  # seed learners are grouped, not listed
    other = report["other_example_accounts"]
    assert other["count"] == 26  # 25 extras + the short-tag lookalike
    assert len(other["first_20"]) == 20
    assert other["first_20"] == sorted(other["first_20"])
    assert "realadmin@corp.test" not in json.dumps(report)
    system = report["system_accounts"]
    assert system["count"] == 1
    assert system["emails"] == ["system-ab12cd34@local.invalid"]
    text = "\n".join(demo_accounts.render_text(report))
    assert TAG_A in text and TAG_B in text


def test_report_is_read_only(session_factory, db, accounts, monkeypatch, capsys):
    before = _state(db)

    code = demo_accounts.main([], session_factory=session_factory)
    assert code == 0
    assert "admin@example.com" in capsys.readouterr().out
    assert _state(db) == before

    def sneaky_report(session, **kwargs):
        session.execute(update(User).values(is_active=False))

    monkeypatch.setattr(demo_accounts, "build_report", sneaky_report)
    with pytest.raises(DBAPIError) as raised:
        demo_accounts.main([], session_factory=session_factory)

    assert "read-only" in str(raised.value).lower()
    assert _state(db) == before


def test_report_json_option_prints_only_json(session_factory, accounts, capsys):
    assert demo_accounts.main(["--json"], session_factory=session_factory) == 0

    captured = capsys.readouterr()
    parsed = json.loads(captured.out)
    assert {row["email"] for row in parsed["accounts"]} == {"admin@example.com", "instructor@example.com"}
    assert "hashed_password" not in captured.out
    assert "Target database" in captured.err


def test_report_with_an_empty_database(session_factory, capsys):
    assert demo_accounts.main([], session_factory=session_factory) == 0
    out = capsys.readouterr().out
    assert "NOT checked" in out


def test_report_never_selects_password_hashes(session_factory, db, accounts, make_user):
    make_user(email="learner1@example.com", name="L1", user_id="LRN901", role=RoleEnum.LEARNER)
    make_user(email=f"learner{TAG_A}_000@example.com", name="Seed", user_id="LRNSEED0", role=RoleEnum.LEARNER)
    make_user(email="extra@example.com", name="X", user_id="EXT01", role=RoleEnum.LEARNER)
    make_user(email="system-ab12cd34@local.invalid", name="System Admin", user_id="SYSAB12CD", role=RoleEnum.ADMIN)
    statements = []

    def record(conn, cursor, statement, parameters, context, executemany):
        statements.append(statement)

    engine = db.get_bind()
    event.listen(engine, "before_cursor_execute", record)
    try:
        with session_factory() as session:
            report = demo_accounts.build_report(session, now=NOW)
        demo_accounts.main([], session_factory=session_factory)
    finally:
        event.remove(engine, "before_cursor_execute", record)

    assert report["accounts"] and report["system_accounts"]["count"] == 1
    assert any("FROM users" in statement for statement in statements)  # the listener saw the report's queries
    assert [statement for statement in statements if "hashed_password" in statement] == []
