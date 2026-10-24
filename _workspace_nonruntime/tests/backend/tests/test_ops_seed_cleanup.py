import uuid
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace

import pytest
from sqlalchemy import func, select, update
from sqlalchemy.exc import DataError, OperationalError

from src.app.models import (
    AuditLog,
    Course,
    CourseStatus,
    Exam,
    ExamStatus,
    ExamType,
    Node,
    RoleEnum,
    Schedule,
    Survey,
)
from src.app.ops import seed_cleanup
from src.app.services.owner_nodes import DEFAULT_COURSE_DESCRIPTION

T = "20260407131958"


def _course(db, owner, title, status=CourseStatus.PUBLISHED, description=""):
    now = datetime.now(timezone.utc)
    course = Course(title=title, description=description, status=status, created_by_id=owner.id, created_at=now, updated_at=now)
    db.add(course)
    db.flush()
    node = Node(course_id=course.id, title="Module 1", order=0, created_at=now, updated_at=now)
    db.add(node)
    db.flush()
    return course, node


def _exam(db, node, title, owner, status=ExamStatus.CLOSED):
    exam = Exam(
        node_id=node.id,
        title=title,
        type=ExamType.MCQ,
        status=status,
        max_attempts=1,
        created_by_id=owner.id if owner is not None else None,
    )
    db.add(exam)
    db.flush()
    return exam


def _survey(db, title, owner, active=True):
    survey = Survey(title=title, questions=[], is_active=active, created_by_id=owner.id)
    db.add(survey)
    db.flush()
    return survey


@pytest.fixture()
def world(db, admin_user, make_user):
    """A mini seed world: the seed courses/surveys of run T plus real content that sits on them."""
    instructor = make_user(email="instructor@example.com", name="Instructor", user_id="INS001", role=RoleEnum.INSTRUCTOR)
    realadmin = make_user(email="realadmin@corp.test", name="Real Admin", user_id="ADM900", role=RoleEnum.ADMIN)
    learner = make_user(email="learner@corp.test", name="Real Learner", user_id="LRN900", role=RoleEnum.LEARNER)

    course1, node1 = _course(db, instructor, f"Seed {T} Course 1")
    course2, node2 = _course(db, instructor, f"Seed {T} Course 2")
    real_course, real_node = _course(db, realadmin, "Real Course")

    seed_exam = _exam(db, node1, f"Seed {T} Exam 1", instructor, ExamStatus.OPEN)
    high1 = _exam(db, node1, "High risk occupations", realadmin, ExamStatus.OPEN)
    high2 = _exam(db, node2, "High risk occupations", realadmin)
    unowned = _exam(db, node2, "Unowned", None)
    db.add(Schedule(exam_id=high1.id, user_id=learner.id, scheduled_at=datetime.now(timezone.utc) + timedelta(days=1)))

    surveys = [_survey(db, f"Seed {T} Survey {i}", admin_user, active=i in (1, 3)) for i in (1, 2, 3, 4)]
    deep = _survey(db, "Deep Survey", realadmin)
    feedback = _survey(db, "Customer feedback", realadmin)
    db.commit()
    return SimpleNamespace(
        instructor=instructor,
        realadmin=realadmin,
        learner=learner,
        course1=course1,
        course2=course2,
        node1=node1,
        node2=node2,
        real_course=real_course,
        seed_exam=seed_exam,
        high1=high1,
        high2=high2,
        unowned=unowned,
        surveys=surveys,
        deep=deep,
        feedback=feedback,
    )


def _state(db):
    """Everything the script could change, as plain values."""
    db.expire_all()
    return {
        "courses": sorted((c.title, c.status.value, str(c.created_by_id)) for c in db.scalars(select(Course))),
        "nodes": sorted((str(n.id), n.title, str(n.course_id)) for n in db.scalars(select(Node))),
        "exams": sorted((e.title, str(e.id), str(e.node_id)) for e in db.scalars(select(Exam))),
        "surveys": sorted((s.title, s.is_active) for s in db.scalars(select(Survey))),
        "audit": db.scalar(select(func.count(AuditLog.id))),
    }


