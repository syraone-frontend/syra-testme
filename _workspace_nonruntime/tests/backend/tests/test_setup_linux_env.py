"""scripts/setup-linux.sh --prepare-only, run in a throw-away copy of the repo.

The copy holds only the script and the five tracked example env files, so the real checkout's .env files are
never read or written. --prepare-only exits before any docker call; a failing `docker` stub sits first on PATH
in case that ever changes.
"""
import os
import platform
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
