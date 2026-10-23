import importlib.util
import os
import subprocess
import sys
from pathlib import Path
from types import SimpleNamespace

import pytest
from sqlalchemy import create_engine, text
from sqlalchemy.exc import InternalError, OperationalError, ProgrammingError
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import NullPool

from src.app.core.config import get_settings
from src.app.ops import db as ops_db
from src.app.ops import seed_guard
from src.app.ops.seed_guard import SeedRefused, assert_safe_to_seed

REPO_ROOT = Path(__file__).resolve().parents[4]
BACKEND_DIR = REPO_ROOT / "backend"
SCRIPTS_DIR = BACKEND_DIR / "scripts"

LOCAL_SETTINGS = SimpleNamespace(APP_ENV="", DATABASE_URL="postgresql+psycopg://u@localhost/x")
REMOTE_URL = "postgresql+psycopg://appuser:s3cr3t-pw@db.remote.example.com:5432/syra"
UNRESOLVABLE_URL = "postgresql+psycopg://appuser:s3cr3t-pw@db.remote.invalid:5432/syra"
GUARDED_SCRIPTS = [
    "seed_mass_data.py",
    "seed_demo_data.py",
    "seed_sample_attempts.py",
    "prepare_single_exam_sandbox.py",
    "seed_demo_video.py",
]


def _settings(app_env: str = "") -> SimpleNamespace:
    return SimpleNamespace(APP_ENV=app_env, DATABASE_URL="postgresql+psycopg://u@localhost/x")


@pytest.mark.parametrize(
    "url",
    [
        "postgresql+psycopg://u:p@127.0.0.1:5432/syra_lms",
        "postgresql+psycopg://u:p@localhost/syra_lms",
        "postgresql+psycopg://syra:pw@db:5432/syra_lms",
        "postgresql+psycopg://u@[::1]/syra_lms",
        "postgresql+psycopg://u@/syra_lms?host=/var/run/postgresql",
    ],
)
def test_assert_safe_to_seed_allows_local_hosts(url):
    assert assert_safe_to_seed(url, allow_remote_db=False, settings=LOCAL_SETTINGS) is None


def test_assert_safe_to_seed_accepts_a_sqlalchemy_url_object():
    engine = create_engine("postgresql+psycopg://u:p@db:5432/x")
    assert assert_safe_to_seed(engine.url, allow_remote_db=False, settings=LOCAL_SETTINGS) is None

    remote = create_engine(REMOTE_URL)
    with pytest.raises(SeedRefused):
        assert_safe_to_seed(remote.url, allow_remote_db=False, settings=LOCAL_SETTINGS)


def test_assert_safe_to_seed_refuses_remote_without_override():
    with pytest.raises(SeedRefused) as excinfo:
        assert_safe_to_seed(REMOTE_URL, allow_remote_db=False, settings=LOCAL_SETTINGS)

    message = str(excinfo.value)
    assert "db.remote.example.com" in message
    assert "--allow-remote-db" in message and "SYRA_SEED_ALLOW_REMOTE_DB=1" in message
    assert "s3cr3t-pw" not in message and "appuser" not in message


def test_seed_refused_is_a_system_exit_with_status_2():
    with pytest.raises(SystemExit) as excinfo:
        assert_safe_to_seed(REMOTE_URL, allow_remote_db=False, settings=LOCAL_SETTINGS)

    assert isinstance(excinfo.value, SeedRefused)
    assert excinfo.value.code == 2


def test_assert_safe_to_seed_refuses_an_unparsable_url():
    with pytest.raises(SeedRefused):
        assert_safe_to_seed("not a url", allow_remote_db=False, settings=LOCAL_SETTINGS)


def test_assert_safe_to_seed_allows_remote_with_override():
    assert assert_safe_to_seed(REMOTE_URL, allow_remote_db=True, settings=LOCAL_SETTINGS) is None


@pytest.mark.parametrize("app_env", ["production", "prod", "  Production "])
@pytest.mark.parametrize("url", ["postgresql+psycopg://u@db:5432/x", REMOTE_URL])
@pytest.mark.parametrize("allow_remote_db", [False, True])
def test_assert_safe_to_seed_refuses_production_marker_even_with_override(app_env, url, allow_remote_db):
    with pytest.raises(SeedRefused) as excinfo:
        assert_safe_to_seed(url, allow_remote_db=allow_remote_db, settings=_settings(app_env))

    assert "APP_ENV" in str(excinfo.value)
    assert excinfo.value.code == 2


