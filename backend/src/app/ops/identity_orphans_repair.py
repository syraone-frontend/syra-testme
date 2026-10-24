"""Repair tool for learners hit by the never-verified-attempt bug (dry run by default).

Before the fix, an attempt whose required identity check was never passed was scored 0 % at timeout and counted
against max_attempts, so the learner could not try again. This tool removes those attempts so the learner can start
the test again. It selects an attempt only if ALL of these hold:

- status SUBMITTED (never GRADED: a human acted on those), started at or after --since;
- the old sweeper's AUTO_SUBMITTED_TIMEOUT note exists;
- the test requires identity (current config; a test with no stored config requires it) and the identity check was not
  passed in time, using the SAME helpers as the runtime (services/attempt_lifecycle.py);
- no saved answer rows and no certificate-review event.

The removal itself is services.attempt_lifecycle.remove_unverified_attempt(source="repair_script"): one audit row with
user_id NULL (the system acted), the attempt deleted with its answers and events, one commit per attempt, and the local
identity image files dropped afterwards. Images stored remotely are left alone; their paths are in the audit row and
in the --backup-json file.

A dry run (the default) plans inside a READ ONLY transaction, so Postgres rejects any write. With --apply:

1. the plan is built and printed, and the --backup-json file (required with --apply) is written and verified BEFORE
   anything is deleted;
2. each attempt is then handled in its own transaction: lock the row, re-check the whole predicate (and that its events
   are still the ones in the backup), remove it, commit. Because the removal helper commits once per attempt, one
   all-or-nothing transaction is not possible; instead every removal is complete (attempt + audit row) or absent,
   an interrupted run can simply be started again (the plan is recomputed), and an attempt that changed after the plan
   (for example a late answer) is skipped and reported;
3. a final read-only check confirms that no removed attempt is left.

Exit codes: 0 done (or nothing to do), 1 usage error, 2 aborted: nothing was removed before a backup/plan problem,
or the run stopped/skipped something (the output says what was removed and what was not). Any database error (or
RuntimeError) in the dry run or the apply ends with status 2 and a one-line summary, never a traceback. Ctrl-C rolls
back the current transaction and re-raises KeyboardInterrupt; every removal committed before it is complete.
"""
from __future__ import annotations

import argparse
import json
import os
import sys
import uuid
from collections import Counter
from dataclasses import dataclass, field
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Callable, Sequence

from sqlalchemy import exists, func, select
from sqlalchemy import inspect as sa_inspect
from sqlalchemy.exc import DBAPIError
from sqlalchemy.orm import Session, selectinload

from ..models import Attempt, AttemptAnswer, AttemptStatus, ProctoringEvent, User
from ..services import attempt_lifecycle as lifecycle
from .db import (
    ScriptArgParser,
    UsageError,
    begin_read_only,
    db_error_summary,
    default_script_session_factory,
    script_target_of,
    set_local_timeouts,
)

EXIT_OK = 0
EXIT_USAGE = 1
EXIT_ABORTED = 2

SOURCE = "repair_script"
# The two events attempts/routes_public.py writes when staff review a certificate (kept literal so this module does
# not import that route module at load time; remove_unverified_attempt imports it inside the function).
CERTIFICATE_REVIEW_EVENT_TYPES = ("CERTIFICATE_REVIEW_APPROVED", "CERTIFICATE_REVIEW_REJECTED")
# Columns left out of the backup: derived from the identity images (a face embedding and the text read off the ID).
BACKUP_OMITTED_ATTEMPT_COLUMNS = frozenset({"face_signature", "id_text"})
BACKUP_FORMAT = 1

SKIP_LABELS = {
    "graded": "GRADED (a person acted on them)",
    "has_answers": "have saved answers",
    "certificate_review": "have a certificate review",
    "identity_not_required": "identity not required (current config)",
    "identity_passed_in_time": "identity passed in time",
}


class BackupError(Exception):
    """The backup file could not be written or did not verify."""


