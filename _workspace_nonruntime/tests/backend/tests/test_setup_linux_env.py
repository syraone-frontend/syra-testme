"""scripts/setup-linux.sh --prepare-only, run in a throw-away copy of the repo.

The copy holds only the script and the five tracked example env files, so the real checkout's .env files are
never read or written. --prepare-only exits before any docker call; a failing `docker` stub sits first on PATH
in case that ever changes.
"""
import os
import platform
import re
import shutil
import subprocess
from pathlib import Path
from types import SimpleNamespace
from urllib.parse import urlsplit

import pytest

REPO_ROOT = Path(__file__).resolve().parents[4]
SETUP_SCRIPT = Path("scripts") / "setup-linux.sh"
EXAMPLE_ENV_FILES = (
    ".env.example",
    "backend/.env.example",
    "backend/.env.docker.example",
    "frontend/.env.example",
    "frontend/.env.production.example",
)
SUPABASE_POOLER_URL = "postgresql+psycopg://postgres.testref:test-only-pw@aws-0-eu-central-1.pooler.supabase.com:5432/postgres"
DEV_STYLE_DB_URL = "postgresql+psycopg://syra:dev-only-pw-42@db:5432/syra_lms"

pytestmark = pytest.mark.skipif(
    shutil.which("bash") is None or platform.system() != "Linux",
    reason="setup-linux.sh refuses to run outside Linux (ensure_linux)",
)


def _repo_copy(tmp_path: Path) -> Path:
    repo = tmp_path / "repo"
    (repo / SETUP_SCRIPT).parent.mkdir(parents=True)
    shutil.copy2(REPO_ROOT / SETUP_SCRIPT, repo / SETUP_SCRIPT)
    for relative in EXAMPLE_ENV_FILES:
        (repo / relative).parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(REPO_ROOT / relative, repo / relative)
    return repo


def _read_env_file(path: Path) -> dict[str, str]:
    values = {}
    for line in path.read_text(encoding="utf-8").splitlines():
        if not line.strip() or line.lstrip().startswith("#") or "=" not in line:
            continue
        key, _, value = line.partition("=")
        values[key.strip()] = value
    return values


def _prepare_only(repo: Path, *flags: str, **syra_env: str) -> dict[str, dict[str, str]]:
    sandbox = repo.parent
    fake_bin = sandbox / "bin"
    fake_bin.mkdir(exist_ok=True)
    docker_stub = fake_bin / "docker"
    docker_stub.write_text("#!/bin/sh\necho 'docker must never run from this test' >&2\nexit 97\n", encoding="utf-8")
    docker_stub.chmod(0o755)
    tmp_dir = sandbox / "tmp"
    tmp_dir.mkdir(exist_ok=True)
    env = {
        "PATH": f"{fake_bin}{os.pathsep}{os.environ.get('PATH', '/usr/bin:/bin')}",
        "HOME": str(sandbox),
        "TMPDIR": str(tmp_dir),
        "LC_ALL": "C",
        **syra_env,
    }
    result = subprocess.run(
        ["bash", str(SETUP_SCRIPT), "--prepare-only", *flags],
        cwd=repo,
        env=env,
        capture_output=True,
        text=True,
        timeout=120,
        check=False,
    )
    assert result.returncode == 0, result.stdout + result.stderr
    return {
        "container": _read_env_file(repo / "backend" / ".env.docker"),
        "native": _read_env_file(repo / "backend" / ".env"),
    }


@pytest.mark.parametrize("root_env", ["fresh", "filled-in"])
def test_local_mode_points_backend_container_at_bundled_db(tmp_path, root_env):
    repo = _repo_copy(tmp_path)
    if root_env == "filled-in":
        # A root .env filled in for another database must not leak into the local-mode containers.
        (repo / ".env").write_text(
            f"DATABASE_URL={SUPABASE_POOLER_URL}\nDATABASE_MIGRATION_URL={SUPABASE_POOLER_URL}\n", encoding="utf-8"
        )

    files = _prepare_only(repo, "--local")
    container = files["container"]

    url = container["DATABASE_URL"]
    assert urlsplit(url).hostname == "db"
    assert container["DATABASE_MIGRATION_URL"] == ""  # Settings falls back to DATABASE_URL
    assert container["APP_ENV"] == "local"
    assert files["native"]["APP_ENV"] == "local"
    assert container["PRECHECK_ALLOW_TEST_BYPASS"] == "true"
    assert container["AUTO_APPLY_MIGRATIONS"] == "true"
    assert "your-project-ref" not in files["native"]["DATABASE_URL"]

    from src.app.core.environment import is_production_like, startup_safety_warnings

    stack = SimpleNamespace(
        APP_ENV=container["APP_ENV"], DATABASE_URL=url, PRECHECK_ALLOW_TEST_BYPASS=True, E2E_SEED_ENABLED=False
    )
    assert is_production_like(stack) is False
    assert startup_safety_warnings(stack) == []