def _audit(db, action):
    db.expire_all()
    return list(db.scalars(select(AuditLog).where(AuditLog.action == action).order_by(AuditLog.created_at, AuditLog.id)))


def _defaults_of(db, owner):
    db.expire_all()
    return list(
        db.scalars(
            select(Course).where(
                Course.created_by_id == owner.id, Course.title == "General", Course.description == DEFAULT_COURSE_DESCRIPTION
            )
        )
    )


def _title_node_map(db, course):
    db.expire_all()
    nodes = list(db.scalars(select(Node).where(Node.course_id == course.id).order_by(Node.order, Node.id)))
    return {node.title: sorted(e.title for e in db.scalars(select(Exam).where(Exam.node_id == node.id))) for node in nodes}


def test_dry_run_is_read_only_and_reports_plan(session_factory, db, world, capsys):
    before = _state(db)

    code = seed_cleanup.main(["--tag", T], session_factory=session_factory)

    out = capsys.readouterr().out
    assert code == 0
    assert out.startswith("Target database: ")
    assert "DRY RUN" in out
    assert "Password" not in out and "password" not in out
    # the plan: owned real tests with their targets, the unowned one flagged, surveys, courses
    assert "'High risk occupations' | realadmin@corp.test" in out
    assert "schedules 1" in out
    assert "General (DRAFT, will be created) / Module 1 (will be created)" in out
    assert "General (DRAFT, will be created) / Module 2 (will be created)" in out
    assert "LEFT IN PLACE (1)" in out and "'Unowned'" in out
    assert "NOT safe to delete" in out
    assert "Active seed surveys to deactivate (2)" in out
    assert "PUBLISHED seed courses to set to DRAFT (2)" in out
    # informational counts
    assert "seed exams: 1" in out and "seed exams (OPEN): 1" in out
    assert "seed surveys (all): 4" in out
    assert "admin@example.com | ADMIN | active" in out
    assert "Re-run with --apply" in out
    assert _state(db) == before


def test_dry_run_runs_in_a_read_only_transaction(session_factory, db, world, monkeypatch, capsys):
    before = _state(db)

    def sneaky_plan(session, tag, extra_ids=(), **kwargs):
        session.execute(update(Survey).values(is_active=False))

    monkeypatch.setattr(seed_cleanup, "build_plan", sneaky_plan)

    code = seed_cleanup.main(["--tag", T], session_factory=session_factory)

    assert code == 2   # Postgres rejected the write; the run ends with a summary, not a traceback
    assert "read-only" in capsys.readouterr().err.lower()
    assert _state(db) == before