# ---------------------------------------------------------------------------------------------------------------
# Plan
# ---------------------------------------------------------------------------------------------------------------


@dataclass(frozen=True)
class PlanItem:
    attempt_id: uuid.UUID
    exam_id: uuid.UUID
    exam_title: str
    exam_max_attempts: int | None
    owner_email: str | None
    user_id: uuid.UUID
    learner_email: str
    learner_name: str
    started_at: datetime | None
    submitted_at: datetime | None
    score: float | None
    event_ids: frozenset[uuid.UUID]
    other_events: int
    attempts_before: int
    attempts_after: int


@dataclass
class RepairPlan:
    since: datetime
    items: list[PlanItem] = field(default_factory=list)
    skipped: Counter = field(default_factory=Counter)

    @property
    def learners(self) -> int:
        return len({item.user_id for item in self.items})

    @property
    def exams(self) -> int:
        return len({item.exam_id for item in self.items})

    def attempt_ids(self) -> list[uuid.UUID]:
        return [item.attempt_id for item in self.items]


def parse_since(value: str) -> datetime:
    try:
        return datetime.strptime(value, "%Y-%m-%d").replace(tzinfo=timezone.utc)
    except ValueError:
        raise UsageError(f"--since must be a date like 2026-08-17, got {value!r}") from None


def _as_utc(value: datetime | None) -> datetime | None:
    """Naive datetimes (legacy rows) are UTC."""
    if value is None:
        return None
    if value.tzinfo is None:
        return value.replace(tzinfo=timezone.utc)
    return value.astimezone(timezone.utc)


def _event_ids(db: Session, attempt_id: uuid.UUID) -> frozenset[uuid.UUID]:
    return frozenset(db.scalars(select(ProctoringEvent.id).where(ProctoringEvent.attempt_id == attempt_id)))


def classify(db: Session, attempt: Attempt, since: datetime) -> str | None:
    """None when the attempt is a repair candidate, otherwise why it is left alone.

    Used for the plan and again on the locked row, so both decide the same way. Everything about identity goes
    through the helpers the runtime uses.
    """
    if attempt.status == AttemptStatus.GRADED:
        return "graded"
    if attempt.status != AttemptStatus.SUBMITTED:
        return "not_submitted"
    started = _as_utc(attempt.started_at)
    if started is None or started < since:
        return "before_since"
    if not db.scalar(select(exists().where(
        ProctoringEvent.attempt_id == attempt.id, ProctoringEvent.event_type == lifecycle.TIMEOUT_EVENT_TYPE
    ))):
        return "no_timeout_note"
    if lifecycle.attempt_has_answers(db, attempt.id):
        return "has_answers"
    if db.scalar(select(exists().where(
        ProctoringEvent.attempt_id == attempt.id, ProctoringEvent.event_type.in_(CERTIFICATE_REVIEW_EVENT_TYPES)
    ))):
        return "certificate_review"
    exam = attempt.exam
    if exam is None:
        return "no_exam"
    if not lifecycle.exam_requires_identity(exam):
        return "identity_not_required"
    if lifecycle.identity_passed_in_time(attempt, lifecycle.attempt_deadline(attempt)):
        return "identity_passed_in_time"
    return None