def test_assert_safe_to_seed_honours_every_marker_production_reasons_defines(monkeypatch):
    monkeypatch.setattr(seed_guard, "production_reasons", lambda settings, *, database_url=None: ["future marker"])

    with pytest.raises(SeedRefused) as excinfo:
        assert_safe_to_seed("postgresql+psycopg://u@db/x", allow_remote_db=True, settings=LOCAL_SETTINGS)

    assert "future marker" in str(excinfo.value)


def test_assert_safe_to_seed_defaults_to_the_app_settings(monkeypatch):
    monkeypatch.setattr(get_settings(), "APP_ENV", "production")

    with pytest.raises(SeedRefused):
        assert_safe_to_seed("postgresql+psycopg://u@db/x", allow_remote_db=True)


def test_allow_remote_db_requested_reads_flag_and_env(monkeypatch):
    monkeypatch.delenv("SYRA_SEED_ALLOW_REMOTE_DB", raising=False)
    assert seed_guard.allow_remote_db_requested(SimpleNamespace(allow_remote_db=False)) is False
    assert seed_guard.allow_remote_db_requested(SimpleNamespace(allow_remote_db=True)) is True
    for truthy in ("1", "true", "YES", "on"):
        monkeypatch.setenv("SYRA_SEED_ALLOW_REMOTE_DB", truthy)
        assert seed_guard.allow_remote_db_requested(SimpleNamespace(allow_remote_db=False)) is True
    monkeypatch.setenv("SYRA_SEED_ALLOW_REMOTE_DB", "0")
    assert seed_guard.allow_remote_db_requested(SimpleNamespace(allow_remote_db=False)) is False


