"""Attempt lifecycle: deadlines and closing overdue attempts.

Leaf module: top-level imports are limited to the standard library, sqlalchemy, ..models and
..modules.tests.proctoring_requirements. The attempt routes import this module, so their helpers
(_auto_score_attempt, _invalidate_attempt_list_cache) and ..services.normalized_relations are imported inside
functions. Never bind SessionLocal at module level: the sweeper resolves it at call time (see
_default_session_factory), so a patched factory is always honoured.
"""
from __future__ import annotations

import contextlib
import json
import logging
from collections import Counter
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from enum import Enum
from pathlib import Path
from typing import Literal

from sqlalchemy import and_, exists, func, select

from ..models import Attempt, AttemptAnswer, AttemptStatus, AuditLog, Exam, ProctoringEvent, SeverityEnum
from ..modules.tests.proctoring_requirements import get_proctoring_requirements

logger = logging.getLogger("syra")

SUBMIT_GRACE = timedelta(seconds=30)                 # same 30 s the answer/submit checks always used
UNTIMED_MAX_DURATION = timedelta(hours=24)           # attempts on untimed tests close 24 h after start
TIMEOUT_EVENT_TYPE = "AUTO_SUBMITTED_TIMEOUT"        # unchanged event_type (legacy rows keep matching)
# Informational notes: listed in the raw event log but never counted as violations, alerts, risk or flags.
# Callers filter by event_type (not severity) so legacy MEDIUM rows are excluded too.
NON_VIOLATION_EVENT_TYPES = frozenset({TIMEOUT_EVENT_TYPE})
AUDIT_ACTION_UNVERIFIED_TIMEOUT_REMOVED = "ATTEMPT_REMOVED_UNVERIFIED_TIMEOUT"
# backend/storage/identity: the directory precheck (EVIDENCE_DIR) and verify-identity write identity images to.
IDENTITY_STORAGE_DIR = Path(__file__).resolve().parents[3] / "storage" / "identity"
AUDIT_DETAIL_MAX_LENGTH = 2048                       # audit_logs.detail is String(2048)
_IDENTITY_FLAG_KEYS = (                               # the keys get_proctoring_requirements reads for identity
    "identity_required",
    "id_verification_required",
    "require_identity_verification",
    "require_id_verification",
    "require_id_document",
    "id_document_required",
)


def _default_session_factory():
    from ..db import session as db_session

    return db_session.SessionLocal


def _as_utc(value: datetime | None) -> datetime | None:
    """Naive datetimes (SQLite paths, legacy rows) are UTC."""
    if value is None:
        return None
    if value.tzinfo is None or value.tzinfo.utcoffset(value) is None:
        return value.replace(tzinfo=timezone.utc)
    return value.astimezone(timezone.utc)


def time_limit_minutes(exam) -> int | None:
    """Exam time limit in minutes, None when untimed. Works for Exam rows, Row tuples and SimpleNamespace doubles."""
    raw = getattr(exam, "time_limit", None) if exam is not None else None
    try:
        value = int(raw) if raw is not None else 0
    except (TypeError, ValueError):
        value = 0
    return value if value > 0 else None


def deadline_from(started_at, limit_minutes) -> datetime | None:
    started = _as_utc(started_at)
    if started is None:
        return None
    return started + (timedelta(minutes=limit_minutes) if limit_minutes else UNTIMED_MAX_DURATION)


def close_at_from(started_at, limit_minutes) -> datetime | None:
    deadline = deadline_from(started_at, limit_minutes)
    if deadline is None:
        return None
    return deadline + SUBMIT_GRACE if limit_minutes else deadline


def is_overdue_from(started_at, limit_minutes, now: datetime) -> bool:
    close_at = close_at_from(started_at, limit_minutes)
    return close_at is not None and _as_utc(now) > close_at


def attempt_deadline(attempt) -> datetime | None:
    return deadline_from(getattr(attempt, "started_at", None), time_limit_minutes(getattr(attempt, "exam", None)))


