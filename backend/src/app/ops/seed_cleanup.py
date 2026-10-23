"""Repair tool for the 2026-04-07 seed incident (seed_mass_data.py ran against production).

Hides the seed content from learners without deleting anything:

- real tests that were created on seed course nodes are moved to their owner's own default course
  ("General", DRAFT), so hiding the seed courses cannot take them away from their owners;
- active "Seed <tag> Survey N" surveys (and any extra survey ids given with --survey-id) are deactivated;
- PUBLISHED "Seed <tag> Course N" courses are set back to DRAFT.

A dry run (the default) builds the plan inside a READ ONLY transaction, so Postgres rejects any write. With
--apply the plan is built again inside one read-write transaction after the affected rows are locked, the
changes are made, the result is verified, and only then committed. A plan that changed between the first look
and the lock, a failed verification, a lock timeout or a constraint violation rolls everything back and
exits with status 2.

Exit codes: 0 done (or nothing to do), 1 usage error (bad --tag, unknown --survey-id), 2 aborted and rolled back.
"""
from __future__ import annotations

import argparse
import re
import sys
import uuid
from dataclasses import dataclass, field
from datetime import datetime, timezone
from typing import Callable, Sequence

from sqlalchemy import func, select, update
from sqlalchemy.engine import URL
from sqlalchemy.exc import IntegrityError, OperationalError
from sqlalchemy.orm import Session, sessionmaker

from ..models import (
    Attempt,
    AuditLog,
    Category,
    Course,
    CourseStatus,
    Exam,
    ExamStatus,
    ExamTemplate,
    GradingScale,
    Node,
    Notification,
    Question,
    QuestionPool,
    ReportSchedule,
    Schedule,
    Survey,
    SurveyResponse,
    User,
    UserGroup,
)
from ..services.owner_nodes import (
    DEFAULT_COURSE_TITLE,
    DEFAULT_NODE_TITLE,
    ensure_owner_default_node,
    find_owner_default_course,
)
from .db import begin_read_only, describe_target, set_local_timeouts

TAG_PATTERN = re.compile(r"[0-9]{14}")
EXIT_OK = 0
EXIT_USAGE = 1
EXIT_ABORTED = 2

ACTION_TEST_MOVED = "TEST_MOVED_OFF_SEED_COURSE"
ACTION_SUMMARY = "SEED_CONTENT_HIDDEN"

DEMO_ACCOUNT_EMAILS = (
    "admin@example.com",
    "instructor@example.com",
    "student1@example.com",
    "student2@example.com",
)
_LIKE_ESCAPE = "\\"


class UsageError(Exception):
    """A bad command line or an argument that names something that does not exist."""


# ---------------------------------------------------------------------------------------------------------------
# Plan
# ---------------------------------------------------------------------------------------------------------------


@dataclass(frozen=True)
class SeedCourseRow:
    id: uuid.UUID
    title: str
    status: str
    owner_email: str | None
    node_count: int


@dataclass(frozen=True)
class MoveTarget:
    """Where a real test goes. ``course_id`` / ``node_id`` are None when apply has to create them."""

    course_id: uuid.UUID | None
    course_title: str
    node_id: uuid.UUID | None
    node_title: str

    def describe(self) -> str:
        course = self.course_title if self.course_id else f"{self.course_title} (DRAFT, will be created)"
        module = self.node_title if self.node_id else f"{self.node_title} (will be created)"
        return f"{course} / {module}"


@dataclass(frozen=True)
class RealTestRow:
    exam_id: uuid.UUID
    title: str
    status: str
    owner_id: uuid.UUID | None
    owner_email: str | None
    attempts: int
    schedules: int
    from_course: str
    from_node: str


@dataclass(frozen=True)
class PlannedMove:
    test: RealTestRow
    target: MoveTarget


@dataclass(frozen=True)
class SurveyRow:
    id: uuid.UUID
    title: str
    owner_email: str | None
    is_active: bool
    responses: int


@dataclass(frozen=True)
class GeneralPublish:
    owner_id: uuid.UUID
    owner_email: str | None
    course_id: uuid.UUID | None  # None: the default course does not exist yet, apply creates it