def build_plan(db: Session, since: datetime) -> RepairPlan:
    candidates = db.scalars(
        select(Attempt)
        .where(
            Attempt.status.in_([AttemptStatus.SUBMITTED, AttemptStatus.GRADED]),
            Attempt.started_at >= since,
            exists().where(
                ProctoringEvent.attempt_id == Attempt.id, ProctoringEvent.event_type == lifecycle.TIMEOUT_EVENT_TYPE
            ),
        )
        .options(selectinload(Attempt.exam), selectinload(Attempt.user))
        .order_by(Attempt.started_at, Attempt.id)
    ).all()
    plan = RepairPlan(since=since)
    selected = []
    for attempt in candidates:
        reason = classify(db, attempt, since)
        if reason is None:
            selected.append(attempt)
        else:
            plan.skipped[reason] += 1
    if not selected:
        return plan

    owner_ids = {attempt.exam.created_by_id for attempt in selected if attempt.exam.created_by_id is not None}
    owners = dict(db.execute(select(User.id, User.email).where(User.id.in_(owner_ids))).all()) if owner_ids else {}
    totals = {
        (user_id, exam_id): count
        for user_id, exam_id, count in db.execute(
            select(Attempt.user_id, Attempt.exam_id, func.count())
            .where(
                Attempt.user_id.in_({a.user_id for a in selected}),
                Attempt.exam_id.in_({a.exam_id for a in selected}),
            )
            .group_by(Attempt.user_id, Attempt.exam_id)
        )
    }
    removed_per_pair = Counter((a.user_id, a.exam_id) for a in selected)
    for attempt in selected:
        events = db.execute(
            select(ProctoringEvent.id, ProctoringEvent.event_type).where(ProctoringEvent.attempt_id == attempt.id)
        ).all()
        pair = (attempt.user_id, attempt.exam_id)
        plan.items.append(PlanItem(
            attempt_id=attempt.id,
            exam_id=attempt.exam_id,
            exam_title=attempt.exam.title,
            exam_max_attempts=attempt.exam.max_attempts,
            owner_email=owners.get(attempt.exam.created_by_id),
            user_id=attempt.user_id,
            learner_email=attempt.user.email,
            learner_name=attempt.user.name,
            started_at=attempt.started_at,
            submitted_at=attempt.submitted_at,
            score=attempt.score,
            event_ids=frozenset(event_id for event_id, _type in events),
            other_events=sum(1 for _id, event_type in events if event_type != lifecycle.TIMEOUT_EVENT_TYPE),
            attempts_before=totals.get(pair, 0),
            attempts_after=totals.get(pair, 0) - removed_per_pair[pair],
        ))
    return plan


# ---------------------------------------------------------------------------------------------------------------
# Output
# ---------------------------------------------------------------------------------------------------------------


def _text(value: str | None) -> str:
    return " ".join(str(value or "").split())


def _stamp(value: datetime | None) -> str:
    moment = _as_utc(value)
    return f"{moment:%Y-%m-%d %H:%M} UTC" if moment is not None else "-"


def render_plan(plan: RepairPlan) -> list[str]:
    lines = [
        f"Identity-orphan attempts to remove (started on or after {plan.since:%Y-%m-%d}): "
        f"{len(plan.items)} attempt(s), {plan.learners} learner(s), {plan.exams} test(s)"
    ]
    by_exam: dict[uuid.UUID, list[PlanItem]] = {}
    for item in plan.items:
        by_exam.setdefault(item.exam_id, []).append(item)
    for exam_id, items in by_exam.items():
        first = items[0]
        lines.append("")
        lines.append(
            f"Test '{_text(first.exam_title)}' | {exam_id} | owner {first.owner_email or '-'} | "
            f"max_attempts {first.exam_max_attempts}"
        )
        for item in items:
            lines.append(
                f"  {item.attempt_id} | {item.learner_email} ({_text(item.learner_name)}) | "
                f"started {_stamp(item.started_at)} | submitted {_stamp(item.submitted_at)} | score {item.score} | "
                f"other events {item.other_events} | learner's attempts on this test {item.attempts_before} -> {item.attempts_after}"
            )
    if plan.skipped:
        lines.append("")
        lines.append("Left alone (they also carry the timeout note):")
        for key, count in sorted(plan.skipped.items()):
            lines.append(f"  {count} {SKIP_LABELS.get(key, key)}")
    return lines


def render_effect_note() -> list[str]:
    return [
        "Effect: each learner above can start the test again; the removal is permanent and writes one audit row per "
        "attempt (action ATTEMPT_REMOVED_UNVERIFIED_TIMEOUT, user_id empty, source repair_script).",
        "Identity is judged against each test's CURRENT configuration. Remote copies of identity images are not deleted.",
    ]


