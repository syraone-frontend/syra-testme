import logging

import pytest
from sqlalchemy import select

from src.app.core.config import get_settings
from src.app.core.security import verify_password
from src.app.models import RoleEnum, User
from src.app.ops import login_users
from src.app.ops.login_users import (
    KNOWN_DEFAULT_PASSWORDS,
    LOGIN_USER_SPECS,
    ensure_login_users,
    resolve_password,
)

STRONG_ADMIN_PASSWORD = "Prod-Admin-Pw-2026!"
STRONG_INSTRUCTOR_PASSWORD = "Prod-Instructor-Pw-2026!"
CUSTOM_HASH_PASSWORD = "Customised-By-Owner-1"
ALL_EMAILS = [spec.email for spec in LOGIN_USER_SPECS]


def _users(db):
    db.expire_all()
    return {user.email: user for user in db.scalars(select(User))}


def _by_email(results):
    return {result.email: result for result in results}


def test_there_are_seven_default_accounts_and_the_known_passwords_are_listed():
    assert len(LOGIN_USER_SPECS) == 7
    assert {"Admin1234!", "Instructor1234!", "Student1234!", "syra1234", "Password123!"} <= KNOWN_DEFAULT_PASSWORDS


def test_production_skips_missing_accounts_without_explicit_password(db):
    environ = {
        "SYRA_ADMIN_PASSWORD": "Admin1234!",
        "SYRA_INSTRUCTOR_PASSWORD": "Instructor1234!",
        "SYRA_STUDENT_PASSWORD": "Student1234!",
    }

    results = ensure_login_users(db, production=True, environ=environ, reset_passwords=False)
    db.commit()

    assert [result.action for result in results] == ["skipped_no_explicit_password"] * 7
    assert [result.email for result in results] == ALL_EMAILS
    assert _users(db) == {}


def test_production_creates_missing_account_with_explicit_strong_password(db):
    environ = {"SYRA_ADMIN_PASSWORD": STRONG_ADMIN_PASSWORD, "SYRA_STUDENT_PASSWORD": "Student1234!"}

    results = _by_email(ensure_login_users(db, production=True, environ=environ, reset_passwords=False))
    db.commit()

    users = _users(db)
    assert list(users) == ["admin@example.com"]
    admin = users["admin@example.com"]
    assert admin.role == RoleEnum.ADMIN and admin.is_active is True
    assert verify_password(STRONG_ADMIN_PASSWORD, admin.hashed_password)
    assert results["admin@example.com"].action == "created"
    assert results["admin@example.com"].is_active is True
    assert results["admin@example.com"].password_source == "SYRA_ADMIN_PASSWORD"
    assert STRONG_ADMIN_PASSWORD not in repr(results)
    others = [result for email, result in results.items() if email != "admin@example.com"]
    assert len(others) == 6
    assert {result.action for result in others} == {"skipped_no_explicit_password"}


@pytest.mark.parametrize("short", ["Short1!", "elevenchars", "   ", "Admin1234!"])
def test_production_rejects_short_explicit_password(db, short):
    results = ensure_login_users(db, production=True, environ={"SYRA_ADMIN_PASSWORD": short}, reset_passwords=False)
    db.commit()

    assert _by_email(results)["admin@example.com"].action == "skipped_no_explicit_password"
    assert _users(db) == {}


def test_resolve_password_rules():
    admin = next(spec for spec in LOGIN_USER_SPECS if spec.email == "admin@example.com")

    assert resolve_password(admin, {}, production=True) is None
    assert resolve_password(admin, {"SYRA_ADMIN_PASSWORD": "twelve-chars"}, production=True) == "twelve-chars"
    assert resolve_password(admin, {"SYRA_ADMIN_PASSWORD": "Admin1234!"}, production=True) is None
    assert resolve_password(admin, {}, production=False) == admin.default_password == "Admin1234!"
    assert resolve_password(admin, {"SYRA_ADMIN_PASSWORD": "x"}, production=False) == "x"


def test_production_leaves_existing_accounts_untouched(db, make_user):
    admin = make_user(
        email="admin@example.com", name="Admin User", user_id="ADM001", role=RoleEnum.ADMIN,
        password=CUSTOM_HASH_PASSWORD, is_active=False,
    )
    before_hash = admin.hashed_password
    before_updated = admin.updated_at
    environ = {"SYRA_ADMIN_PASSWORD": STRONG_ADMIN_PASSWORD}

    results = _by_email(ensure_login_users(db, production=True, environ=environ, reset_passwords=True))
    db.commit()

    again = _users(db)["admin@example.com"]
    assert again.is_active is False
    assert again.hashed_password == before_hash
    assert again.updated_at == before_updated
    assert results["admin@example.com"].action == "kept"
    assert results["admin@example.com"].is_active is False
    assert results["admin@example.com"].password_source is None