def test_apply_rehomes_real_tests_then_hides(session_factory, db, world, capsys):
    code = seed_cleanup.main(["--tag", T, "--apply"], session_factory=session_factory)

    out = capsys.readouterr().out
    assert code == 0
    assert "APPLY: committed." in out
    assert "High risk occupations | realadmin@corp.test | " in out
    db.expire_all()
    # both same-titled tests are in the owner's DRAFT "General", on different modules
    (general,) = _defaults_of(db, world.realadmin)
    assert general.status == CourseStatus.DRAFT
    modules = _title_node_map(db, general)
    assert modules == {"Module 1": ["High risk occupations"], "Module 2": ["High risk occupations"]}
    # the unowned test and the seed exam stay where they were
    assert db.get(Exam, world.unowned.id).node_id == world.node2.id
    assert db.get(Exam, world.seed_exam.id).node_id == world.node1.id
    # surveys 1 and 3 are inactive, the rest of the surveys are as before
    active = {s.title: s.is_active for s in db.scalars(select(Survey))}
    assert active[f"Seed {T} Survey 1"] is False and active[f"Seed {T} Survey 3"] is False
    assert active[f"Seed {T} Survey 2"] is False and active[f"Seed {T} Survey 4"] is False
    assert active["Customer feedback"] is True and active["Deep Survey"] is True
    # seed courses are DRAFT, the real course is not touched
    assert db.get(Course, world.course1.id).status == CourseStatus.DRAFT
    assert db.get(Course, world.course2.id).status == CourseStatus.DRAFT
    assert db.get(Course, world.real_course.id).status == CourseStatus.PUBLISHED
    # audit rows: one per moved test for the owner, one summary
    moved = _audit(db, "TEST_MOVED_OFF_SEED_COURSE")
    assert len(moved) == 2
    assert {row.user_id for row in moved} == {world.realadmin.id}
    assert {row.resource_type for row in moved} == {"test"}
    assert {row.resource_id for row in moved} == {str(world.high1.id), str(world.high2.id)}
    by_test = {row.resource_id: row.detail for row in moved}
    for exam, course in ((world.high1, 1), (world.high2, 2)):
        prefix = f"Moved 'High risk occupations' from 'Seed {T} Course {course} / Module 1' to 'General / Module "
        assert by_test[str(exam.id)].startswith(prefix)
        assert by_test[str(exam.id)].endswith(f"' (seed cleanup, run tag {T})")
    (summary,) = _audit(db, "SEED_CONTENT_HIDDEN")
    assert summary.user_id is None and summary.resource_type == "seed_run" and summary.resource_id == T
    assert "tests_moved=2" in summary.detail and "tests_left_unowned=1" in summary.detail
    assert "surveys_hidden=2" in summary.detail and "courses_set_to_draft=2" in summary.detail
    # not published: the re-homed tests leave the Training page, and the note says so
    assert "leave the Training page" in out


def test_apply_reuses_existing_default_course_and_avoids_title_collision(session_factory, db, world):
    general, module1 = _course(
        db, world.realadmin, "General", status=CourseStatus.DRAFT, description=DEFAULT_COURSE_DESCRIPTION
    )
    _exam(db, module1, "High risk occupations", world.realadmin)
    db.commit()

    code = seed_cleanup.main(["--tag", T, "--apply"], session_factory=session_factory)

    assert code == 0
    (only_general,) = _defaults_of(db, world.realadmin)
    assert only_general.id == general.id
    assert _title_node_map(db, general) == {
        "Module 1": ["High risk occupations"],
        "Module 2": ["High risk occupations"],
        "Module 3": ["High risk occupations"],
    }


def test_apply_deactivates_extra_survey_ids(session_factory, db, world, capsys):
    code = seed_cleanup.main(
        ["--tag", T, "--survey-id", str(world.deep.id), "--apply"], session_factory=session_factory
    )

    assert code == 0
    assert "Deep Survey" in capsys.readouterr().out
    db.expire_all()
    assert db.get(Survey, world.deep.id).is_active is False
    assert db.get(Survey, world.feedback.id).is_active is True
    (summary,) = _audit(db, "SEED_CONTENT_HIDDEN")
    assert "extra_surveys_hidden=1" in summary.detail


def test_unknown_extra_survey_id_is_a_usage_error(session_factory, db, world, capsys):
    before = _state(db)
    unknown = str(uuid.uuid4())

    for extra in ([], ["--apply"]):
        code = seed_cleanup.main(["--tag", T, "--survey-id", unknown, *extra], session_factory=session_factory)
        assert code == 1
        assert unknown in capsys.readouterr().err
        assert _state(db) == before


@pytest.mark.parametrize(
    "tag",
    ["2026", "x' OR 1=1", "20260407131958\n", "2026040713195x", "٢٠٢٦٠٤٠٧١٣١٩٥٨", "202604071319588", ""],
)
def test_invalid_tag_is_rejected(tag, capsys):
    def no_database():
        raise AssertionError("a bad tag must be rejected before the database is used")

    assert seed_cleanup.main(["--tag", tag], session_factory=no_database) == 1
    assert seed_cleanup.main(["--tag", tag, "--apply"], session_factory=no_database) == 1
    assert "--tag" in capsys.readouterr().err