@dataclass
class SeedHidePlan:
    tag: str
    seed_courses: list[SeedCourseRow] = field(default_factory=list)
    moves: list[PlannedMove] = field(default_factory=list)
    unowned_tests: list[RealTestRow] = field(default_factory=list)
    surveys_to_hide: list[SurveyRow] = field(default_factory=list)
    courses_to_draft: list[SeedCourseRow] = field(default_factory=list)
    extra_surveys: list[SurveyRow] = field(default_factory=list)
    missing_survey_ids: list[uuid.UUID] = field(default_factory=list)
    general_to_publish: list[GeneralPublish] = field(default_factory=list)
    counts: dict[str, int] = field(default_factory=dict)
    demo_accounts: list[tuple[str, str, bool]] = field(default_factory=list)

    @property
    def seed_courses_unsafe_to_delete(self) -> bool:
        return bool(self.unowned_tests)

    @property
    def extra_surveys_to_hide(self) -> list[SurveyRow]:
        hidden = {survey.id for survey in self.surveys_to_hide}
        return [survey for survey in self.extra_surveys if survey.is_active and survey.id not in hidden]

    @property
    def has_changes(self) -> bool:
        return bool(self.moves or self.surveys_to_hide or self.courses_to_draft or self.extra_surveys_to_hide)

    def signature(self) -> tuple:
        """Everything apply acts on. Two plans with the same signature make the same changes."""
        return (
            tuple((move.test.exam_id, move.target) for move in self.moves),
            tuple(test.exam_id for test in self.unowned_tests),
            tuple(survey.id for survey in self.surveys_to_hide),
            tuple(course.id for course in self.courses_to_draft),
            tuple(survey.id for survey in self.extra_surveys_to_hide),
            tuple(self.general_to_publish),
        )


def validate_tag(tag: str) -> str:
    if not isinstance(tag, str) or not TAG_PATTERN.fullmatch(tag):
        raise UsageError(f"--tag must be the 14-digit run tag (YYYYMMDDHHMMSS), got {tag!r}")
    return tag


def _course_pattern(tag: str) -> str:
    return f"Seed {tag} Course %"


def _exam_pattern(tag: str) -> str:
    return f"Seed {tag} Exam %"


def _survey_pattern(tag: str) -> str:
    return f"Seed {tag} Survey %"


def _seed_courses(db: Session, tag: str) -> list[SeedCourseRow]:
    node_count = select(func.count(Node.id)).where(Node.course_id == Course.id).scalar_subquery()
    rows = db.execute(
        select(Course.id, Course.title, Course.status, User.email, node_count)
        .outerjoin(User, User.id == Course.created_by_id)
        .where(Course.title.like(_course_pattern(tag)))
        .order_by(Course.title, Course.id)
    ).all()
    return [SeedCourseRow(r[0], r[1], r[2].value, r[3], int(r[4] or 0)) for r in rows]


def _real_tests_on_seed_nodes(db: Session, tag: str) -> list[RealTestRow]:
    attempts = select(func.count(Attempt.id)).where(Attempt.exam_id == Exam.id).scalar_subquery()
    schedules = select(func.count(Schedule.id)).where(Schedule.exam_id == Exam.id).scalar_subquery()
    rows = db.execute(
        select(
            Exam.id,
            Exam.title,
            Exam.status,
            Exam.created_by_id,
            User.email,
            attempts,
            schedules,
            Course.title,
            Node.title,
        )
        .join(Node, Node.id == Exam.node_id)
        .join(Course, Course.id == Node.course_id)
        .outerjoin(User, User.id == Exam.created_by_id)
        .where(Course.title.like(_course_pattern(tag)), Exam.title.not_like(_exam_pattern(tag)))
        .order_by(Exam.created_at, Exam.id)
    ).all()
    return [
        RealTestRow(r[0], r[1], r[2].value, r[3], r[4], int(r[5] or 0), int(r[6] or 0), r[7], r[8]) for r in rows
    ]


def _survey_rows(db: Session, *where) -> list[SurveyRow]:
    responses = select(func.count(SurveyResponse.id)).where(SurveyResponse.survey_id == Survey.id).scalar_subquery()
    rows = db.execute(
        select(Survey.id, Survey.title, User.email, Survey.is_active, responses)
        .outerjoin(User, User.id == Survey.created_by_id)
        .where(*where)
        .order_by(Survey.title, Survey.id)
    ).all()
    return [SurveyRow(r[0], r[1], r[2], bool(r[3]), int(r[4] or 0)) for r in rows]


class _OwnerSlots:
    """The modules of one owner's default course, as the plan fills them (nothing is written)."""

    def __init__(self, course_id: uuid.UUID | None, nodes: list[tuple[uuid.UUID, str, set[str]]]):
        self.course_id = course_id
        # (node id or None for a module apply still creates, module title, titles of the tests on it)
        self.slots: list[tuple[uuid.UUID | None, str, set[str]]] = list(nodes)
        if not self.slots:
            self.slots.append((None, DEFAULT_NODE_TITLE, set()))

    def place(self, test_title: str) -> tuple[uuid.UUID | None, str]:
        for node_id, node_title, titles in self.slots:
            if test_title not in titles:
                titles.add(test_title)
                return node_id, node_title
        used = {node_title for _, node_title, _ in self.slots}
        number = len(self.slots) + 1
        while f"Module {number}" in used:
            number += 1
        title = f"Module {number}"
        self.slots.append((None, title, {test_title}))
        return None, title


