"""Local-only seed scripts refuse production-like databases.

Demo content and default accounts (admin@example.com / Admin1234!) must never reach a real stack. The guard runs
before a script's first database use and raises SeedRefused, a SystemExit with status 2, so an unhandled refusal
still ends the process with exit code 2.

- A production marker (APP_ENV=production, or any other marker core.environment.production_reasons reports) is an
  absolute refusal; no flag overrides it.
- A non-local database host is refused unless the operator opts in with --allow-remote-db or
  SYRA_SEED_ALLOW_REMOTE_DB=1, for a disposable non-production database.
"""
from __future__ import annotations

import argparse
import logging
import os
from collections.abc import Callable
from typing import Any, TypeVar

from sqlalchemy.engine import URL

from ..core.config import get_settings
from ..core.environment import database_host, is_local_database_url, production_reasons

logger = logging.getLogger(__name__)

ALLOW_REMOTE_DB_ENV = "SYRA_SEED_ALLOW_REMOTE_DB"
REFUSED_EXIT_STATUS = 2
# production_reasons() also reports a non-local host. The override covers that one reason only, so the markers
# are read against a loopback URL, which leaves every reason that is not about the database host.
_LOOPBACK_URL = "postgresql://localhost/syra"

_T = TypeVar("_T")


class SeedRefused(SystemExit):
    """A seed script was pointed at a production-like database. Exit status 2; str() is the reason."""

    def __init__(self, reason: str):
        super().__init__(reason)
        self.reason = reason
        self.code = REFUSED_EXIT_STATUS

    def __str__(self) -> str:
        return self.reason


def assert_safe_to_seed(database_url: str | URL | None, *, allow_remote_db: bool, settings=None) -> None:
    settings = settings or get_settings()
    markers = production_reasons(settings, database_url=_LOOPBACK_URL)
    if markers:
        raise SeedRefused(
            f"{'; '.join(markers)}: demo/seed data is never written to a production stack. "
            "--allow-remote-db does not override this."
        )
    if not allow_remote_db and not is_local_database_url(database_url):
        raise SeedRefused(
            f"Refusing to seed demo data into non-local database host '{database_host(database_url) or 'unknown'}'. "
            f"Pass --allow-remote-db (or {ALLOW_REMOTE_DB_ENV}=1) only if this is a disposable non-production database."
        )


def _env_flag(name: str) -> bool:
    return os.getenv(name, "").strip().lower() in {"1", "true", "yes", "on"}


def add_allow_remote_db_argument(parser: argparse.ArgumentParser) -> None:
    parser.add_argument(
        "--allow-remote-db",
        action="store_true",
        help=f"Seed a non-local database (also {ALLOW_REMOTE_DB_ENV}=1). Never overrides APP_ENV=production.",
    )


def allow_remote_db_requested(args: Any) -> bool:
    return bool(getattr(args, "allow_remote_db", False)) or _env_flag(ALLOW_REMOTE_DB_ENV)


def run_refusing_cleanly(func: Callable[..., _T], *args: Any, **kwargs: Any) -> _T:
    """Call a script entry point; on SeedRefused log the reason, then exit with status 2 (no traceback)."""
    try:
        return func(*args, **kwargs)
    except SeedRefused as exc:
        logger.error("%s", exc.reason)
        raise