@pytest.mark.parametrize(
    "syra_env",
    [
        # dev.yml: one bundled-db URL with the VM's own password, given three times
        {
            "SYRA_POSTGRES_PASSWORD": "dev-only-pw-42",
            "SYRA_DATABASE_URL": DEV_STYLE_DB_URL,
            "SYRA_DATABASE_MIGRATION_URL": DEV_STYLE_DB_URL,
            "SYRA_APP_DATABASE_URL": DEV_STYLE_DB_URL,
        },
        # only the app URL: it still wins over the bundled-db default
        {"SYRA_APP_DATABASE_URL": DEV_STYLE_DB_URL},
    ],
    ids=["dev-workflow", "app-url-only"],
)
def test_local_mode_keeps_explicit_app_database_url(tmp_path, syra_env):
    files = _prepare_only(_repo_copy(tmp_path), "--local", **syra_env)

    assert files["container"]["DATABASE_URL"] == DEV_STYLE_DB_URL
    assert files["native"]["DATABASE_URL"] == DEV_STYLE_DB_URL
    assert files["container"]["DATABASE_MIGRATION_URL"] == syra_env.get("SYRA_DATABASE_MIGRATION_URL", "")
    assert files["container"]["APP_ENV"] == "local"


def test_production_mode_marks_app_env_and_disables_bypass(tmp_path):
    files = _prepare_only(_repo_copy(tmp_path), "--production", SYRA_DATABASE_URL=SUPABASE_POOLER_URL)
    container = files["container"]

    assert container["APP_ENV"] == "production"
    assert files["native"]["APP_ENV"] == "production"
    assert container["PRECHECK_ALLOW_TEST_BYPASS"] == "false"
    assert container["AUTO_APPLY_MIGRATIONS"] == "false"
    # Unchanged production behaviour: the app uses the derived transaction pooler, migrations the session pooler.
    assert container["DATABASE_URL"] == SUPABASE_POOLER_URL.replace(":5432/", ":6543/")
    assert container["DATABASE_MIGRATION_URL"] == SUPABASE_POOLER_URL

    from src.app.core.environment import is_production_like

    stack = SimpleNamespace(APP_ENV=container["APP_ENV"], DATABASE_URL=container["DATABASE_URL"])
    assert is_production_like(stack) is True


def _run_seed_demo_data(
    *, run_local_db: str, force: str = "0", allow_remote_db: str | None = None, app_env: str = "local"
) -> str:
    """Run only the seed_demo_data function from setup-linux.sh, with log/compose stubbed, and return its output."""
    script = (REPO_ROOT / SETUP_SCRIPT).read_text(encoding="utf-8")
    function = re.search(r"^seed_demo_data\(\) \{\n.*?^\}\n", script, re.S | re.M)
    assert function, "seed_demo_data() not found in setup-linux.sh"
    harness = (
        "set -euo pipefail\n"
        "log() { printf '[setup-linux] %s\\n' \"$*\"; }\n"
        "compose() { printf 'COMPOSE %s\\n' \"$*\"; }\n"
        f"REPO_ROOT=/repo SEED_DEMO_DATA=1 SEED_FORCE={force} RUN_LOCAL_DB={run_local_db} APP_ENV_VALUE={app_env}\n"
        f"{function.group(0)}\n"
        "seed_demo_data\n"
    )
    env = {"PATH": os.environ.get("PATH", "/usr/bin:/bin"), "LC_ALL": "C"}
    if allow_remote_db is not None:
        env["SYRA_SEED_ALLOW_REMOTE_DB"] = allow_remote_db
    result = subprocess.run(["bash", "-c", harness], env=env, capture_output=True, text=True, timeout=30, check=False)
    assert result.returncode == 0, result.stdout + result.stderr
    return result.stdout


