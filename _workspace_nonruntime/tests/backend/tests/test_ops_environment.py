import logging
from types import SimpleNamespace

import pytest
from sqlalchemy.engine import make_url

import src.app.main as app_main
from src.app.api import deps
from src.app.core import environment
from src.app.core.config import get_settings

REMOTE_DB = "postgresql+psycopg://u@aws-0-eu.pooler.supabase.com:6543/postgres"
LOOPBACK_DB = "postgresql+psycopg://u@127.0.0.1/x"
BUNDLED_DB = "postgresql+psycopg://syra:pw@db:5432/syra_lms"
BYPASS_ACTIVE_LINE = "accepts the local test bypass"


def _critical_messages(caplog) -> list[str]:
    return [record.getMessage() for record in caplog.records if record.levelno == logging.CRITICAL]


def _boot_critical_messages(monkeypatch, caplog, tmp_path, *, marker_present: bool) -> list[str]:
    """Run the per-boot startup entry point once and return its CRITICAL lines.

    marker_present=False is a fresh container (init runs; is_test_env=True skips migrations).
    marker_present=True is a restart/reboot where init already ran: nothing past the marker check may run.
    """
    marker = tmp_path / "syra-startup-init.done"
    monkeypatch.setenv("SYRA_STARTUP_INIT_MARKER", str(marker))
    monkeypatch.setenv("SYRA_STARTUP_INIT_LOCK", str(tmp_path / "syra-startup-init.lock"))
    if marker_present:
        marker.write_text("already initialised", encoding="utf-8")

        def _must_not_run(**_kwargs):
            raise AssertionError("startup init must not run again when the marker exists")

        monkeypatch.setattr(app_main, "_run_startup_initialization", _must_not_run)

    caplog.clear()
    with caplog.at_level(logging.INFO, logger="syra"):
        app_main._run_startup_initialization_once_per_container(is_test_env=not marker_present)
    assert marker.exists()
    return _critical_messages(caplog)


@pytest.mark.parametrize("url,expected", [
    ("postgresql+psycopg://u@127.0.0.1:5432/x", True),
    ("postgresql+psycopg://u@localhost/x", True),
    ("postgresql+psycopg://u@[::1]/x", True),
    ("postgresql+psycopg://u@db:5432/x", True),
    ("postgresql+psycopg://u@/x?host=/var/run/postgresql", True),
    ("postgresql+psycopg://u@127.0.1.1/x", True),
    ("postgresql+psycopg://u@aws-0-eu.pooler.supabase.com:6543/postgres", False),
    ("postgresql+psycopg://u@10.0.0.5/x", False),
    ("postgresql+psycopg://u@db.example.com/x", False),
    ("not a url", False),
])
def test_is_local_database_url_classifies_hosts(url, expected):
    assert environment.is_local_database_url(url) is expected


def test_production_reasons_marker_or_remote_db():
    local = SimpleNamespace(APP_ENV="", DATABASE_URL=LOOPBACK_DB)
    marker = SimpleNamespace(APP_ENV="production", DATABASE_URL=LOOPBACK_DB)
    remote = SimpleNamespace(APP_ENV="", DATABASE_URL=REMOTE_DB)
    both = SimpleNamespace(APP_ENV=" Prod ", DATABASE_URL=REMOTE_DB)

    assert environment.production_reasons(local) == []
    assert environment.production_reasons(marker) == ["APP_ENV=production"]
    assert environment.production_reasons(remote) == ["database host 'aws-0-eu.pooler.supabase.com' is not local"]
    assert len(environment.production_reasons(both)) == 2
    assert [environment.is_production_like(s) for s in (local, marker, remote, both)] == [False, True, True, True]

    # database_url (e.g. a session's bind URL object) is checked instead of settings.DATABASE_URL.
    assert environment.is_production_like(local, database_url=make_url(REMOTE_DB)) is True
    assert environment.is_production_like(remote, database_url=make_url(BUNDLED_DB)) is False