def _owner_slots(db: Session, owner_id: uuid.UUID) -> _OwnerSlots:
    course = find_owner_default_course(db, owner_id)
    if course is None:
        return _OwnerSlots(None, [])
    nodes = db.execute(
        select(Node.id, Node.title).where(Node.course_id == course.id).order_by(Node.order, Node.created_at, Node.id)
    ).all()
    titles: dict[uuid.UUID, set[str]] = {node_id: set() for node_id, _ in nodes}
    if titles:
        for node_id, title in db.execute(select(Exam.node_id, Exam.title).where(Exam.node_id.in_(list(titles)))).all():
            titles[node_id].add(title)
    return _OwnerSlots(course.id, [(node_id, node_title, titles[node_id]) for node_id, node_title in nodes])


def _plan_moves(db: Session, tests: list[RealTestRow]) -> list[PlannedMove]:
    owners: dict[uuid.UUID, _OwnerSlots] = {}
    moves: list[PlannedMove] = []
    for test in tests:
        slots = owners.get(test.owner_id)
        if slots is None:
            slots = owners[test.owner_id] = _owner_slots(db, test.owner_id)
        node_id, node_title = slots.place(test.title)
        moves.append(PlannedMove(test, MoveTarget(slots.course_id, DEFAULT_COURSE_TITLE, node_id, node_title)))
    return moves


def _plan_general_publish(db: Session, moves: list[PlannedMove]) -> list[GeneralPublish]:
    publish: list[GeneralPublish] = []
    seen: set[uuid.UUID] = set()
    for move in moves:
        owner_id = move.test.owner_id
        if owner_id in seen:
            continue
        seen.add(owner_id)
        course = find_owner_default_course(db, owner_id)
        if course is None or course.status != CourseStatus.PUBLISHED:
            publish.append(GeneralPublish(owner_id, move.test.owner_email, course.id if course else None))
    return publish


def _count(db: Session, statement) -> int:
    return int(db.scalar(statement) or 0)


# Counts of seed rows this script never touches; they must be identical after --apply.
INVARIANT_COUNT_KEYS = (
    "seed learners",
    "seed categories",
    "seed grading scales",
    "seed nodes",
    "seed question pools",
    "seed exams",
    "seed exams (OPEN)",
    "seed exams (CLOSED)",
    "seed surveys (all)",
    "seed user groups",
    "seed exam templates",
    "seed report schedules",
    "seed notifications",
)


