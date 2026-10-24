"""Read-only audit of the accounts that scripts created with public default passwords.

Covers the default login users (ops/login_users.py), the accounts of the E2E reset-seed endpoint, the learners of
seed_mass_data.py (grouped by run tag), other @example.com accounts and the placeholder owners the test
repository creates. It never checks passwords and never selects the password hash: the report cannot say whether
an account still has its default password, only who exists, who logged in and what they own.

The whole run is one READ ONLY transaction, so Postgres rejects any write.
"""
from __future__ import annotations

import argparse
import json
import re
import sys
from datetime import datetime, timedelta, timezone
from typing import Any, Callable, Sequence

from sqlalchemy import distinct, func, select
from sqlalchemy.orm import Session

from ..models import Attempt, AuditLog, Course, Exam, Survey, User
from .db import begin_read_only, describe_target
from .login_users import LOGIN_USER_SPECS

LOGIN_ACTION = "USER_LOGIN"
RECENT_DAYS = 30
OTHER_EXAMPLE_LIMIT = 20
RESET_SEED_EMAILS = ("learner1@example.com", "learner2@example.com")
SEED_LEARNER_REGEX = r"^learner[0-9]{14}_[0-9]{3}@example[.]com$"
_SEED_LEARNER_PATTERN = re.compile(r"^learner(\d{14})_\d{3}@example\.com$")
SYSTEM_EMAIL_LIKE = "system-%@local.invalid"

NOTE_UNCHECKED = "whether the password still matches the public default is NOT checked"
NOTES = {
    "known": f"created by scripts/ensure_login_users.py or scripts/seed_mass_data.py with a public default password; {NOTE_UNCHECKED}",
    "reset_seed": f"created by the E2E reset-seed endpoint with a public default password; {NOTE_UNCHECKED}",
    "system": "created by the tests repository as an owner placeholder; not loginable (the stored value is a fixed marker, not a hash)",
}


def _iso(value: datetime | None) -> str | None:
    """ISO-8601 in UTC, whatever time zone the database session reports."""
    if value is None:
        return None
    if value.tzinfo is None:
        value = value.replace(tzinfo=timezone.utc)
    return value.astimezone(timezone.utc).isoformat()


# Explicit columns: the password hash is never selected, so it is never loaded into memory.
_ACCOUNT_COLUMNS = (
    User.id,
    User.email,
    User.role,
    User.is_active,
    User.created_at,
    User.updated_at,
    User.created_by_id,
)


def _count(db: Session, model, column, user_id) -> int:
    return db.scalar(select(func.count()).select_from(model).where(column == user_id)) or 0


def _account_row(db: Session, user: Any, group: str, *, now: datetime) -> dict[str, Any]:
    since = now - timedelta(days=RECENT_DAYS)
    login = (AuditLog.user_id == user.id) & (AuditLog.action == LOGIN_ACTION)
    last_login = db.scalar(select(func.max(AuditLog.created_at)).where(login))
    recent = db.execute(
        select(func.count(AuditLog.id), func.count(distinct(AuditLog.ip_address))).where(login, AuditLog.created_at >= since)
    ).one()
    creator = db.scalar(select(User.email).where(User.id == user.created_by_id)) if user.created_by_id else None
    return {
        "email": user.email,
        "group": group,
        "role": user.role.value,
        "is_active": bool(user.is_active),
        "created_at": _iso(user.created_at),
        "updated_at": _iso(user.updated_at),
        "created_by_email": creator,
        "last_login_at": _iso(last_login),
        "logins_last_30d": int(recent[0]),
        "distinct_ips_last_30d": int(recent[1]),
        "owned": {
            "courses": _count(db, Course, Course.created_by_id, user.id),
            "exams": _count(db, Exam, Exam.created_by_id, user.id),
            "surveys": _count(db, Survey, Survey.created_by_id, user.id),
            "attempts": _count(db, Attempt, Attempt.user_id, user.id),
        },
        "note": NOTES[group],
    }


def _users_by_email(db: Session, emails: Sequence[str]) -> dict[str, Any]:
    rows = db.execute(select(*_ACCOUNT_COLUMNS).where(User.email.in_(list(emails))))
    return {row.email: row for row in rows}


def _seed_learner_groups(db: Session) -> list[dict[str, Any]]:
    last_login = (
        select(func.max(AuditLog.created_at))
        .where(AuditLog.user_id == User.id, AuditLog.action == LOGIN_ACTION)
        .correlate(User)
        .scalar_subquery()
    )
    rows = db.execute(select(User.email, User.is_active, last_login).where(User.email.op("~", is_comparison=True)(SEED_LEARNER_REGEX))).all()
    groups: dict[str, dict[str, Any]] = {}
    for email, is_active, logged_in_at in rows:
        match = _SEED_LEARNER_PATTERN.match(email)
        if match is None:
            continue
        group = groups.setdefault(match.group(1), {"tag": match.group(1), "count": 0, "active_count": 0, "last_login_at": None})
        group["count"] += 1
        group["active_count"] += 1 if is_active else 0
        if logged_in_at is not None and (group["last_login_at"] is None or logged_in_at > group["last_login_at"]):
            group["last_login_at"] = logged_in_at
    result = []
    for tag in sorted(groups):
        group = groups[tag]
        group["last_login_at"] = _iso(group["last_login_at"])
        result.append(group)
    return result


