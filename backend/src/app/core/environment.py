"""Is this stack production-like? Pure helpers, no DB I/O.

A stack is production-like when APP_ENV says production OR its database host is not local. Either signal is
enough, so a remote staging database counts as production too: the switches guarded here are destructive
(anonymous DB wipe, identity bypass) and must fail closed.

Production-like stacks still boot. They ignore the test-only switches (PRECHECK_ALLOW_TEST_BYPASS,
E2E_SEED_ENABLED) and startup logs why, because an env flag on the VM must never take prod down on deploy day.

core/config.py imports this module, so it must not import the app config or the DB layer.
"""
from __future__ import annotations

import ipaddress

from sqlalchemy.engine import URL, make_url

# "db" is the bundled docker-compose service (docker-compose.local-db.yml); loopback IPs are matched by ipaddress.
LOCAL_DATABASE_HOSTS = frozenset({"localhost", "db"})
PRODUCTION_ENV_VALUES = frozenset({"production", "prod"})


def database_host(url: str | URL | None) -> str | None:
    """Lower-cased host of a database URL: "" for a unix socket, None when the URL cannot be parsed."""
    try:
        parsed = url if isinstance(url, URL) else make_url(str(url or ""))
    except Exception:
        return None
    host = (parsed.host or "").strip().lower()
    if not host:
        query_host = parsed.query.get("host")
        if isinstance(query_host, (tuple, list)):
            query_host = query_host[0] if query_host else None
        host = str(query_host or "").strip().lower()
    return host


def is_local_database_url(url: str | URL | None) -> bool:
    host = database_host(url)
    if host is None:
        return False  # unparsable: fail closed
    if host == "" or host.startswith("/"):
        return True  # unix socket
    if host in LOCAL_DATABASE_HOSTS:
        return True
    try:
        return ipaddress.ip_address(host.strip("[]")).is_loopback  # 127.0.0.0/8 and ::1
    except ValueError:
        return False


def production_reasons(settings, *, database_url: str | URL | None = None) -> list[str]:
    """Why this stack counts as production-like; an empty list means a local/test stack.

    database_url, when given (e.g. a session's bind URL), is checked instead of settings.DATABASE_URL.
    """
    reasons = []
    app_env = str(getattr(settings, "APP_ENV", "") or "").strip().lower()
    if app_env in PRODUCTION_ENV_VALUES:
        reasons.append(f"APP_ENV={app_env}")
    url = getattr(settings, "DATABASE_URL", None) if database_url is None else database_url
    if not is_local_database_url(url):
        reasons.append(f"database host '{database_host(url) or 'unknown'}' is not local")
    return reasons


def is_production_like(settings, *, database_url: str | URL | None = None) -> bool:
    return bool(production_reasons(settings, database_url=database_url))


def e2e_seed_allowed(settings, *, database_url: str | URL | None = None) -> bool:
    if not getattr(settings, "E2E_SEED_ENABLED", False):
        return False
    return not is_production_like(settings, database_url=database_url)


def startup_safety_warnings(settings) -> list[str]:
    """One sentence per test-only switch that is set but ignored because the stack is production-like."""
    reasons = production_reasons(settings)
    if not reasons:
        return []
    why = "; ".join(reasons)
    warnings = []
    if getattr(settings, "PRECHECK_ALLOW_TEST_BYPASS", False):
        warnings.append(
            f"PRECHECK_ALLOW_TEST_BYPASS=true is ignored because this stack is production-like ({why}), "
            "so identity verification stays enforced; set PRECHECK_ALLOW_TEST_BYPASS=false to clear this warning."
        )
    if getattr(settings, "E2E_SEED_ENABLED", False):
        warnings.append(
            f"E2E_SEED_ENABLED=true is ignored because this stack is production-like ({why}); "
            "set E2E_SEED_ENABLED=false to clear this warning."
        )
    return warnings