def _informational_counts(db: Session, tag: str) -> dict[str, int]:
    course_like = _course_pattern(tag)
    exam_like = _exam_pattern(tag)
    survey_like = _survey_pattern(tag)
    category_like = f"Seed {tag} Category %"
    pool_like = f"Seed {tag} Pool %"
    seed_exam = Exam.title.like(exam_like)
    not_seed_exam = Exam.title.not_like(exam_like)
    non_seed_user = User.email.not_like("%@example.com")
    counts: dict[str, int] = {}

    # Seed rows (SQL section 1)
    counts["seed learners"] = _count(
        db, select(func.count(User.id)).where(User.email.like(f"learner{tag}{_LIKE_ESCAPE}_%@example.com", escape=_LIKE_ESCAPE))
    )
    counts["seed categories"] = _count(db, select(func.count(Category.id)).where(Category.name.like(category_like)))
    counts["seed grading scales"] = _count(
        db, select(func.count(GradingScale.id)).where(GradingScale.name == f"Seed {tag} Standard Scale")
    )
    counts["seed nodes"] = _count(
        db,
        select(func.count(Node.id)).join(Course, Course.id == Node.course_id).where(Course.title.like(course_like)),
    )
    counts["seed question pools"] = _count(db, select(func.count(QuestionPool.id)).where(QuestionPool.name.like(pool_like)))
    counts["seed exams"] = _count(db, select(func.count(Exam.id)).where(seed_exam))
    for status in (ExamStatus.OPEN, ExamStatus.CLOSED):
        counts[f"seed exams ({status.value})"] = _count(
            db, select(func.count(Exam.id)).where(seed_exam, Exam.status == status)
        )
    counts["seed surveys (all)"] = _count(db, select(func.count(Survey.id)).where(Survey.title.like(survey_like)))
    counts["seed user groups"] = _count(
        db, select(func.count(UserGroup.id)).where(UserGroup.name.like(f"Seed {tag} Group %"))
    )
    counts["seed exam templates"] = _count(
        db, select(func.count(ExamTemplate.id)).where(ExamTemplate.name.like(f"Seed {tag} Template %"))
    )
    counts["seed report schedules"] = _count(
        db, select(func.count(ReportSchedule.id)).where(ReportSchedule.name.like(f"Seed {tag} Report Schedule %"))
    )
    counts["seed notifications"] = _count(
        db,
        select(func.count(Notification.id)).where(Notification.message == f"Demo notification generated at {tag}."),
    )

    # Real activity on seed objects (SQL section 4)
    counts["attempts of non-seed users on seed exams"] = _count(
        db,
        select(func.count(Attempt.id))
        .join(Exam, Exam.id == Attempt.exam_id)
        .join(User, User.id == Attempt.user_id)
        .where(seed_exam, non_seed_user),
    )
    counts["schedules of non-seed users on seed exams"] = _count(
        db,
        select(func.count(Schedule.id))
        .join(Exam, Exam.id == Schedule.exam_id)
        .join(User, User.id == Schedule.user_id)
        .where(seed_exam, non_seed_user),
    )
    counts["survey responses of non-seed users on seed surveys"] = _count(
        db,
        select(func.count(SurveyResponse.id))
        .join(Survey, Survey.id == SurveyResponse.survey_id)
        .join(User, User.id == SurveyResponse.user_id)
        .where(Survey.title.like(survey_like), non_seed_user),
    )

    # Real objects that reference seed lookup rows (SQL section 5)
    counts["non-seed exams using a seed category"] = _count(
        db,
        select(func.count(Exam.id)).join(Category, Category.id == Exam.category_id).where(
            Category.name.like(category_like), not_seed_exam
        ),
    )
    counts["non-seed exams using the seed grading scale"] = _count(
        db,
        select(func.count(Exam.id)).join(GradingScale, GradingScale.id == Exam.grading_scale_id).where(
            GradingScale.name == f"Seed {tag} Standard Scale", not_seed_exam
        ),
    )
    counts["non-seed questions pointing at a seed pool"] = _count(
        db,
        select(func.count(Question.id))
        .join(QuestionPool, QuestionPool.id == Question.pool_id)
        .join(Exam, Exam.id == Question.exam_id)
        .where(QuestionPool.name.like(pool_like), not_seed_exam),
    )

    # Untagged content owned by the seed demo accounts (SQL section 6)
    counts["untagged courses owned by instructor@example.com"] = _count(
        db,
        select(func.count(Course.id)).join(User, User.id == Course.created_by_id).where(
            User.email == "instructor@example.com", Course.title.not_like(course_like)
        ),
    )
    counts["untagged exams owned by admin@/instructor@example.com"] = _count(
        db,
        select(func.count(Exam.id)).join(User, User.id == Exam.created_by_id).where(
            User.email.in_(("admin@example.com", "instructor@example.com")), not_seed_exam
        ),
    )
    counts["untagged surveys owned by admin@example.com"] = _count(
        db,
        select(func.count(Survey.id)).join(User, User.id == Survey.created_by_id).where(
            User.email == "admin@example.com", Survey.title.not_like(survey_like)
        ),
    )
    return counts


def _demo_accounts(db: Session) -> list[tuple[str, str, bool]]:
    rows = db.execute(
        select(User.email, User.role, User.is_active).where(User.email.in_(DEMO_ACCOUNT_EMAILS)).order_by(User.email)
    ).all()
    return [(email, role.value, bool(active)) for email, role, active in rows]


def build_plan(
    db: Session,
    tag: str,
    extra_survey_ids: Sequence[uuid.UUID] = (),
    *,
    publish_general: bool = False,
) -> SeedHidePlan:
    """Read the database and say what would change. Issues SELECT statements only."""
    validate_tag(tag)
    plan = SeedHidePlan(tag=tag)
    plan.seed_courses = _seed_courses(db, tag)
    real_tests = _real_tests_on_seed_nodes(db, tag)
    plan.unowned_tests = [test for test in real_tests if test.owner_id is None]
    plan.moves = _plan_moves(db, [test for test in real_tests if test.owner_id is not None])
    plan.surveys_to_hide = _survey_rows(db, Survey.title.like(_survey_pattern(tag)), Survey.is_active.is_(True))
    plan.courses_to_draft = [course for course in plan.seed_courses if course.status == CourseStatus.PUBLISHED.value]

    wanted = list(dict.fromkeys(extra_survey_ids))
    if wanted:
        plan.extra_surveys = _survey_rows(db, Survey.id.in_(wanted))
        found = {survey.id for survey in plan.extra_surveys}
        plan.missing_survey_ids = [survey_id for survey_id in wanted if survey_id not in found]

    if publish_general:
        plan.general_to_publish = _plan_general_publish(db, plan.moves)
    plan.counts = _informational_counts(db, tag)
    plan.demo_accounts = _demo_accounts(db)
    return plan