def test_usage_errors_exit_with_1(capsys):
    def no_database():
        raise AssertionError("not reached")

    assert seed_cleanup.main([], session_factory=no_database) == 1
    assert seed_cleanup.main(["--tag", T, "--survey-id", "not-a-uuid"], session_factory=no_database) == 1
    assert seed_cleanup.main(["--tag", T, "--bogus"], session_factory=no_database) == 1


def test_apply_is_idempotent(session_factory, db, world, capsys):
    assert seed_cleanup.main(["--tag", T, "--apply"], session_factory=session_factory) == 0
    capsys.readouterr()
    after_first = _state(db)

    code = seed_cleanup.main(["--tag", T, "--apply"], session_factory=session_factory)

    assert code == 0
    assert "nothing to do" in capsys.readouterr().out
    assert _state(db) == after_first
    assert len(_audit(db, "SEED_CONTENT_HIDDEN")) == 1


def test_publish_general_publishes_rehomed_owners_default_course(session_factory, db, world, make_user, capsys):
    bystander = make_user(email="bystander@corp.test", name="Bystander", user_id="ADM901", role=RoleEnum.ADMIN)
    bystander_general, _ = _course(
        db, bystander, "General", status=CourseStatus.DRAFT, description=DEFAULT_COURSE_DESCRIPTION
    )
    db.commit()

    # a dry run with the flag only reports
    before = _state(db)
    assert seed_cleanup.main(["--tag", T, "--publish-general"], session_factory=session_factory) == 0
    assert "Default courses to publish (--publish-general) (1)" in capsys.readouterr().out
    assert _state(db) == before

    assert seed_cleanup.main(["--tag", T, "--publish-general", "--apply"], session_factory=session_factory) == 0

    out = capsys.readouterr().out
    (general,) = _defaults_of(db, world.realadmin)
    assert general.status == CourseStatus.PUBLISHED
    assert db.get(Course, bystander_general.id).status == CourseStatus.DRAFT  # nobody was re-homed there
    (summary,) = _audit(db, "SEED_CONTENT_HIDDEN")
    assert "general_courses_published=1" in summary.detail
    assert "'General' is published" in out


def test_apply_rolls_back_and_exits_2_when_verification_fails(session_factory, db, world, monkeypatch, capsys):
    before = _state(db)
    monkeypatch.setattr(seed_cleanup, "verify_result", lambda *args, **kwargs: ["forced mismatch"])

    code = seed_cleanup.main(["--tag", T, "--apply"], session_factory=session_factory)

    assert code == 2
    assert "forced mismatch" in capsys.readouterr().err
    assert _state(db) == before  # moves, the new General course, the audit rows: all rolled back


def test_apply_aborts_when_the_data_changed_after_the_plan(session_factory, db, world, monkeypatch, capsys):
    original_lock = seed_cleanup._lock_rows

    def lock_then_race(session, plan):
        original_lock(session, plan)
        with session_factory() as other:  # a concurrent writer adds one more active seed survey
            other.add(Survey(title=f"Seed {T} Survey 5", questions=[], is_active=True, created_by_id=world.realadmin.id))
            other.commit()

    monkeypatch.setattr(seed_cleanup, "_lock_rows", lock_then_race)
    before = {k: v for k, v in _state(db).items() if k != "surveys"}

    code = seed_cleanup.main(["--tag", T, "--apply"], session_factory=session_factory)

    assert code == 2
    assert "changed between" in capsys.readouterr().err
    state = _state(db)
    assert {k: v for k, v in state.items() if k != "surveys"} == before
    surveys = dict(state["surveys"])
    assert surveys[f"Seed {T} Survey 1"] is True and surveys[f"Seed {T} Survey 5"] is True