def attempt_is_overdue(attempt, now: datetime) -> bool:
    # Must not touch the session (attempt.exam) when started_at is None: DummySession-based CI tests rely on it.
    started_at = getattr(attempt, "started_at", None)
    if started_at is None:
        return False
    return is_overdue_from(started_at, time_limit_minutes(getattr(attempt, "exam", None)), now)


class CloseOutcome(str, Enum):
    OPEN = "open"                        # not overdue (or no longer overdue after re-read)
    NOT_IN_PROGRESS = "not_in_progress"  # someone else closed it first
    GONE = "gone"                        # row deleted concurrently
    SKIPPED = "skipped"                  # sweeper only: row locked by someone else
    FINALIZED = "finalized"              # scored, SUBMITTED, submitted_at = deadline, note written
    REMOVED = "removed"                  # never-verified empty attempt deleted (added by the C1b fix)


@dataclass(frozen=True)
class CloseResult:
    outcome: CloseOutcome
    pending_manual_review: bool = False


def close_attempt_if_overdue(
    db,
    attempt,
    *,
    source: str,
    now: datetime | None = None,
    lock: Literal["wait", "held"] = "wait",
) -> CloseResult:
    """Close `attempt` if its time (plus grace) ran out. Request paths only; the sweeper uses _close_locked directly.

    lock="held": the caller already holds SELECT ... FOR UPDATE on this row in the current transaction (submit).
    lock="wait": take a blocking row lock and re-read the row before acting (GET / resolve / create).
    """
    now = _as_utc(now) or datetime.now(timezone.utc)
    if attempt.status != AttemptStatus.IN_PROGRESS:      # status first: DummySession doubles may be SUBMITTED
        return CloseResult(CloseOutcome.NOT_IN_PROGRESS)
    if not attempt_is_overdue(attempt, now):             # pure check, no session call
        return CloseResult(CloseOutcome.OPEN)
    if lock == "wait":
        locked = db.scalar(
            select(Attempt)
            .where(Attempt.id == attempt.id)
            .with_for_update(of=Attempt)                     # never lock exam rows
            .execution_options(populate_existing=True)       # overwrite a stale identity-map copy
        )
        if locked is None:
            return CloseResult(CloseOutcome.GONE)
    else:
        locked = attempt
    return _close_locked(db, locked, now=now, source=source, release_on_noop=(lock == "wait"))


def _close_locked(db, attempt, *, now, source, release_on_noop) -> CloseResult:
    """Close a row-locked attempt that is still IN_PROGRESS and overdue; otherwise a no-op."""
    if attempt.status != AttemptStatus.IN_PROGRESS:
        if release_on_noop:
            db.commit()   # releases the row lock; nothing else is pending in these paths (expire_on_commit=False)
        return CloseResult(CloseOutcome.NOT_IN_PROGRESS)
    if not attempt_is_overdue(attempt, now):
        if release_on_noop:
            db.commit()
        return CloseResult(CloseOutcome.OPEN)
    deadline = attempt_deadline(attempt)
    if should_remove_unverified_attempt(db, attempt, deadline):
        remove_unverified_attempt(db, attempt, now=now, deadline=deadline, source=source)
        return CloseResult(CloseOutcome.REMOVED)
    pending = _finalize_overdue_attempt(db, attempt, now=now, deadline=deadline, source=source)
    return CloseResult(CloseOutcome.FINALIZED, pending_manual_review=pending)


def exam_requires_identity(exam) -> bool:
    """Same source as the identity gates. A test with no stored proctoring config requires identity (the default)."""
    from .normalized_relations import exam_proctoring

    payload = exam_proctoring(exam) or {}
    if getattr(exam, "proctoring_config_rel", None) is None and not any(key in payload for key in _IDENTITY_FLAG_KEYS):
        return True       # get_proctoring_requirements({}) would say False; the product default is True
    return bool(get_proctoring_requirements(payload)["identity_required"])


def identity_passed_in_time(attempt, deadline: datetime | None) -> bool:
    """The journey's definition (Rules page, proctoring WS): verified AND precheck passed, no later than the deadline."""
    passed_at = _as_utc(getattr(attempt, "precheck_passed_at", None))
    verified = bool(getattr(attempt, "id_verified", False) or getattr(attempt, "identity_verified", False))
    return verified and passed_at is not None and (deadline is None or passed_at <= _as_utc(deadline))