# ---------------------------------------------------------------------------------------------------------------
# Apply
# ---------------------------------------------------------------------------------------------------------------


@dataclass
class ApplyResult:
    moved: list[tuple[PlannedMove, str, str]] = field(default_factory=list)  # (move, new course, new module)
    surveys_hidden: int = 0
    extra_surveys_hidden: int = 0
    courses_drafted: int = 0
    general_published: int = 0


def _lock_rows(db: Session, plan: SeedHidePlan) -> None:
    """Take row locks on everything apply changes (id-only selects, fixed order, so no deadlocks).

    Locking a target node also blocks a concurrent insert of a test on it, which keeps the exam-per-node title
    check from firing halfway through the move.
    """
    course_ids = {course.id for course in plan.courses_to_draft}
    course_ids.update(p.course_id for p in plan.general_to_publish if p.course_id is not None)
    node_ids = {move.target.node_id for move in plan.moves if move.target.node_id is not None}
    exam_ids = {move.test.exam_id for move in plan.moves}
    survey_ids = {survey.id for survey in plan.surveys_to_hide}
    survey_ids.update(survey.id for survey in plan.extra_surveys_to_hide)
    for column, ids in ((Course.id, course_ids), (Node.id, node_ids), (Exam.id, exam_ids), (Survey.id, survey_ids)):
        if ids:
            db.execute(select(column).where(column.in_(sorted(ids))).order_by(column).with_for_update()).all()


class _Homes:
    """Per owner, the default course and its modules while apply moves tests into them."""

    def __init__(self, db: Session, now: datetime):
        self._db = db
        self._now = now
        self._courses: dict[uuid.UUID, Course] = {}
        self._nodes: dict[uuid.UUID, dict[str, Node]] = {}
        self._max_order: dict[uuid.UUID, int] = {}

    def course(self, owner_id: uuid.UUID) -> Course:
        self._load(owner_id)
        return self._courses[owner_id]

    def node(self, owner_id: uuid.UUID, target: MoveTarget) -> Node:
        self._load(owner_id)
        course = self._courses[owner_id]
        if target.node_id is not None:
            node = self._db.get(Node, target.node_id)
            if node is None or node.course_id != course.id:
                raise RuntimeError(f"planned module {target.node_id} is no longer in the owner's default course")
            return node
        nodes = self._nodes[owner_id]
        node = nodes.get(target.node_title)
        if node is None:
            self._max_order[owner_id] += 1
            node = Node(
                course_id=course.id,
                title=target.node_title,
                order=self._max_order[owner_id],
                created_at=self._now,
                updated_at=self._now,
            )
            self._db.add(node)
            self._db.flush()
            nodes[target.node_title] = node
        return node

    def _load(self, owner_id: uuid.UUID) -> None:
        if owner_id in self._courses:
            return
        first = ensure_owner_default_node(self._db, owner_id, now=self._now)
        course = self._db.get(Course, first.course_id)
        nodes = self._db.scalars(
            select(Node).where(Node.course_id == course.id).order_by(Node.order, Node.created_at, Node.id)
        ).all()
        by_title: dict[str, Node] = {}
        for node in nodes:
            by_title.setdefault(node.title, node)
        self._courses[owner_id] = course
        self._nodes[owner_id] = by_title
        self._max_order[owner_id] = max((node.order for node in nodes), default=0)


def apply_plan(db: Session, plan: SeedHidePlan, *, now: datetime | None = None) -> ApplyResult:
    """Make the planned changes in the caller's transaction. Flushes, never commits."""
    now = now or datetime.now(timezone.utc)
    result = ApplyResult()
    homes = _Homes(db, now)
    tag = plan.tag

    for move in plan.moves:
        test = move.test
        exam = db.get(Exam, test.exam_id)
        node = homes.node(test.owner_id, move.target)
        course = homes.course(test.owner_id)
        exam.node_id = node.id
        exam.updated_at = now
        db.flush()
        db.add(
            AuditLog(
                user_id=exam.created_by_id,
                action=ACTION_TEST_MOVED,
                resource_type="test",
                resource_id=str(exam.id),
                detail=(
                    f"Moved '{exam.title}' from '{test.from_course} / {test.from_node}' to "
                    f"'{course.title} / {node.title}' (seed cleanup, run tag {tag})"
                ),
            )
        )
        result.moved.append((move, course.title, node.title))

    hide_ids = [survey.id for survey in plan.surveys_to_hide]
    extra_ids = [survey.id for survey in plan.extra_surveys_to_hide]
    if hide_ids or extra_ids:
        db.execute(update(Survey).where(Survey.id.in_(hide_ids + extra_ids)).values(is_active=False, updated_at=now))
    result.surveys_hidden = len(hide_ids)
    result.extra_surveys_hidden = len(extra_ids)

    draft_ids = [course.id for course in plan.courses_to_draft]
    if draft_ids:
        db.execute(update(Course).where(Course.id.in_(draft_ids)).values(status=CourseStatus.DRAFT, updated_at=now))
    result.courses_drafted = len(draft_ids)

    for item in plan.general_to_publish:
        course = homes.course(item.owner_id)
        if course.status != CourseStatus.PUBLISHED:
            course.status = CourseStatus.PUBLISHED
            course.updated_at = now
            result.general_published += 1

    db.flush()
    db.add(
        AuditLog(
            user_id=None,
            action=ACTION_SUMMARY,
            resource_type="seed_run",
            resource_id=tag,
            detail=(
                f"tests_moved={len(result.moved)} tests_left_unowned={len(plan.unowned_tests)} "
                f"surveys_hidden={result.surveys_hidden} extra_surveys_hidden={result.extra_surveys_hidden} "
                f"courses_set_to_draft={result.courses_drafted} general_courses_published={result.general_published}"
            ),
        )
    )
    db.flush()
    return result