def build_report(db: Session, *, now: datetime | None = None) -> dict[str, Any]:
    now = now or datetime.now(timezone.utc)
    known_emails = [spec.email for spec in LOGIN_USER_SPECS]
    accounts: list[dict[str, Any]] = []
    present = _users_by_email(db, known_emails)
    for email in known_emails:
        if email in present:
            accounts.append(_account_row(db, present[email], "known", now=now))
    reset_seed = _users_by_email(db, RESET_SEED_EMAILS)
    for email in RESET_SEED_EMAILS:
        if email in reset_seed:
            accounts.append(_account_row(db, reset_seed[email], "reset_seed", now=now))

    covered = set(known_emails) | set(RESET_SEED_EMAILS)
    other_query = (
        select(User.email)
        .where(User.email.ilike("%@example.com"), ~User.email.op("~", is_comparison=True)(SEED_LEARNER_REGEX), User.email.notin_(covered))
        .order_by(User.email)
    )
    other_emails = list(db.scalars(other_query))
    system_rows = [
        _account_row(db, user, "system", now=now)
        for user in db.execute(select(*_ACCOUNT_COLUMNS).where(User.email.like(SYSTEM_EMAIL_LIKE)).order_by(User.email))
    ]
    return {
        "generated_at": now.isoformat(),
        "note": f"Passwords are never read or checked; {NOTE_UNCHECKED}.",
        "accounts": accounts,
        "missing_known_accounts": [email for email in known_emails if email not in present],
        "seed_learner_groups": _seed_learner_groups(db),
        "other_example_accounts": {
            "count": len(other_emails),
            "first_20": other_emails[:OTHER_EXAMPLE_LIMIT],
        },
        "system_accounts": {
            "count": len(system_rows),
            "emails": [row["email"] for row in system_rows],
            "details": system_rows,
        },
    }


def render_text(report: dict[str, Any]) -> list[str]:
    lines = [f"Demo account report, generated {report['generated_at']}", f"NOTE: {report['note']}", ""]
    lines.append(f"Known default accounts ({len(report['accounts'])} present)")
    for row in report["accounts"]:
        owned = row["owned"]
        lines.append(
            f"  {row['email']} | {row['role']} | {'active' if row['is_active'] else 'DISABLED'} | group {row['group']}"
        )
        lines.append(
            f"    created {row['created_at']} (by {row['created_by_email'] or '-'}), updated {row['updated_at']}"
        )
        lines.append(
            f"    last login {row['last_login_at'] or 'never'}; last {RECENT_DAYS} days: {row['logins_last_30d']} logins "
            f"from {row['distinct_ips_last_30d']} distinct IPs"
        )
        lines.append(
            f"    owns {owned['courses']} courses, {owned['exams']} exams, {owned['surveys']} surveys; "
            f"{owned['attempts']} attempts"
        )
        lines.append(f"    {row['note']}")
    if report["missing_known_accounts"]:
        lines.append("  not present: " + ", ".join(report["missing_known_accounts"]))
    lines.append("")
    lines.append(f"Seed learners (seed_mass_data.py), by run tag ({len(report['seed_learner_groups'])} runs)")
    for group in report["seed_learner_groups"]:
        lines.append(
            f"  {group['tag']} | {group['count']} accounts | {group['active_count']} active | "
            f"last login {group['last_login_at'] or 'never'}"
        )
    other = report["other_example_accounts"]
    lines.append("")
    lines.append(f"Other @example.com accounts: {other['count']}")
    for email in other["first_20"]:
        lines.append(f"  {email}")
    if other["count"] > len(other["first_20"]):
        lines.append(f"  ... and {other['count'] - len(other['first_20'])} more")
    system = report["system_accounts"]
    lines.append("")
    lines.append(f"System placeholder owners (system-*@local.invalid): {system['count']}")
    for row in system["details"]:
        lines.append(f"  {row['email']} | {row['role']} | {'active' if row['is_active'] else 'DISABLED'} | {row['note']}")
    return lines


def _build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="report_demo_accounts.py",
        description=(
            "Read-only report of the accounts created with public default passwords. "
            "It never reads or checks passwords."
        ),
    )
    parser.add_argument("--json", action="store_true", help="print the report as JSON")
    return parser


def _default_session_factory():
    from ..core.config import get_settings
    from .db import create_script_session_factory

    url = get_settings().database_migration_url
    return create_script_session_factory(url), url


def main(argv: Sequence[str] | None = None, *, session_factory: Callable[[], Session] | None = None) -> int:
    args = _build_parser().parse_args(argv)
    target = "injected session factory"
    if session_factory is None:
        session_factory, url = _default_session_factory()
        target = describe_target(url)
    print(f"Target database: {target} (read-only transaction)", file=sys.stderr)

    with session_factory() as db:
        try:
            begin_read_only(db)  # must be the first statement of the transaction
            report = build_report(db)
        finally:
            db.rollback()

    if args.json:
        print(json.dumps(report, indent=2))
    else:
        for line in render_text(report):
            print(line)
    return 0