def attempt_has_answers(db, attempt_id) -> bool:
    """Any saved answer row counts, whatever its content."""
    return bool(db.scalar(select(exists().where(AttemptAnswer.attempt_id == attempt_id))))


def timed_out_without_answers_clause():
    """SQL: the attempt has a timeout note and no saved answer row (same "answered" rule as attempt_has_answers)."""
    return and_(
        exists().where(ProctoringEvent.attempt_id == Attempt.id, ProctoringEvent.event_type == TIMEOUT_EVENT_TYPE),
        ~exists().where(AttemptAnswer.attempt_id == Attempt.id),
    )


def completed_attempt_clause():
    """SQL: the dashboards' "completed": not in progress, and not closed by the timeout with nothing answered."""
    return and_(Attempt.status != AttemptStatus.IN_PROGRESS, ~timed_out_without_answers_clause())


def should_remove_unverified_attempt(db, attempt, deadline) -> bool:
    """Evaluated only on an IN_PROGRESS, overdue, row-locked attempt (see _close_locked)."""
    exam = attempt.exam
    if exam is None:
        return False
    return (
        exam_requires_identity(exam)
        and not identity_passed_in_time(attempt, deadline)
        and not attempt_has_answers(db, attempt.id)
    )


def _removal_audit_detail(*, exam_id, user_id, source, deadline, selfie_path, id_doc_path) -> str:
    """JSON for the removal audit row. Long paths are shortened (never the structure) to fit the detail column."""
    def _render(limit: int) -> str:
        return json.dumps({
            "exam_id": str(exam_id),
            "user_id": str(user_id),
            "source": source,
            "deadline": deadline.isoformat() if deadline is not None else None,
            "selfie_path": selfie_path[:limit] if selfie_path is not None else None,
            "id_doc_path": id_doc_path[:limit] if id_doc_path is not None else None,
        })

    limit = max(len(selfie_path or ""), len(id_doc_path or ""))
    detail = _render(limit)
    while len(detail) > AUDIT_DETAIL_MAX_LENGTH and limit > 0:
        limit //= 2
        detail = _render(limit)
    return detail


def remove_unverified_attempt(db, attempt, *, now, deadline, source: str) -> None:
    """Delete a never-verified empty attempt and write its audit row in one commit; then drop its identity files."""
    from ..modules.attempts.routes_public import _invalidate_attempt_list_cache

    # Copy what is needed after the delete: never read attributes of a deleted instance.
    attempt_id, exam_id, user_id = attempt.id, attempt.exam_id, attempt.user_id
    selfie_path, id_doc_path = attempt.selfie_path, attempt.id_doc_path   # the only trace of Supabase uploads
    detail = _removal_audit_detail(
        exam_id=exam_id, user_id=user_id, source=source, deadline=deadline,
        selfie_path=selfie_path, id_doc_path=id_doc_path,
    )
    db.add(AuditLog(
        user_id=None,                                  # the system acted
        action=AUDIT_ACTION_UNVERIFIED_TIMEOUT_REMOVED,
        resource_type="attempt",
        resource_id=str(attempt_id),
        detail=detail,
    ))
    db.delete(attempt)                                 # ORM cascade removes answers and events
    db.commit()                                        # one transaction: delete + audit row
    for path in IDENTITY_STORAGE_DIR.glob(f"{attempt_id}_*"):   # after the commit, best effort
        with contextlib.suppress(OSError):
            path.unlink()
    _invalidate_attempt_list_cache()
    logger.info(
        "Removed never-verified empty attempt %s (exam %s, learner %s) via %s at %s",
        attempt_id, exam_id, user_id, source, now.isoformat(),
    )