def verify_result(before: SeedHidePlan, after: SeedHidePlan, result: ApplyResult) -> list[str]:
    """Problems found by re-reading the database after apply (empty list: all good)."""
    problems: list[str] = []
    if after.surveys_to_hide:
        problems.append(f"{len(after.surveys_to_hide)} seed survey(s) are still active")
    if after.courses_to_draft:
        problems.append(f"{len(after.courses_to_draft)} seed course(s) are still PUBLISHED")
    if after.moves:
        problems.append(f"{len(after.moves)} owned real test(s) are still on seed nodes")
    expected_unowned = {test.exam_id for test in before.unowned_tests}
    if {test.exam_id for test in after.unowned_tests} != expected_unowned:
        problems.append("the set of unowned tests left on seed nodes changed")
    if len(after.unowned_tests) + len(after.moves) != len(before.unowned_tests):
        problems.append(
            f"real tests on seed nodes: {len(after.unowned_tests) + len(after.moves)}, expected {len(before.unowned_tests)}"
        )
    if any(survey.is_active for survey in after.extra_surveys):
        problems.append("an extra --survey-id survey is still active")
    if len(result.moved) != len(before.moves):
        problems.append(f"moved {len(result.moved)} test(s), planned {len(before.moves)}")
    for key in INVARIANT_COUNT_KEYS:
        if before.counts.get(key) != after.counts.get(key):
            problems.append(f"'{key}' changed from {before.counts.get(key)} to {after.counts.get(key)}")
    if before.demo_accounts != after.demo_accounts:
        problems.append("a demo account changed")
    return problems


# ---------------------------------------------------------------------------------------------------------------
# Output
# ---------------------------------------------------------------------------------------------------------------


def _quote(text: str | None) -> str:
    return f"'{text}'"


def render_plan(plan: SeedHidePlan, *, publish_general: bool) -> list[str]:
    lines: list[str] = [f"Run tag: {plan.tag}", ""]
    lines.append(f"Seed courses ({len(plan.seed_courses)}):")
    lines += [
        f"  - {_quote(c.title)} | {c.status} | owner {c.owner_email or '-'} | {c.node_count} node(s)"
        for c in plan.seed_courses
    ] or ["  (none)"]

    lines.append("")
    lines.append(f"Real tests sitting on seed nodes, to be moved to their owner's default course ({len(plan.moves)}):")
    lines += [
        f"  - {_quote(m.test.title)} | {m.test.owner_email} | {m.test.status} | attempts {m.test.attempts}, "
        f"schedules {m.test.schedules} | {m.test.from_course} / {m.test.from_node} -> {m.target.describe()}"
        for m in plan.moves
    ] or ["  (none)"]

    if plan.unowned_tests:
        lines.append("")
        lines.append(f"Real tests with no owner, LEFT IN PLACE ({len(plan.unowned_tests)}):")
        lines += [
            f"  - {_quote(t.title)} | {t.status} | attempts {t.attempts}, schedules {t.schedules} | "
            f"{t.from_course} / {t.from_node}"
            for t in plan.unowned_tests
        ]
        lines.append(
            "  WARNING: the seed courses are NOT safe to delete while these exist "
            "(a test is removed together with its node)."
        )

    lines.append("")
    lines.append(f"Active seed surveys to deactivate ({len(plan.surveys_to_hide)}):")
    lines += [
        f"  - {_quote(s.title)} | owner {s.owner_email or '-'} | {s.responses} response(s)" for s in plan.surveys_to_hide
    ] or ["  (none)"]

    lines.append("")
    lines.append(f"PUBLISHED seed courses to set to DRAFT ({len(plan.courses_to_draft)}):")
    lines += [f"  - {_quote(c.title)} | owner {c.owner_email or '-'}" for c in plan.courses_to_draft] or ["  (none)"]

    if plan.extra_surveys:
        lines.append("")
        lines.append(f"Extra surveys named with --survey-id ({len(plan.extra_surveys)}):")
        for survey in plan.extra_surveys:
            state = "active, will be deactivated" if survey in plan.extra_surveys_to_hide else (
                "already hidden by the seed pattern" if survey.is_active else "already inactive"
            )
            lines.append(
                f"  - {survey.id} | {_quote(survey.title)} | owner {survey.owner_email or '-'} | "
                f"{state} | {survey.responses} response(s)"
            )

    if publish_general:
        lines.append("")
        lines.append(f"Default courses to publish (--publish-general) ({len(plan.general_to_publish)}):")
        lines += [
            f"  - {_quote(DEFAULT_COURSE_TITLE)} of {p.owner_email}" + ("" if p.course_id else " (will be created)")
            for p in plan.general_to_publish
        ] or ["  (none)"]

    lines.append("")
    lines.append("Informational counts (this script never changes them):")
    lines += [f"  {key}: {value}" for key, value in plan.counts.items()]
    lines.append("Demo accounts (never touched):")
    lines += [f"  {email} | {role} | {'active' if active else 'inactive'}" for email, role, active in plan.demo_accounts] or [
        "  (none)"
    ]
    return lines