# ---------------------------------------------------------------------------------------------------------------
# Backup
# ---------------------------------------------------------------------------------------------------------------


def _jsonable(value: Any) -> Any:
    if isinstance(value, datetime):
        return _as_utc(value).isoformat()
    if isinstance(value, uuid.UUID):
        return str(value)
    if hasattr(value, "value") and not isinstance(value, (str, int, float, bool)):   # enums
        return value.value
    return value


def _row(instance: Any, omit: frozenset[str] = frozenset()) -> dict[str, Any]:
    return {
        attr.key: _jsonable(getattr(instance, attr.key))
        for attr in sa_inspect(type(instance)).column_attrs
        if attr.key not in omit
    }


def build_backup(db: Session, plan: RepairPlan) -> dict[str, Any]:
    ids = plan.attempt_ids()
    attempts = {a.id: a for a in db.scalars(
        select(Attempt).where(Attempt.id.in_(ids)).options(selectinload(Attempt.user), selectinload(Attempt.exam))
    )}
    events: dict[uuid.UUID, list[ProctoringEvent]] = {}
    for event in db.scalars(
        select(ProctoringEvent).where(ProctoringEvent.attempt_id.in_(ids)).order_by(ProctoringEvent.occurred_at, ProctoringEvent.id)
    ):
        events.setdefault(event.attempt_id, []).append(event)
    answers: dict[uuid.UUID, list[AttemptAnswer]] = {}
    for answer in db.scalars(select(AttemptAnswer).where(AttemptAnswer.attempt_id.in_(ids)).order_by(AttemptAnswer.id)):
        answers.setdefault(answer.attempt_id, []).append(answer)
    entries = []
    for attempt_id in ids:
        attempt = attempts.get(attempt_id)
        if attempt is None:
            raise BackupError(f"attempt {attempt_id} disappeared while the backup was built")
        entries.append({
            "attempt": _row(attempt, BACKUP_OMITTED_ATTEMPT_COLUMNS),
            "exam": {"id": str(attempt.exam_id), "title": attempt.exam.title, "owner_id": _jsonable(attempt.exam.created_by_id)},
            "learner": {"id": str(attempt.user_id), "email": attempt.user.email, "name": attempt.user.name,
                        "user_id": attempt.user.user_id},
            "events": [_row(event) for event in events.get(attempt_id, [])],
            "answers": [_row(answer) for answer in answers.get(attempt_id, [])],
        })
    return {
        "format": BACKUP_FORMAT,
        "created_at": datetime.now(timezone.utc).isoformat(),
        "since": f"{plan.since:%Y-%m-%d}",
        "note": "Image bytes are never included; selfie_path / id_doc_path are paths only. "
                f"Omitted attempt columns: {', '.join(sorted(BACKUP_OMITTED_ATTEMPT_COLUMNS))}.",
        "attempts": entries,
    }


