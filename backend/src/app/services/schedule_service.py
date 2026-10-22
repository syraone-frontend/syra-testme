from __future__ import annotations

import json
import logging
from datetime import datetime, timedelta, timezone

from fastapi import HTTPException
from sqlalchemy import func, select
from sqlalchemy.orm import Session, joinedload, load_only

from ..api.deps import ensure_exam_owner, ensure_permission, normalize_utc_datetime, parse_uuid_param
from ..models import Attempt, AttemptStatus, Category, Course, Exam, Node, Question, RoleEnum, Schedule, User
from ..schemas import ExamRead, Message, ScheduleBase, ScheduleRead, ScheduleUpdate
from ..utils.response_cache import TimedSingleFlightCache
from .audit import write_audit_log
from .sanitization import sanitize_plain_text
from .normalized_relations import exam_archived_at
from ..core.i18n import translate as _t
from ..modules.users.service import schedulable_learners_clause
from .notifications import notify_user

logger = logging.getLogger(__name__)
_schedulable_tests_cache: TimedSingleFlightCache[list[ExamRead]] = TimedSingleFlightCache(ttl_seconds=30.0)
_schedule_list_cache: TimedSingleFlightCache[list[ScheduleRead]] = TimedSingleFlightCache(ttl_seconds=10.0)


def ensure_exam_schedulable(exam: Exam | None) -> None:
    if exam and exam_archived_at(exam):
        raise HTTPException(status_code=400, detail=_t("cannot_schedule_archived"))


def _actor_can_link_user(db: Session, actor, user: User | None) -> bool:
    """True when ``user`` is a LEARNER the actor created, or who attempted or is scheduled on the actor's exams."""
    if user is None or user.role != RoleEnum.LEARNER:
        return False
    return bool(
        db.scalar(
            select(func.count()).select_from(User).where(User.id == user.id, schedulable_learners_clause(actor))
        )
    )


def _schedulable_learner_or_404(db: Session, actor, user_id) -> User:
    user = db.get(User, user_id) if user_id else None
    if not _actor_can_link_user(db, actor, user):
        raise HTTPException(status_code=404, detail=_t("user_not_found"))
    return user


def validate_schedule_time(
    scheduled_at: datetime | None,
    *,
    allow_existing_past: bool = False,
    previous_scheduled_at: datetime | None = None,
) -> None:
    normalized = normalize_utc_datetime(scheduled_at)
    previous_normalized = normalize_utc_datetime(previous_scheduled_at)
    cutoff = datetime.now(timezone.utc) - timedelta(minutes=1)
    if (
        normalized
        and normalized < cutoff
        and not (allow_existing_past and previous_normalized and previous_normalized < cutoff)
    ):
        raise HTTPException(status_code=422, detail=_t("cannot_schedule_past"))


def serialize_schedule(schedule: Schedule) -> ScheduleRead:
    exam = schedule.exam
    user = getattr(schedule, "user", None)
    exam_type = getattr(exam, "type", None) if exam else None
    exam_type_value = getattr(exam_type, "value", exam_type) if exam_type else None
    test_title = exam.title if exam else None
    return ScheduleRead(
        id=schedule.id,
        exam_id=schedule.exam_id,
        test_id=schedule.exam_id,
        user_id=schedule.user_id,
        scheduled_at=schedule.scheduled_at,
        access_mode=schedule.access_mode,
        notes=schedule.notes,
        created_at=schedule.created_at,
        updated_at=schedule.updated_at,
        user_name=user.name if user else None,
        user_student_id=user.user_id if user else None,
        test_title=test_title,
        exam_title=exam.title if exam else None,
        exam_type=exam_type,
        exam_time_limit=exam.time_limit if exam else None,
        test_name=test_title,
        test_type=exam_type_value,
        test_time_limit=exam.time_limit if exam else None,
    )


def serialize_schedulable_test(exam: Exam) -> ExamRead:
    node = exam.node
    course = node.course if node else None
    category_name = exam.category.name if exam.category else None
    question_count = getattr(exam, "_question_count", None)
    return ExamRead(
        id=exam.id,
        node_id=exam.node_id,
        node_title=node.title if node else None,
        course_id=course.id if course else None,
        course_title=course.title if course else None,
        title=exam.title,
        type=exam.type,
        status=exam.status,
        time_limit=exam.time_limit,
        max_attempts=exam.max_attempts,
        passing_score=exam.passing_score,
        description=exam.description,
        category_id=exam.category_id,
        grading_scale_id=exam.grading_scale_id,
        category_name=category_name,
        created_at=exam.created_at,
        updated_at=exam.updated_at,
        question_count=int(question_count or 0),
    )