def render_effect_note(plan: SeedHidePlan, *, publish_general: bool) -> list[str]:
    lines = [
        "Effect for learners:",
        f"  - the {len(plan.surveys_to_hide)} seed survey(s) and {len(plan.courses_to_draft)} seed course(s) "
        "disappear from Surveys and Training.",
    ]
    if plan.moves:
        if publish_general:
            lines.append(
                "  - re-homed real tests stay in My Tests under the course 'General', and 'General' is published, "
                "so they stay on the Training page (the owner's other tests in 'General' appear there too)."
            )
        else:
            lines.append(
                "  - re-homed real tests stay in My Tests with the course pill 'General', but leave the Training page "
                "because 'General' is DRAFT. An admin can publish 'General' (or re-run with --publish-general) or "
                "move a test to a published course."
            )
    lines.append("  - app caches are short in-process caches (8-30 s): changes show within about 30 seconds.")
    return lines


def render_result(before: SeedHidePlan, after: SeedHidePlan, result: ApplyResult) -> list[str]:
    extras_before = len(before.extra_surveys_to_hide)
    extras_after = sum(1 for survey in after.extra_surveys if survey.is_active)
    lines = [
        "Before -> after:",
        f"  active seed surveys:       {len(before.surveys_to_hide)} -> {len(after.surveys_to_hide)}",
        f"  PUBLISHED seed courses:    {len(before.courses_to_draft)} -> {len(after.courses_to_draft)}",
        f"  real tests on seed nodes:  {len(before.moves) + len(before.unowned_tests)} -> "
        f"{len(after.moves) + len(after.unowned_tests)} ({len(after.unowned_tests)} unowned, left in place)",
        f"  active extra surveys:      {extras_before} -> {extras_after}",
        f"  default courses published: {result.general_published}",
    ]
    if result.moved:
        lines.append("Moved tests (title | owner | from -> to):")
        lines += [
            f"  {move.test.title} | {move.test.owner_email} | {move.test.from_course} / {move.test.from_node} -> "
            f"{course} / {node}"
            for move, course, node in result.moved
        ]
    return lines


# ---------------------------------------------------------------------------------------------------------------
# CLI
# ---------------------------------------------------------------------------------------------------------------


class _Parser(argparse.ArgumentParser):
    def error(self, message: str):  # argparse exits with 2; this tool's usage errors exit with 1
        raise UsageError(message)


def _uuid_arg(value: str) -> uuid.UUID:
    try:
        return uuid.UUID(value)
    except ValueError:
        raise argparse.ArgumentTypeError(f"not a UUID: {value!r}") from None


def _build_parser() -> argparse.ArgumentParser:
    parser = _Parser(
        prog="hide_seed_content.py",
        description=(
            "Hide the seed content that seed_mass_data.py left in a real database: move real tests off the seed "
            "courses, deactivate the seed surveys and set the seed courses back to DRAFT. Nothing is deleted. "
            "Dry run by default."
        ),
    )
    parser.add_argument("--tag", required=True, help="the seed run tag, 14 digits (production: 20260407131958)")
    parser.add_argument(
        "--survey-id",
        action="append",
        default=[],
        type=_uuid_arg,
        metavar="UUID",
        help="also deactivate this survey (repeatable), e.g. the hand-made 'Deep Survey'",
    )
    parser.add_argument(
        "--publish-general",
        action="store_true",
        help=(
            "also publish the default 'General' course of every owner who gets tests re-homed, so those tests stay "
            "on the Training page. Off by default: it also shows the owner's other tests in 'General' to learners."
        ),
    )
    parser.add_argument("--apply", action="store_true", help="make the changes (default: dry run, nothing is written)")
    return parser