def test_local_mode_keeps_reactivation_and_reset(db, make_user):
    make_user(
        email="admin@example.com", name="Admin User", user_id="ADM001", role=RoleEnum.ADMIN,
        password=CUSTOM_HASH_PASSWORD, is_active=False,
    )
    make_user(
        email="instructor@example.com", name="Lead Instructor", user_id="INS001", role=RoleEnum.INSTRUCTOR,
        password=CUSTOM_HASH_PASSWORD,
    )

    results = _by_email(ensure_login_users(db, production=False, environ={}, reset_passwords=True))
    db.commit()

    users = _users(db)
    assert len(users) == 7  # the missing five are created with the defaults
    assert users["admin@example.com"].is_active is True
    assert verify_password("Admin1234!", users["admin@example.com"].hashed_password)
    assert verify_password("Instructor1234!", users["instructor@example.com"].hashed_password)
    assert verify_password("Student1234!", users["student1@example.com"].hashed_password)
    assert verify_password("syra1234", users["syrafrancphone_admin@syrafrancphone.com"].hashed_password)
    assert results["admin@example.com"].action == "reactivated"
    assert results["instructor@example.com"].action == "password_reset"
    assert results["student1@example.com"].action == "created"
    assert results["admin@example.com"].password_source == "SYRA_ADMIN_PASSWORD"


def test_local_mode_without_reset_keeps_existing_password(db, make_user):
    make_user(
        email="admin@example.com", name="Admin User", user_id="ADM001", role=RoleEnum.ADMIN,
        password=CUSTOM_HASH_PASSWORD,
    )

    results = _by_email(ensure_login_users(db, production=False, environ={}, reset_passwords=False))
    db.commit()

    assert verify_password(CUSTOM_HASH_PASSWORD, _users(db)["admin@example.com"].hashed_password)
    assert results["admin@example.com"].action == "kept"
    assert results["admin@example.com"].password_source is None


def test_created_users_get_unique_user_ids(db, make_user):
    make_user(email="other@corp.test", name="Other", user_id="STU001", role=RoleEnum.LEARNER)

    ensure_login_users(db, production=False, environ={}, reset_passwords=False)
    db.commit()

    assert _users(db)["student1@example.com"].user_id == "STU001_1"


def _cli_secrets(monkeypatch, *, production):
    secrets = {
        "SYRA_ADMIN_PASSWORD": STRONG_ADMIN_PASSWORD,
        "SYRA_INSTRUCTOR_PASSWORD": STRONG_INSTRUCTOR_PASSWORD,
        "SYRA_STUDENT_PASSWORD": "Student1234!",
        "SYRA_FRANCPHONE_PASSWORD": "syra1234",
        "SYRA_RESET_LOGIN_PASSWORDS": "1",
    }
    for key, value in secrets.items():
        monkeypatch.setenv(key, value)
    monkeypatch.setattr(get_settings(), "APP_ENV", "production" if production else "local")
    return secrets


def test_cli_never_prints_passwords_in_production(session_factory, db, monkeypatch, capsys, caplog):
    secrets = _cli_secrets(monkeypatch, production=True)
    caplog.set_level(logging.DEBUG)

    code = login_users.main([], session_factory=session_factory)

    captured = capsys.readouterr()
    everything = captured.out + captured.err + caplog.text
    for value in secrets.values():
        if value != "1":
            assert value not in everything
    assert "Login credentials" not in everything
    assert "ignoring SYRA_RESET_LOGIN_PASSWORDS" in everything  # a reset request is refused loudly
    assert "admin@example.com" in everything  # one line per account is still logged
    assert "SYRA_ADMIN_PASSWORD" in everything  # the source is the variable name, never the value
    assert code == 0
    users = _users(db)
    assert sorted(users) == ["admin@example.com", "instructor@example.com"]  # only the strong explicit passwords


def test_cli_logs_credentials_only_outside_production(session_factory, db, monkeypatch, caplog):
    _cli_secrets(monkeypatch, production=False)
    monkeypatch.delenv("SYRA_RESET_LOGIN_PASSWORDS")
    caplog.set_level(logging.INFO)

    assert login_users.main([], session_factory=session_factory) == 0

    assert f"admin@example.com / {STRONG_ADMIN_PASSWORD}" in caplog.text
    assert len(_users(db)) == 7


def test_cli_in_production_keeps_a_disabled_account_disabled_by_default(session_factory, db, make_user, monkeypatch):
    make_user(
        email="admin@example.com", name="Admin User", user_id="ADM001", role=RoleEnum.ADMIN,
        password=CUSTOM_HASH_PASSWORD, is_active=False,
    )
    monkeypatch.delenv("SYRA_RESET_LOGIN_PASSWORDS", raising=False)
    monkeypatch.delenv("SYRA_ADMIN_PASSWORD", raising=False)
    monkeypatch.setattr(get_settings(), "APP_ENV", "production")

    assert login_users.main([], session_factory=session_factory) == 0

    admin = _users(db)["admin@example.com"]
    assert admin.is_active is False
    assert verify_password(CUSTOM_HASH_PASSWORD, admin.hashed_password)