@pytest.mark.parametrize("allow_remote_db", [None, "0", ""])
def test_seed_demo_data_skips_an_external_database_without_the_override(allow_remote_db):
    output = _run_seed_demo_data(run_local_db="0", allow_remote_db=allow_remote_db)

    assert "WARNING: refusing to seed demo data into the external database" in output
    assert "SYRA_SEED_ALLOW_REMOTE_DB=1" in output
    assert "COMPOSE" not in output


@pytest.mark.parametrize("force", ["0", "1"])
def test_seed_demo_data_seeds_an_external_database_only_with_the_override(force):
    output = _run_seed_demo_data(run_local_db="0", force=force, allow_remote_db="1")

    assert "refusing" not in output
    assert "COMPOSE run --rm -T -e SYRA_SEED_ALLOW_REMOTE_DB " in output  # name only: the value is never inlined
    assert "scripts/seed_mass_data.py" in output
    assert output.rstrip().endswith("--force") is (force == "1")


@pytest.mark.parametrize("run_local_db", ["0", "1"])
@pytest.mark.parametrize("app_env", ["production", "prod", "Production"])
def test_seed_demo_data_never_runs_on_a_production_app_env(run_local_db, app_env):
    # The seed script refuses APP_ENV=production anyway; refusing here keeps set -e from failing the run after the
    # services were already replaced. SYRA_SEED_ALLOW_REMOTE_DB=1 does not override it.
    output = _run_seed_demo_data(run_local_db=run_local_db, allow_remote_db="1", app_env=app_env)

    assert "WARNING: refusing to seed demo data" in output
    assert "APP_ENV" in output
    assert "COMPOSE" not in output


def test_usage_says_the_remote_seed_override_needs_a_non_production_app_env():
    script = (REPO_ROOT / SETUP_SCRIPT).read_text(encoding="utf-8")
    line = next(line for line in script.splitlines() if line.startswith("- SYRA_SEED_ALLOW_REMOTE_DB="))

    assert "SYRA_APP_ENV" in line


def test_seed_demo_data_still_seeds_the_bundled_database():
    output = _run_seed_demo_data(run_local_db="1")

    assert "refusing" not in output
    assert "scripts/seed_mass_data.py" in output


def _run_function(name: str, body: str, env: dict[str, str]) -> subprocess.CompletedProcess:
    """Run one function of setup-linux.sh with log/compose stubbed; compose prints its argv and the variables it was given."""
    script = (REPO_ROOT / SETUP_SCRIPT).read_text(encoding="utf-8")
    function = re.search(rf"^{name}\(\) \{{\n.*?^\}}\n", script, re.S | re.M)
    assert function, f"{name}() not found in setup-linux.sh"
    harness = (
        "set -euo pipefail\n"
        "log() { printf '[setup-linux] %s\\n' \"$*\"; }\n"
        "compose() { printf 'COMPOSE %s\\n' \"$*\"; "
        "for v in SYRA_RESET_LOGIN_PASSWORDS SYRA_ADMIN_PASSWORD SYRA_INSTRUCTOR_PASSWORD SYRA_STUDENT_PASSWORD "
        "SYRA_FRANCPHONE_PASSWORD; do printf 'ENV %s=%s\\n' \"$v\" \"${!v-<unset>}\"; done; }\n"
        f"{body}\n"
        f"{function.group(0)}\n"
        f"{name}\n"
    )
    full_env = {"PATH": os.environ.get("PATH", "/usr/bin:/bin"), "LC_ALL": "C", **env}
    return subprocess.run(["bash", "-c", harness], env=full_env, capture_output=True, text=True, timeout=30, check=False)