def _default_session_factory() -> tuple[sessionmaker, str | URL]:
    from ..core.config import get_settings
    from .db import create_script_session_factory

    url = get_settings().database_migration_url
    return create_script_session_factory(url), url


def _target_of(session_factory: sessionmaker, fallback: str | URL | None = None) -> str:
    bind = getattr(session_factory, "kw", {}).get("bind")
    url = getattr(bind, "url", None) or fallback
    return describe_target(url) if url is not None else "injected session factory"


def _db_error_summary(exc: Exception) -> str:
    orig = getattr(exc, "orig", None) or exc
    first_line = (str(orig).strip().splitlines() or [""])[0]
    return f"{type(orig).__name__}: {first_line}"


def main(argv: Sequence[str] | None = None, *, session_factory: Callable[[], Session] | None = None) -> int:
    try:
        args = _build_parser().parse_args(argv)
        tag = validate_tag(args.tag)
    except UsageError as exc:
        print(f"error: {exc}", file=sys.stderr)
        return EXIT_USAGE

    fallback_url = None
    if session_factory is None:
        session_factory, fallback_url = _default_session_factory()
    print(f"Target database: {_target_of(session_factory, fallback_url)}")
    print(f"Mode: {'APPLY (one locked, re-verified transaction)' if args.apply else 'DRY RUN (read-only transaction, nothing is written)'}")
    print()

    if args.apply:
        return _run_apply(session_factory, tag, args.survey_id, args.publish_general)
    return _run_dry(session_factory, tag, args.survey_id, args.publish_general)


def _print_lines(lines: Sequence[str]) -> None:
    for line in lines:
        print(line)


def _unknown_surveys_error(plan: SeedHidePlan) -> int:
    for survey_id in plan.missing_survey_ids:
        print(f"error: --survey-id {survey_id} does not exist; nothing was changed", file=sys.stderr)
    return EXIT_USAGE


def _run_dry(session_factory, tag: str, extra_ids: list[uuid.UUID], publish_general: bool) -> int:
    with session_factory() as db:
        try:
            begin_read_only(db)  # must be the first statement of the transaction
            set_local_timeouts(db)
            plan = build_plan(db, tag, extra_ids, publish_general=publish_general)
        finally:
            db.rollback()
    if plan.missing_survey_ids:
        return _unknown_surveys_error(plan)
    _print_lines(render_plan(plan, publish_general=publish_general))
    print()
    _print_lines(render_effect_note(plan, publish_general=publish_general))
    print()
    if plan.has_changes:
        print("DRY RUN: nothing was changed. Re-run with --apply to make the changes above.")
    else:
        print("DRY RUN: nothing to do, the seed content is already hidden.")
    return EXIT_OK


def _abort(db: Session, message: str) -> int:
    db.rollback()
    print(f"ABORTED, rolled back, nothing was changed: {message}", file=sys.stderr)
    return EXIT_ABORTED


def _run_apply(session_factory, tag: str, extra_ids: list[uuid.UUID], publish_general: bool) -> int:
    with session_factory() as db:
        try:
            set_local_timeouts(db)
            plan = build_plan(db, tag, extra_ids, publish_general=publish_general)
            if plan.missing_survey_ids:
                db.rollback()
                return _unknown_surveys_error(plan)
            _print_lines(render_plan(plan, publish_general=publish_general))
            print()
            if not plan.has_changes:
                db.rollback()
                print("APPLY: nothing to do, the seed content is already hidden. Nothing was written.")
                return EXIT_OK

            _lock_rows(db, plan)
            locked_plan = build_plan(db, tag, extra_ids, publish_general=publish_general)
            if locked_plan.signature() != plan.signature():
                return _abort(db, "the data changed between the first read and the row locks; run it again")

            result = apply_plan(db, locked_plan)
            after = build_plan(db, tag, extra_ids)
            problems = verify_result(locked_plan, after, result)
            if problems:
                return _abort(db, "verification failed: " + "; ".join(problems))
            db.commit()
        except (OperationalError, IntegrityError) as exc:
            return _abort(db, _db_error_summary(exc))
        except BaseException:
            db.rollback()
            raise

    print("APPLY: committed.")
    _print_lines(render_result(locked_plan, after, result))
    print()
    _print_lines(render_effect_note(locked_plan, publish_general=publish_general))
    return EXIT_OK
