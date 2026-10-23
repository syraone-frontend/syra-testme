"""The default demo/staging login accounts: what scripts/ensure_login_users.py creates, and when.

Production-like stacks (core/environment.py) never create an account with a default password, never re-activate
a disabled account and never reset a password. A missing account is created there only when its password
variable holds an explicit value that is not one of the public defaults and is at least
PRODUCTION_MIN_PASSWORD_LENGTH characters long. Local and dev stacks keep the old convenience behaviour:
missing accounts get the defaults, existing ones are re-activated and (optionally) reset.

Passwords are never returned in results and never logged when the stack is production-like.
"""
from __future__ import annotations

import logging
import os
from dataclasses import dataclass
from typing import Callable, Mapping, Sequence

from sqlalchemy.orm import Session

from ..core.environment import is_production_like
from ..core.security import hash_password
from ..models import RoleEnum, User

logger = logging.getLogger(__name__)

KNOWN_DEFAULT_PASSWORDS = frozenset({"Admin1234!", "Instructor1234!", "Student1234!", "syra1234", "Password123!"})
PRODUCTION_MIN_PASSWORD_LENGTH = 12  # the app's own minimum is 8 (auth/schemas.py)

ACTION_CREATED = "created"
ACTION_KEPT = "kept"
ACTION_REACTIVATED = "reactivated"
ACTION_PASSWORD_RESET = "password_reset"
ACTION_SKIPPED = "skipped_no_explicit_password"

_TRUE_VALUES = frozenset({"1", "true", "yes", "on"})


@dataclass(frozen=True)
class LoginUserSpec:
    email: str
    name: str
    preferred_user_id: str
    role: RoleEnum
    password_env: str
    default_password: str


LOGIN_USER_SPECS = (
    LoginUserSpec("admin@example.com", "Admin User", "ADM001", RoleEnum.ADMIN, "SYRA_ADMIN_PASSWORD", "Admin1234!"),
    LoginUserSpec(
        "instructor@example.com", "Lead Instructor", "INS001", RoleEnum.INSTRUCTOR,
        "SYRA_INSTRUCTOR_PASSWORD", "Instructor1234!",
    ),
    LoginUserSpec("student1@example.com", "Omar Hassan", "STU001", RoleEnum.LEARNER, "SYRA_STUDENT_PASSWORD", "Student1234!"),
    LoginUserSpec("student2@example.com", "Fatima Ali", "STU002", RoleEnum.LEARNER, "SYRA_STUDENT_PASSWORD", "Student1234!"),
    LoginUserSpec(
        "syrafrancphone_admin@syrafrancphone.com", "syrafrancphone", "SYRA_ADMIN", RoleEnum.ADMIN,
        "SYRA_FRANCPHONE_PASSWORD", "syra1234",
    ),
    LoginUserSpec(
        "syrafrancphone_instructor@syrafrancphone.com", "syrafrancphone", "SYRA_INSTRUCTOR", RoleEnum.INSTRUCTOR,
        "SYRA_FRANCPHONE_PASSWORD", "syra1234",
    ),
    LoginUserSpec(
        "syrafrancphone_learner@syrafrancphone.com", "syrafrancphone", "SYRA_LEARNER", RoleEnum.LEARNER,
        "SYRA_FRANCPHONE_PASSWORD", "syra1234",
    ),
)


@dataclass
class EnsureResult:
    email: str
    action: str  # created | kept | reactivated | password_reset | skipped_no_explicit_password
    is_active: bool | None  # None when the account does not exist
    password_source: str | None  # name of the environment variable a password was taken from, never its value
    role: str = ""


def resolve_password(spec: LoginUserSpec, environ: Mapping[str, str], *, production: bool) -> str | None:
    """The password to give this account, or None when production refuses to pick one."""
    raw = environ.get(spec.password_env) or ""
    if production:
        if not raw.strip() or raw in KNOWN_DEFAULT_PASSWORDS or len(raw) < PRODUCTION_MIN_PASSWORD_LENGTH:
            return None
        return raw
    return raw or spec.default_password