def create_schedule(*, db: Session, body: ScheduleBase, actor) -> ScheduleRead:
    exam_id = body.exam_id or body.test_id
    exam = db.get(Exam, exam_id) if exam_id else None
    if exam_id and not exam:
        raise HTTPException(status_code=404, detail=_t("test_not_found"))
    if exam is not None:
        ensure_exam_owner(exam, actor)
    ensure_exam_schedulable(exam)
    _schedulable_learner_or_404(db, actor, body.user_id)
    existing = db.scalar(select(Schedule).where(Schedule.user_id == body.user_id, Schedule.exam_id == exam_id))
    if existing:
        raise HTTPException(status_code=409, detail=_t("schedule_already_exists"))
    validate_schedule_time(body.scheduled_at)
    now = datetime.now(timezone.utc)
    payload = body.model_dump(exclude={"test_id"})
    payload["exam_id"] = exam_id
    if "notes" in payload and payload["notes"]:
        payload["notes"] = sanitize_plain_text(payload["notes"])
    schedule = Schedule(**payload, created_at=now, updated_at=now)
    try:
        db.add(schedule)
        db.commit()
    except Exception:
        db.rollback()
        logger.exception("Failed to create schedule for user %s and test %s", body.user_id, exam_id)
        raise HTTPException(status_code=409, detail=_t("schedule_already_exists"))
    db.refresh(schedule)
    write_audit_log(
        db,
        getattr(actor, "id", None),
        action="SCHEDULE_CREATED",
        resource_type="schedule",
        resource_id=str(schedule.id),
        detail=f"exam={schedule.exam_id}; user={schedule.user_id}; mode={schedule.access_mode.value}",
    )
    notify_schedule_change(db, schedule, updated=False)
    invalidate_schedule_caches()
    return serialize_schedule(schedule)


def list_schedulable_tests(*, db: Session, current) -> list[ExamRead]:
    def _load_tests() -> list[ExamRead]:
        question_count_sq = (
            select(func.count())
            .select_from(Question)
            .where(Question.exam_id == Exam.id)
            .correlate(Exam)
            .scalar_subquery()
        )
        exams = db.execute(
            select(Exam, question_count_sq.label("question_count"))
            .options(
                load_only(
                    Exam.id,
                    Exam.node_id,
                    Exam.title,
                    Exam.type,
                    Exam.status,
                    Exam.time_limit,
                    Exam.max_attempts,
                    Exam.passing_score,
                    Exam.description,
                    Exam.category_id,
                    Exam.grading_scale_id,
                    Exam.created_at,
                    Exam.updated_at,
                    Exam.library_pool_id,
                ),
                joinedload(Exam.node)
                .load_only(Node.id, Node.title, Node.course_id)
                .joinedload(Node.course)
                .load_only(Course.id, Course.title),
                joinedload(Exam.category).load_only(Category.id, Category.name),
            )
            .where(Exam.library_pool_id.is_(None))
            .where(Exam.created_by_id == current.id)
            .order_by(Exam.created_at.desc())
        ).all()
        items: list[ExamRead] = []
        for exam, question_count in exams:
            setattr(exam, "_question_count", int(question_count or 0))
            items.append(serialize_schedulable_test(exam))
        return items

    cache_key = json.dumps(
        {"user_id": str(getattr(current, "id", "")), "role": getattr(current.role, "value", current.role)},
        sort_keys=True,
    )
    return _schedulable_tests_cache.get_or_compute(cache_key, _load_tests)


def list_schedules(*, db: Session, current, exam_id: str | None = None) -> list[ScheduleRead]:
    resolved_exam_id = str(parse_uuid_param(exam_id, detail=_t("exam_not_found"))) if exam_id else None
    cache_key = json.dumps(
        {
            "role": getattr(current.role, "value", current.role),
            "user_id": str(getattr(current, "id", "")),
            "exam_id": resolved_exam_id,
        },
        sort_keys=True,
    )

    def _load_schedules() -> list[ScheduleRead]:
        query = (
            select(Schedule)
            .options(
                load_only(
                    Schedule.id,
                    Schedule.exam_id,
                    Schedule.user_id,
                    Schedule.scheduled_at,
                    Schedule.access_mode,
                    Schedule.notes,
                    Schedule.created_at,
                    Schedule.updated_at,
                ),
                joinedload(Schedule.exam).load_only(
                    Exam.id,
                    Exam.title,
                    Exam.type,
                    Exam.time_limit,
                ),
                joinedload(Schedule.user).load_only(
                    User.id,
                    User.name,
                    User.user_id,
                ),
            )
            .order_by(Schedule.scheduled_at.asc())
        )
        if current.role == RoleEnum.LEARNER:
            query = query.where(Schedule.user_id == current.id)
        else:
            ensure_permission(db, current, "Assign Schedules")
            query = query.join(Schedule.exam).where(Exam.created_by_id == current.id)
        if resolved_exam_id is not None:
            query = query.where(Schedule.exam_id == resolved_exam_id)
        schedules = db.execute(query).unique().scalars().all()
        return [serialize_schedule(schedule) for schedule in schedules]

    return _schedule_list_cache.get_or_compute(cache_key, _load_schedules)


