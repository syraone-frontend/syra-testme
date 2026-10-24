import logging

from limits import parse_many
from slowapi import Limiter

from ..utils.request_ip import get_request_ip, trusted_proxy_networks
from .config import get_settings

logger = logging.getLogger(__name__)


def _rate_limit_key(request) -> str:
    # The one place that decides the rate-limit key (client identity) for every limited route.
    return get_request_ip(request) or "unknown"


def build_limiter(storage_uri: str) -> Limiter:
    options = (
        {"socket_connect_timeout": 1, "socket_timeout": 1}
        if storage_uri.startswith(("redis://", "rediss://"))
        else {}
    )
    return Limiter(
        key_func=_rate_limit_key,
        storage_uri=storage_uri,
        storage_options=options,
        # Redis down: keep limiting per worker in memory instead of failing login with a 500.
        in_memory_fallback_enabled=True,
        # Any other limiter failure: log it and let the request through (fail open).
        swallow_errors=True,
    )


_settings = get_settings()
_storage_uri = (
    _settings.RATE_LIMIT_STORAGE_URI.strip()
    or _settings.REDIS_URL
    or _settings.CELERY_BROKER_URL
    or "memory://"
)
if _storage_uri == "memory://":
    logger.warning(
        "Rate limiter using in-memory storage — limits are per-worker, not global. "
        "Set REDIS_URL for shared rate limiting across workers."
    )
for _name in ("RATE_LIMIT_LOGIN", "RATE_LIMIT_REFRESH", "RATE_LIMIT_FORGOT"):
    try:
        parse_many(getattr(_settings, _name))
    except ValueError:
        logger.error(
            "%s=%r is not a valid rate limit string; that limit will be skipped",
            _name,
            getattr(_settings, _name),
        )
trusted_proxy_networks()  # parse TRUSTED_PROXY_CIDRS at startup: invalid entries are logged and skipped
limiter = build_limiter(_storage_uri)