def unique_user_id(db: Session, preferred: str) -> str:
    if not db.query(User).filter(User.user_id == preferred).first():
        return preferred
    suffix = 1
    while True:
        candidate = f"{preferred}_{suffix}"
        if not db.query(User).filter(User.user_id == candidate).first():
            return candidate
        suffix += 1


def ensure_login_users(
    db: Session,
    *,
    production: bool,
    environ: Mapping[str, str],
    reset_passwords: bool,
) -> list[EnsureResult]:
    """Create or refresh the default accounts. Flushes but does not commit."""
    results: list[EnsureResult] = []
    for spec in LOGIN_USER_SPECS:
        role = spec.role.value
        user = db.query(User).filter(User.email == spec.email).first()
        password = resolve_password(spec, environ, production=production)

        if user is None:
            if password is None:
                results.append(EnsureResult(spec.email, ACTION_SKIPPED, None, None, role))
                continue
            db.add(
                User(
                    email=spec.email,
                    name=spec.name,
                    user_id=unique_user_id(db, spec.preferred_user_id),
                    role=spec.role,
                    hashed_password=hash_password(password),
                    is_active=True,
                )
            )
            db.flush()  # later specs look up user ids, and sessions here do not autoflush
            results.append(EnsureResult(spec.email, ACTION_CREATED, True, spec.password_env, role))
            continue

        if production:
            results.append(EnsureResult(spec.email, ACTION_KEPT, bool(user.is_active), None, role))
            continue

        # local/dev: unchanged behaviour
        source = None
        if reset_passwords and password is not None:
            user.hashed_password = hash_password(password)
            source = spec.password_env
        was_inactive = not user.is_active
        user.is_active = True
        if was_inactive:
            action = ACTION_REACTIVATED
        elif source is not None:
            action = ACTION_PASSWORD_RESET
        else:
            action = ACTION_KEPT
        results.append(EnsureResult(spec.email, action, True, source, role))
    return results


def env_flag(name: str, default: bool = False, environ: Mapping[str, str] | None = None) -> bool:
    raw = (os.environ if environ is None else environ).get(name)
    if raw is None:
        return default
    return raw.strip().lower() in _TRUE_VALUES


def _default_session_factory():
    from ..core.config import get_settings
    from .db import create_script_session_factory

    return create_script_session_factory(get_settings().DATABASE_URL)


def main(
    argv: Sequence[str] | None = None,
    *,
    session_factory: Callable[[], Session] | None = None,
    environ: Mapping[str, str] | None = None,
) -> int:
    from ..core.config import get_settings

    environ = os.environ if environ is None else environ
    production = is_production_like(get_settings())
    reset_requested = env_flag("SYRA_RESET_LOGIN_PASSWORDS", default=not production, environ=environ)
    reset_passwords = reset_requested
    if production:
        if reset_requested:
            logger.warning(
                "ignoring SYRA_RESET_LOGIN_PASSWORDS: this stack is production-like, existing passwords are never reset"
            )
        reset_passwords = False

    if session_factory is None:
        session_factory = _default_session_factory()

    with session_factory() as db:
        try:
            results = ensure_login_users(db, production=production, environ=environ, reset_passwords=reset_passwords)
            db.commit()
        except Exception:
            db.rollback()
            raise

    specs = {spec.email: spec for spec in LOGIN_USER_SPECS}
    for result in results:
        logger.info(
            "login user email=%s role=%s action=%s active=%s source=%s",
            result.email,
            result.role,
            result.action,
            result.is_active,
            result.password_source or "-",
        )
        if not production and result.password_source is not None:
            password = resolve_password(specs[result.email], environ, production=False)
            logger.info("Login credentials: %s / %s", result.email, password)
    if production:
        skipped = sum(1 for result in results if result.action == ACTION_SKIPPED)
        logger.info(
            "production mode: accounts are created only with an explicit password of at least %d characters "
            "(%d skipped); existing accounts are never re-activated or reset",
            PRODUCTION_MIN_PASSWORD_LENGTH,
            skipped,
        )
    return 0