def _load_script(name: str):
    spec = importlib.util.spec_from_file_location(f"_script_{name}", SCRIPTS_DIR / f"{name}.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def test_seed_mass_data_exits_before_touching_a_remote_db(monkeypatch):
    module = _load_script("seed_mass_data")
    monkeypatch.setattr(module, "engine", create_engine(REMOTE_URL))  # never connects

    def _must_not_run(*_args, **_kwargs):
        raise AssertionError("create_all must not run against a remote database")

    monkeypatch.setattr(module.Base.metadata, "create_all", _must_not_run)
    monkeypatch.setattr(module, "SessionLocal", _must_not_run)

    with pytest.raises(SeedRefused):
        module.seed(force=True)


def _run_script(name: str, *args: str, **env: str) -> subprocess.CompletedProcess:
    child_env = {key: value for key, value in os.environ.items() if not key.startswith("SYRA_SEED_")}
    child_env.pop("APP_ENV", None)
    child_env.update(
        PYTHONPATH=str(BACKEND_DIR),
        JWT_SECRET="test-secret-key-with-at-least-32-chars",
        DATABASE_URL=UNRESOLVABLE_URL,
        **env,
    )
    return subprocess.run(
        [sys.executable, str(SCRIPTS_DIR / name), *args],
        cwd=BACKEND_DIR,
        env=child_env,
        capture_output=True,
        text=True,
        timeout=120,
        check=False,
    )


@pytest.mark.parametrize("script", GUARDED_SCRIPTS)
def test_every_local_only_script_exits_2_with_a_reason_on_a_remote_database(script):
    result = _run_script(script)

    assert result.returncode == 2, result.stdout + result.stderr
    assert "db.remote.invalid" in result.stderr
    assert "--allow-remote-db" in result.stderr
    assert "Traceback" not in result.stderr
    assert "s3cr3t-pw" not in result.stdout + result.stderr


@pytest.mark.parametrize("script", GUARDED_SCRIPTS)
def test_every_local_only_script_refuses_app_env_production_even_with_override(script):
    result = _run_script(script, "--allow-remote-db", APP_ENV="production", SYRA_SEED_ALLOW_REMOTE_DB="1")

    assert result.returncode == 2, result.stdout + result.stderr
    assert "APP_ENV" in result.stderr
    assert "Traceback" not in result.stderr


@pytest.mark.parametrize("via", ["flag", "env"])
def test_seed_mass_data_override_lets_a_remote_database_through_the_guard(via):
    # The host does not resolve, so the run fails at connect time: past the guard, not refused by it.
    if via == "flag":
        result = _run_script("seed_mass_data.py", "--allow-remote-db")
    else:
        result = _run_script("seed_mass_data.py", SYRA_SEED_ALLOW_REMOTE_DB="1")

    assert result.returncode != 2, result.stdout + result.stderr
    assert "Refusing to seed" not in result.stderr


def test_db_error_summary_keeps_only_type_and_first_line():
    class DriverError(Exception):
        pass

    wrapped = SimpleNamespace(orig=DriverError("canceling statement due to lock timeout\nSQL: SELECT secret\n[parameters]"))
    assert ops_db.db_error_summary(wrapped) == "DriverError: canceling statement due to lock timeout"
    assert ops_db.db_error_summary(ValueError("plain\nsecond line")) == "ValueError: plain"
    assert ops_db.db_error_summary(RuntimeError("")) == "RuntimeError: "


def test_script_target_of_names_host_and_database_only():
    factory = ops_db.create_script_session_factory("postgresql+psycopg://u:s3cr3t-pw@db.remote.invalid:5432/syra")
    assert ops_db.script_target_of(factory) == "db.remote.invalid/syra"
    assert ops_db.script_target_of(object(), "postgresql+psycopg://u:s3cr3t-pw@h.invalid/x") == "h.invalid/x"
    assert ops_db.script_target_of(object()) == "injected session factory"


def test_describe_target_never_includes_credentials():
    described = ops_db.describe_target("postgresql+psycopg://postgres.ref:s3cr3t-pw@aws-0.pooler.supabase.com:6543/postgres")
    assert described == "aws-0.pooler.supabase.com/postgres"

    engine = create_engine(REMOTE_URL)
    assert ops_db.describe_target(engine.url) == "db.remote.example.com/syra"
    assert ops_db.describe_target("postgresql+psycopg://u:s3cr3t-pw@/syra?host=/var/run/postgresql") == "/var/run/postgresql/syra"
    garbage = ops_db.describe_target("s3cr3t-pw://not a url")
    assert "s3cr3t-pw" not in garbage


def test_script_connect_args_adds_prepare_threshold_only_for_the_transaction_pooler():
    plain = ops_db.script_connect_args("postgresql+psycopg://u:p@db:5432/x")
    assert plain == {"connect_timeout": 10}

    session_pooler = ops_db.script_connect_args("postgresql+psycopg://u:p@aws-0.pooler.supabase.com:5432/postgres")
    assert session_pooler == {"connect_timeout": 10}

    transaction_pooler = ops_db.script_connect_args("postgresql+psycopg://u:p@aws-0.pooler.supabase.com:6543/postgres")
    assert transaction_pooler == {"connect_timeout": 10, "prepare_threshold": None}


def test_create_script_session_factory_builds_a_nonpooled_factory_without_connecting():
    factory = ops_db.create_script_session_factory("postgresql+psycopg://u:p@db.remote.invalid:5432/x")

    assert isinstance(factory, sessionmaker)
    bind = factory.kw["bind"]
    assert isinstance(bind.pool, NullPool)
    assert bind.pool._pre_ping is True
    assert factory.kw["expire_on_commit"] is False
    assert factory.kw["autoflush"] is False
    bind.dispose()


def test_begin_read_only_makes_postgres_reject_writes(session_factory):
    with session_factory() as session:
        session.execute(text("CREATE TABLE ro_probe (id integer)"))
        session.commit()

    with session_factory() as session:
        ops_db.begin_read_only(session)
        assert session.execute(text("SELECT count(*) FROM ro_probe")).scalar() == 0
        with pytest.raises((InternalError, OperationalError, ProgrammingError)) as excinfo:
            session.execute(text("INSERT INTO ro_probe VALUES (1)"))
        assert "read-only transaction" in str(excinfo.value)
        session.rollback()

    with session_factory() as session:  # the read-only mode ended with that transaction
        session.execute(text("INSERT INTO ro_probe VALUES (1)"))
        session.commit()
        assert session.execute(text("SELECT count(*) FROM ro_probe")).scalar() == 1


def test_set_local_timeouts_apply_to_the_transaction_only(session_factory):
    with session_factory() as session:
        before = (
            session.execute(text("SHOW lock_timeout")).scalar(),
            session.execute(text("SHOW statement_timeout")).scalar(),
        )
        session.rollback()

        ops_db.set_local_timeouts(session)
        assert session.execute(text("SHOW lock_timeout")).scalar() == "5s"
        assert session.execute(text("SHOW statement_timeout")).scalar() == "2min"

        ops_db.set_local_timeouts(session, lock="750ms", statement="30s")
        assert session.execute(text("SHOW lock_timeout")).scalar() == "750ms"
        assert session.execute(text("SHOW statement_timeout")).scalar() == "30s"
        session.commit()

        after = (
            session.execute(text("SHOW lock_timeout")).scalar(),
            session.execute(text("SHOW statement_timeout")).scalar(),
        )
        assert after == before