def update_schedule(*, db: Session, schedule_id: str, body: ScheduleUpdate, actor) -> ScheduleRead:
    schedule_pk = parse_uuid_param(schedule_id, detail=_t("not_found"))
    schedule = db.get(Schedule, schedule_pk)
    if not schedule:
        raise HTTPException(status_code=404, detail=_t("not_found"))
    payload = body.model_dump(exclude_unset=True)
    new_exam_id = payload.get("exam_id") or payload.get("test_id")
    target_exam_id = new_exam_id or schedule.exam_id
    target_exam = db.get(Exam, target_exam_id) if target_exam_id else None
    if new_exam_id and not target_exam:
        raise HTTPException(status_code=404, detail=_t("test_not_found"))
    if target_exam is not None:
        ensure_exam_owner(target_exam, actor)
    ensure_exam_schedulable(target_exam)
    previous_scheduled_at = schedule.scheduled_at
    for field, value in payload.items():
        if value is None and field == "scheduled_at":
            continue
        setattr(schedule, field, value)
    validate_schedule_time(
        schedule.scheduled_at,
        allow_existing_past=True,
        previous_scheduled_at=previous_scheduled_at,
    )
    schedule.updated_at = datetime.now(timezone.utc)
    try:
        db.add(schedule)
        db.commit()
    except Exception:
        db.rollback()
        logger.exception("Failed to update schedule %s", schedule_id)
        raise HTTPException(status_code=409, detail=_t("schedule_update_conflict"))
    db.refresh(schedule)
    scheduled_at_str = schedule.scheduled_at.isoformat() if schedule.scheduled_at else "unset"
    write_audit_log(
        db,
        getattr(actor, "id", None),
        action="SCHEDULE_UPDATED",
        resource_type="schedule",
        resource_id=str(schedule.id),
        detail=f"mode={schedule.access_mode.value}; scheduled_at={scheduled_at_str}",
    )
    notify_schedule_change(db, schedule, updated=True)
    invalidate_schedule_caches()
    return serialize_schedule(schedule)


def delete_schedule(*, db: Session, schedule_id: str, actor) -> Message:
    schedule_pk = parse_uuid_param(schedule_id, detail=_t("not_found"))
    schedule = db.get(Schedule, schedule_pk)
    if not schedule:
        raise HTTPException(status_code=404, detail=_t("not_found"))
    if schedule.exam_id:
        exam = db.get(Exam, schedule.exam_id)
        if exam is not None:
            ensure_exam_owner(exam, actor)
    active_attempt = db.scalar(
        select(Attempt.id)
        .where(
            Attempt.exam_id == schedule.exam_id,
            Attempt.user_id == schedule.user_id,
            Attempt.status == AttemptStatus.IN_PROGRESS,
        )
        .limit(1)
    )
    if active_attempt:
        raise HTTPException(status_code=409, detail=_t("cannot_delete_active_attempt"))
    detail = f"exam={schedule.exam_id}; user={schedule.user_id}"
    try:
        db.delete(schedule)
        db.commit()
    except Exception:
        db.rollback()
        logger.exception("Failed to delete schedule %s", schedule_id)
        raise HTTPException(status_code=409, detail=_t("schedule_delete_conflict"))
    write_audit_log(
        db,
        getattr(actor, "id", None),
        action="SCHEDULE_DELETED",
        resource_type="schedule",
        resource_id=schedule_id,
        detail=detail,
    )
    invalidate_schedule_caches()
    return Message(detail=_t("deleted"))


def notify_schedule_change(db: Session, schedule: Schedule, *, updated: bool) -> None:
    scheduled_at = schedule.scheduled_at.isoformat() if schedule.scheduled_at else "unspecified time"
    title = "Schedule updated" if updated else "Schedule created"
    action = "updated" if updated else "scheduled"
    notify_user(
        db,
        schedule.user_id,
        title=title,
        message=f"{schedule_title(schedule)} has been {action} for {scheduled_at}.",
        link="/schedule",
    )


def schedule_title(schedule: Schedule) -> str:
    exam = schedule.exam
    return getattr(exam, "title", None) or "Scheduled test"


def invalidate_schedule_caches() -> None:
    _schedulable_tests_cache.invalidate()
    _schedule_list_cache.invalidate()
    from . import exam_compat_service

    exam_compat_service._invalidate_learner_exam_list_cache()
