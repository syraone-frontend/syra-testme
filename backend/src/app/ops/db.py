"""Database helpers shared by operator scripts (seed guards, prod repair scripts)."""
from __future__ import annotations

from sqlalchemy import create_engine, text
from sqlalchemy.engine import URL, make_url
from sqlalchemy.orm import Session, sessionmaker
from sqlalchemy.pool import NullPool

from ..core.environment import database_host

_TRANSACTION_POOLER_SUFFIX = ".pooler.supabase.com"
_TRANSACTION_POOLER_PORT = 6543


def _parse(url: str | URL | None) -> URL | None:
    try:
        return url if isinstance(url, URL) else make_url(str(url or ""))
    except Exception:
        return None


def script_connect_args(url: str | URL) -> dict[str, object]:
    """Connect arguments for a one-off script: a connect timeout, and no prepared statements through the
    Supabase transaction pooler (pgbouncer cannot keep them)."""
    connect_args: dict[str, object] = {"connect_timeout": 10}
    parsed = _parse(url)
    if (
        parsed is not None
        and (parsed.host or "").lower().endswith(_TRANSACTION_POOLER_SUFFIX)
        and parsed.port == _TRANSACTION_POOLER_PORT
    ):
        connect_args["prepare_threshold"] = None
    return connect_args


def create_script_session_factory(url: str | URL) -> sessionmaker:
    """Session factory for a short-lived script: no connection pool, nothing is connected until first use."""
    engine = create_engine(
        url,
        poolclass=NullPool,
        pool_pre_ping=True,
        connect_args=script_connect_args(url),
        future=True,
    )
    return sessionmaker(bind=engine, autoflush=False, expire_on_commit=False, future=True)


def begin_read_only(db: Session) -> None:
    """Make Postgres reject every write in this transaction. Run it as the transaction's first statement."""
    db.execute(text("SET TRANSACTION READ ONLY"))


def set_local_timeouts(db: Session, lock: str = "5s", statement: str = "120s") -> None:
    """Bound lock waits and statement time for the current transaction only (SET LOCAL semantics)."""
    db.execute(
        text("SELECT set_config('lock_timeout', :lock, true), set_config('statement_timeout', :statement, true)"),
        {"lock": lock, "statement": statement},
    )


def describe_target(url: str | URL | None) -> str:
    """"host/database" for log lines. Never includes the user name, password or query string."""
    parsed = _parse(url)
    if parsed is None:
        return "unparsable database URL"
    host = database_host(parsed) or "unix-socket"
    return f"{host}/{parsed.database or ''}"