def _finalize_overdue_attempt(db, attempt, *, now, deadline, source) -> bool:
    """Score saved answers, mark SUBMITTED at the deadline, write the timeout note, commit.

    Returns whether manual review is pending.
    """
    from ..modules.attempts.routes_public import _auto_score_attempt, _invalidate_attempt_list_cache

    limit = time_limit_minutes(attempt.exam)
    answered = db.scalar(
        select(func.count()).select_from(AttemptAnswer).where(AttemptAnswer.attempt_id == attempt.id)
    ) or 0
    score_result = _auto_score_attempt(attempt, db)          # identical scoring to submit
    attempt.status = AttemptStatus.SUBMITTED
    attempt.submitted_at = deadline                          # duration == limit (24 h for untimed)
    attempt.score = score_result["score"]
    attempt.grade = score_result.get("grade") if attempt.score is not None else None   # same rule as submit
    db.add(attempt)
    db.add(ProctoringEvent(
        attempt_id=attempt.id,
        event_type=TIMEOUT_EVENT_TYPE,
        severity=SeverityEnum.LOW,
        detail=(
            f"Attempt auto-submitted after timeout ({limit} min limit)"
            if limit
            else "Attempt auto-submitted after 24 h without submission (no time limit)"
        ),
        meta={
            "source": source,
            "deadline": deadline.isoformat(),
            "closed_at": now.isoformat(),
            "time_limit_minutes": limit,
            "grace_seconds": int(SUBMIT_GRACE.total_seconds()) if limit else 0,
            "answered_count": int(answered),
        },
        occurred_at=now,                  # when the system acted; submitted_at carries the deadline
    ))
    db.commit()
    _invalidate_attempt_list_cache()
    return bool(score_result.get("pending_manual_review"))


def close_overdue_attempts_for(db, *, exam_id, user_id, source: str, now: datetime | None = None) -> list[CloseResult]:
    """Close every overdue IN_PROGRESS attempt this user has on this exam (one row lock at a time)."""
    now = _as_utc(now) or datetime.now(timezone.utc)
    candidates = db.scalars(
        select(Attempt)
        .where(Attempt.exam_id == exam_id, Attempt.user_id == user_id, Attempt.status == AttemptStatus.IN_PROGRESS)
        .order_by(Attempt.started_at.asc())
    ).all()                                               # DummySession tests only provide .scalars().all()
    return [close_attempt_if_overdue(db, attempt, source=source, now=now) for attempt in candidates]


def sweep_overdue_attempts(*, session_factory=None, now: datetime | None = None) -> dict[str, int]:
    """Close every overdue IN_PROGRESS attempt. Returns counts per outcome (plus "failed")."""
    factory = session_factory or _default_session_factory()
    now = _as_utc(now) or datetime.now(timezone.utc)
    stats: Counter = Counter()
    with factory() as db:   # light query: no ORM objects, no lazy exam loads
        rows = db.execute(
            select(Attempt.id, Attempt.started_at, Exam.time_limit)
            .join(Exam, Exam.id == Attempt.exam_id)
            .where(Attempt.status == AttemptStatus.IN_PROGRESS, Attempt.started_at.is_not(None))
        ).all()
    due_ids = [row.id for row in rows if is_overdue_from(row.started_at, time_limit_minutes(row), now)]
    for attempt_id in due_ids:
        with factory() as db:                               # one short transaction per attempt
            try:
                locked = db.scalar(
                    select(Attempt)
                    .where(Attempt.id == attempt_id, Attempt.status == AttemptStatus.IN_PROGRESS)
                    .with_for_update(skip_locked=True, of=Attempt)   # a learner's submit/answer holds it: skip
                )
                if locked is None:
                    stats["skipped"] += 1
                    continue
                stats[_close_locked(db, locked, now=now, source="sweeper", release_on_noop=True).outcome.value] += 1
            except Exception:
                db.rollback()
                logger.warning("Failed to close overdue attempt %s", attempt_id, exc_info=True)
                stats["failed"] += 1
    if stats["finalized"]:
        logger.info("Auto-submitted %d stale IN_PROGRESS attempt(s)", stats["finalized"])
    if stats["removed"]:
        logger.info("Removed %d never-verified empty attempt(s) at timeout", stats["removed"])
    if stats["failed"]:
        logger.warning("Stale attempt sweep: %d attempt(s) failed to close", stats["failed"])
    return {key: value for key, value in stats.items() if value}