def write_backup(db: Session, plan: RepairPlan, path: str | os.PathLike[str]) -> None:
    """Write and verify the backup. Never overwrites a file. Raises BackupError / OSError; a partial file is removed."""
    target = Path(path)
    payload = json.dumps(build_backup(db, plan), indent=2, ensure_ascii=False)
    target.parent.mkdir(parents=True, exist_ok=True)
    created = False
    try:
        fd = os.open(target, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        created = True
        with os.fdopen(fd, "w", encoding="utf-8") as handle:
            handle.write(payload)
            handle.flush()
            os.fsync(handle.fileno())
        written = json.loads(target.read_text(encoding="utf-8"))
        if [entry["attempt"]["id"] for entry in written["attempts"]] != [str(i) for i in plan.attempt_ids()]:
            raise BackupError("the backup file does not list every planned attempt")
    except (OSError, ValueError, KeyError, BackupError):
        if created:
            try:
                target.unlink()
            except OSError:
                pass
        raise


# ---------------------------------------------------------------------------------------------------------------
# Apply
# ---------------------------------------------------------------------------------------------------------------


def remove_one(db: Session, item: PlanItem, since: datetime, now: datetime) -> str:
    """Lock one planned attempt, re-check it, remove it. Returns "removed", "gone" or the reason it was skipped."""
    set_local_timeouts(db)   # SET LOCAL ends with every commit, so every attempt sets it again
    locked = db.scalar(
        select(Attempt)
        .where(Attempt.id == item.attempt_id)
        .with_for_update(of=Attempt)                    # never lock exam or user rows
        .execution_options(populate_existing=True)      # overwrite a stale identity-map copy
    )
    if locked is None:
        db.rollback()
        return "gone"
    reason = classify(db, locked, since)
    if reason is None and _event_ids(db, locked.id) != item.event_ids:
        reason = "events_changed"                       # the backup would no longer be complete
    if reason is not None:
        db.rollback()
        return reason
    lifecycle.remove_unverified_attempt(
        db, locked, now=now, deadline=lifecycle.attempt_deadline(locked), source=SOURCE
    )                                                   # audit row + delete + commit
    return "removed"


# ---------------------------------------------------------------------------------------------------------------
# CLI
# ---------------------------------------------------------------------------------------------------------------


def _build_parser() -> argparse.ArgumentParser:
    parser = ScriptArgParser(
        prog="remove_identity_orphan_attempts.py",
        description=(
            "Remove the attempts that were scored 0 % at timeout although the required identity check was never "
            "passed and nothing was answered, so those learners can start the test again. Dry run by default."
        ),
    )
    parser.add_argument("--since", required=True, metavar="YYYY-MM-DD",
                        help="only attempts started on or after this day (UTC); production: 2026-08-17")
    parser.add_argument("--apply", action="store_true", help="remove the attempts (default: dry run, nothing is written)")
    parser.add_argument("--backup-json", metavar="PATH",
                        help="required with --apply: write every attempt to be removed, with its events and answers, "
                             "to this new file before anything is deleted (an existing file is never overwritten)")
    return parser


def _print_lines(lines: Sequence[str]) -> None:
    for line in lines:
        print(line)


def main(argv: Sequence[str] | None = None, *, session_factory: Callable[[], Session] | None = None) -> int:
    try:
        args = _build_parser().parse_args(argv)
        since = parse_since(args.since)
        if args.apply and not args.backup_json:
            raise UsageError("--backup-json PATH is required with --apply; nothing is deleted without a backup")
        if args.backup_json and args.apply and Path(args.backup_json).exists():
            raise UsageError(f"--backup-json {args.backup_json} already exists; it is never overwritten, pick a new path")
    except UsageError as exc:
        print(f"error: {exc}", file=sys.stderr)
        return EXIT_USAGE

    fallback_url = None
    if session_factory is None:
        session_factory, fallback_url = default_script_session_factory()
    print(f"Target database: {script_target_of(session_factory, fallback_url)}")
    print(f"Mode: {'APPLY (one locked, re-checked transaction per attempt)' if args.apply else 'DRY RUN (read-only transaction, nothing is written)'}")
    print()

    if args.apply:
        return _run_apply(session_factory, since, args.backup_json)
    return _run_dry(session_factory, since, args.backup_json)


def _run_dry(session_factory, since: datetime, backup_path: str | None) -> int:
    with session_factory() as db:
        try:
            begin_read_only(db)  # must be the first statement of the transaction
            set_local_timeouts(db)
            plan = build_plan(db, since)
        except (DBAPIError, RuntimeError) as exc:
            print(f"ABORTED: the dry run stopped, nothing was changed: {db_error_summary(exc)}", file=sys.stderr)
            return EXIT_ABORTED
        finally:
            db.rollback()
    if plan.items:
        _print_lines(render_plan(plan))
        print()
        _print_lines(render_effect_note())
        print()
        if backup_path:
            print(f"--backup-json is only used with --apply; {backup_path} was not written.")
        print("DRY RUN: nothing was changed. Re-run with --apply --backup-json PATH to remove the attempts above.")
    else:
        if plan.skipped:
            _print_lines(render_plan(plan))
            print()
        print("DRY RUN: nothing to do, no identity-orphan attempt matches.")
    return EXIT_OK


def _abort(db: Session, message: str) -> int:
    db.rollback()
    print(f"ABORTED: {message}", file=sys.stderr)
    return EXIT_ABORTED


def _run_apply(session_factory, since: datetime, backup_path: str) -> int:
    removed: list[PlanItem] = []
    skipped: list[tuple[PlanItem, str]] = []
    gone: list[PlanItem] = []
    plan: RepairPlan | None = None
    with session_factory() as db:
        try:
            set_local_timeouts(db)
            plan = build_plan(db, since)
            if plan.items:
                _print_lines(render_plan(plan))
                print()
            if not plan.items:
                db.rollback()
                print("APPLY: nothing to do, no identity-orphan attempt matches. Nothing was written.")
                return EXIT_OK
            try:
                write_backup(db, plan, backup_path)
            except (OSError, BackupError) as exc:
                return _abort(db, f"the backup file could not be written ({type(exc).__name__}: {exc}); nothing was deleted")
            print(f"Backup written and verified: {backup_path}")
            db.rollback()   # end the planning transaction; locks are taken per attempt below

            now = datetime.now(timezone.utc)
            for item in plan.items:
                try:
                    outcome = remove_one(db, item, since, now)
                except (DBAPIError, RuntimeError) as exc:
                    db.rollback()
                    _report_apply(removed, skipped, gone, len(plan.items), stream=sys.stderr)
                    return _abort(db, f"{db_error_summary(exc)} while removing attempt {item.attempt_id}; "
                                      "that attempt is untouched. Run it again to finish.")
                if outcome == "removed":
                    removed.append(item)
                elif outcome == "gone":
                    gone.append(item)
                else:
                    skipped.append((item, outcome))

            db.rollback()
            begin_read_only(db)
            left = db.scalar(select(func.count()).select_from(Attempt).where(Attempt.id.in_([i.attempt_id for i in removed])))
            db.rollback()
            if left:
                _report_apply(removed, skipped, gone, len(plan.items), stream=sys.stderr)
                return _abort(db, f"verification failed, {left} removed attempt(s) still exist")
        except (DBAPIError, RuntimeError) as exc:   # while planning, writing the backup or verifying
            db.rollback()
            _report_apply(removed, skipped, gone, len(plan.items) if plan else 0, stream=sys.stderr)
            done = "nothing was removed" if not removed else "the attempts listed above were removed completely"
            return _abort(db, f"{db_error_summary(exc)}; {done}, nothing else was changed. Run it again to finish.")
        except BaseException:   # Ctrl-C: roll back, then let KeyboardInterrupt end the run
            db.rollback()
            raise

    _report_apply(removed, skipped, gone, len(plan.items), stream=sys.stdout)
    if skipped:
        print("ABORTED: some attempts changed after the plan and were left untouched (see above); run it again to re-plan.",
              file=sys.stderr)
        return EXIT_ABORTED
    print()
    _print_lines(render_effect_note())
    return EXIT_OK


def _report_apply(removed, skipped, gone, planned: int, *, stream) -> None:
    print(f"APPLY: removed {len(removed)} of {planned} planned attempt(s); each removal was committed on its own.", file=stream)
    for item in removed:
        print(f"  removed {item.attempt_id} | {item.learner_email} | {_text(item.exam_title)}", file=stream)
    for item in gone:
        print(f"  already gone {item.attempt_id} | {item.learner_email}", file=stream)
    for item, reason in skipped:
        print(f"SKIPPED {item.attempt_id} | {item.learner_email} | {_text(item.exam_title)} | no longer matches ({reason})", file=sys.stderr)
