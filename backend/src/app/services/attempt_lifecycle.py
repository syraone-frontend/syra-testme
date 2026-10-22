"""Attempt lifecycle: deadlines and closing overdue attempts.

Leaf module: top-level imports are limited to the standard library, sqlalchemy and ..models. The attempt routes
import this module, so their helpers (_auto_score_attempt, _invalidate_attempt_list_cache) are imported inside
functions. Never bind SessionLocal at module level: the sweeper resolves it at call time (see
_default_session_factory), so a patched factory is always honoured.
"""
from __future__ import annotations

import logging
from collections import Counter
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from enum import Enum
from typing import Literal

from sqlalchemy import func, select

from ..models import Attempt, AttemptAnswer, AttemptStatus, Exam, ProctoringEvent, SeverityEnum

logger = logging.getLogger("syra")

SUBMIT_GRACE = timedelta(seconds=30)                 # same 30 s the answer/submit checks always used
UNTIMED_MAX_DURATION = timedelta(hours=24)           # attempts on untimed tests close 24 h after start
TIMEOUT_EVENT_TYPE = "AUTO_SUBMITTED_TIMEOUT"        # unchanged event_type (legacy rows keep matching)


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
    pending = _finalize_overdue_attempt(db, attempt, now=now, deadline=deadline, source=source)
    return CloseResult(CloseOutcome.FINALIZED, pending_manual_review=pending)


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
        severity=SeverityEnum.MEDIUM,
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
    if stats["failed"]:
        logger.warning("Stale attempt sweep: %d attempt(s) failed to close", stats["failed"])
    return {key: value for key, value in stats.items() if value}