def test_seed_login_users_passes_passwords_by_name_only():
    secrets = {
        "SYRA_FRANCPHONE_PASSWORD": "francphone-secret-9",
    }
    result = _run_function(
        "seed_login_users",
        "REPO_ROOT=/repo SEED_LOGIN_USERS=1 RUN_LOCAL_DB=0 RESET_LOGIN_PASSWORDS=0 "
        "ADMIN_PASSWORD=admin-secret-1 INSTRUCTOR_PASSWORD=instructor-secret-2 STUDENT_PASSWORD=student-secret-3",
        secrets,
    )

    assert result.returncode == 0, result.stdout + result.stderr
    argv_line = next(line for line in result.stdout.splitlines() if line.startswith("COMPOSE "))
    for secret in ("admin-secret-1", "instructor-secret-2", "student-secret-3", "francphone-secret-9"):
        assert secret not in argv_line
    for name in (
        "SYRA_RESET_LOGIN_PASSWORDS", "SYRA_ADMIN_PASSWORD", "SYRA_INSTRUCTOR_PASSWORD", "SYRA_STUDENT_PASSWORD",
        "SYRA_FRANCPHONE_PASSWORD",
    ):
        assert f"-e {name} " in argv_line + " "  # by name, no "=value"
    assert "ENV SYRA_ADMIN_PASSWORD=admin-secret-1" in result.stdout  # the value travels in the environment
    assert "ENV SYRA_FRANCPHONE_PASSWORD=francphone-secret-9" in result.stdout
    assert "ENV SYRA_RESET_LOGIN_PASSWORDS=0" in result.stdout
    assert "scripts/ensure_login_users.py" in argv_line


def test_production_has_no_default_login_passwords(tmp_path):
    repo = _repo_copy(tmp_path)
    script = (repo / SETUP_SCRIPT).read_text(encoding="utf-8")

    block = re.search(r'if \[\[ "\$RUN_LOCAL_DB" == "1" \]\]; then\n  ADMIN_PASSWORD=.*?^fi\n', script, re.S | re.M)
    assert block, "password defaults block not found"
    for env in ({"RUN_LOCAL_DB": "0"}, {"RUN_LOCAL_DB": "1"}):
        harness = f"set -u\n{block.group(0)}printf '%s|%s|%s' \"$ADMIN_PASSWORD\" \"$INSTRUCTOR_PASSWORD\" \"$STUDENT_PASSWORD\"\n"
        result = subprocess.run(
            ["bash", "-c", harness],
            env={"PATH": os.environ.get("PATH", "/usr/bin:/bin"), **env},
            capture_output=True, text=True, timeout=30, check=False,
        )
        expected = "Admin1234!|Instructor1234!|Student1234!" if env["RUN_LOCAL_DB"] == "1" else "||"
        assert result.stdout == expected, result.stderr


def test_final_banner_prints_default_passwords_only_for_the_local_database():
    body = (
        "SEED_LOGIN_USERS=0 RESET_LOGIN_PASSWORDS=0 "
        "ADMIN_PASSWORD=Admin1234! INSTRUCTOR_PASSWORD=Instructor1234! STUDENT_PASSWORD=Student1234!"
    )
    local = _run_function("login_users_banner", f"{body} RUN_LOCAL_DB=1", {})
    production = _run_function("login_users_banner", f"{body} RUN_LOCAL_DB=0", {})

    assert local.returncode == 0 and production.returncode == 0, local.stderr + production.stderr
    assert "admin@example.com / Admin1234!" in local.stdout
    for default in ("Admin1234!", "Instructor1234!", "Student1234!", "admin@example.com"):
        assert default not in production.stdout
    assert "SYRA_SEED_LOGIN_USERS=0" in production.stdout
    assert "report_demo_accounts.py" in production.stdout


def test_build_sha_written_from_syra_build_sha(tmp_path):
    repo = _repo_copy(tmp_path)

    deployed = _prepare_only(repo, "--production", SYRA_DATABASE_URL=SUPABASE_POOLER_URL, SYRA_BUILD_SHA="0123456789abcdef")
    assert deployed["container"]["BUILD_SHA"] == "0123456789abcdef"

    # Written unconditionally: without SYRA_BUILD_SHA (and no git checkout to fall back on) a stale sha is cleared.
    rerun = _prepare_only(repo, "--production", SYRA_DATABASE_URL=SUPABASE_POOLER_URL)
    assert rerun["container"]["BUILD_SHA"] == ""