def test_apply_fails_fast_on_a_lock_wait(session_factory, db, world, monkeypatch, capsys):
    before = _state(db)
    original = seed_cleanup.set_local_timeouts
    monkeypatch.setattr(seed_cleanup, "set_local_timeouts", lambda session, **kw: original(session, lock="200ms", statement="30s"))

    with session_factory() as holder:  # somebody else is editing a seed course
        holder.execute(select(Course.id).where(Course.id == world.course1.id).with_for_update()).all()
        code = seed_cleanup.main(["--tag", T, "--apply"], session_factory=session_factory)
        holder.rollback()

    assert code == 2
    assert "ABORTED" in capsys.readouterr().err
    assert _state(db) == before


@pytest.mark.parametrize(
    "error, summary",
    [
        (DataError("UPDATE", {}, Exception("value too long for type character varying(255)")),
         "value too long for type character varying(255)"),
        (RuntimeError("unexpected state"), "RuntimeError: unexpected state"),
    ],
    ids=["DataError", "RuntimeError"],
)
def test_apply_unexpected_error_rolls_back_and_exits_2_with_a_summary(
    session_factory, db, world, monkeypatch, capsys, error, summary
):
    before = _state(db)
    original = seed_cleanup.apply_plan

    def apply_then_fail(session, plan):
        original(session, plan)   # the changes are made in the transaction, then the run fails
        raise error

    monkeypatch.setattr(seed_cleanup, "apply_plan", apply_then_fail)

    code = seed_cleanup.main(["--tag", T, "--apply"], session_factory=session_factory)

    err = capsys.readouterr().err
    assert code == 2
    assert "ABORTED, rolled back" in err and summary in err
    assert "Traceback" not in err
    assert _state(db) == before


def test_dry_run_database_error_exits_2_with_a_summary(session_factory, db, world, monkeypatch, capsys):
    def timed_out(*args, **kwargs):
        raise OperationalError("SELECT", {}, Exception("canceling statement due to statement timeout"))

    monkeypatch.setattr(seed_cleanup, "build_plan", timed_out)

    code = seed_cleanup.main(["--tag", T], session_factory=session_factory)

    err = capsys.readouterr().err
    assert code == 2
    assert "ABORTED" in err and "canceling statement due to statement timeout" in err


def test_apply_ctrl_c_rolls_back_and_re_raises(session_factory, db, world, monkeypatch):
    before = _state(db)
    original = seed_cleanup.apply_plan

    def apply_then_interrupt(session, plan):
        original(session, plan)
        raise KeyboardInterrupt

    monkeypatch.setattr(seed_cleanup, "apply_plan", apply_then_interrupt)

    with pytest.raises(KeyboardInterrupt):
        seed_cleanup.main(["--tag", T, "--apply"], session_factory=session_factory)
    assert _state(db) == before


def test_effect_note_without_the_flag_does_not_suggest_a_rerun_with_it(session_factory, db, world, capsys):
    assert seed_cleanup.main(["--tag", T, "--apply"], session_factory=session_factory) == 0

    out = capsys.readouterr().out
    note = out[out.index("Effect for learners:"):]
    assert "leave the Training page because 'General' is DRAFT" in note
    assert "An admin can publish 'General' or move a test to a published course." in note
    assert "--publish-general" not in note


def test_publish_general_after_a_plain_apply_has_nothing_to_do(session_factory, db, world, capsys):
    assert seed_cleanup.main(["--tag", T, "--apply"], session_factory=session_factory) == 0
    capsys.readouterr()
    after_first = _state(db)

    code = seed_cleanup.main(["--tag", T, "--publish-general", "--apply"], session_factory=session_factory)

    assert code == 0
    assert "nothing to do" in capsys.readouterr().out
    assert _state(db) == after_first
    (general,) = _defaults_of(db, world.realadmin)
    assert general.status == CourseStatus.DRAFT