def test_bypass_forced_off_on_production_like_stack(monkeypatch):
    s = get_settings()
    monkeypatch.setattr(s, "PRECHECK_ALLOW_TEST_BYPASS", True)
    monkeypatch.setattr(s, "DATABASE_URL", "postgresql+psycopg://u@aws-0-eu.pooler.supabase.com:6543/postgres")
    assert s.precheck_test_bypass_enabled is False
    monkeypatch.setattr(s, "DATABASE_URL", "postgresql+psycopg://u@127.0.0.1/x")
    monkeypatch.setattr(s, "APP_ENV", "production")
    assert s.precheck_test_bypass_enabled is False
    monkeypatch.setattr(s, "APP_ENV", "")
    assert s.precheck_test_bypass_enabled is True


@pytest.mark.parametrize("marker_present", [False, True], ids=["fresh-boot", "marker-present"])
def test_startup_logs_critical_instead_of_crashing(monkeypatch, caplog, tmp_path, marker_present):
    s = get_settings()
    monkeypatch.setattr(s, "PRECHECK_ALLOW_TEST_BYPASS", True)
    monkeypatch.setattr(s, "E2E_SEED_ENABLED", True)
    monkeypatch.setattr(s, "AUTO_APPLY_MIGRATIONS", True)
    monkeypatch.setattr(s, "DATABASE_URL", REMOTE_DB)

    with caplog.at_level(logging.INFO, logger="syra"):
        app_main._log_startup_safety()
    critical = _critical_messages(caplog)
    assert len(critical) == 2
    assert "PRECHECK_ALLOW_TEST_BYPASS" in critical[0]
    assert "E2E_SEED_ENABLED" in critical[1]
    assert all("aws-0-eu.pooler.supabase.com" in message for message in critical)

    # The per-boot entry point logs the same 2 lines exactly once, also when the init marker already
    # exists (container restart / VM reboot), and never claims the bypass is active.
    critical = _boot_critical_messages(monkeypatch, caplog, tmp_path, marker_present=marker_present)
    assert len(critical) == 2
    assert "PRECHECK_ALLOW_TEST_BYPASS" in critical[0]
    assert "E2E_SEED_ENABLED" in critical[1]
    assert not any(BYPASS_ACTIVE_LINE in message for message in critical)


@pytest.mark.parametrize("marker_present", [False, True], ids=["fresh-boot", "marker-present"])
def test_local_stack_with_bypass_and_auto_migrations_boots(monkeypatch, caplog, tmp_path, marker_present):
    s = get_settings()
    monkeypatch.setattr(s, "PRECHECK_ALLOW_TEST_BYPASS", True)
    monkeypatch.setattr(s, "AUTO_APPLY_MIGRATIONS", True)
    monkeypatch.setattr(s, "E2E_SEED_ENABLED", False)
    monkeypatch.setattr(s, "APP_ENV", "local")
    monkeypatch.setattr(s, "DATABASE_URL", BUNDLED_DB)

    assert environment.startup_safety_warnings(s) == []
    # setup-linux --local used to raise RuntimeError here.
    critical = _boot_critical_messages(monkeypatch, caplog, tmp_path, marker_present=marker_present)
    assert len(critical) == 1
    assert BYPASS_ACTIVE_LINE in critical[0]


def test_permission_defaults_ignore_e2e_flag_on_production_like_stack(monkeypatch):
    monkeypatch.delenv("PYTEST_CURRENT_TEST", raising=False)
    s = get_settings()
    monkeypatch.setattr(s, "E2E_SEED_ENABLED", True)
    monkeypatch.setattr(s, "DATABASE_URL", REMOTE_DB)
    assert deps.permission_defaults_enabled() is False
    monkeypatch.setattr(s, "DATABASE_URL", BUNDLED_DB)
    assert deps.permission_defaults_enabled() is True
    monkeypatch.setattr(s, "APP_ENV", "production")
    assert deps.permission_defaults_enabled() is False
