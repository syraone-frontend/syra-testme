"""Readiness probes for the proctoring pipeline, reported by ``GET /api/health`` and logged at startup.

Both probes are best effort and never raise: a broken probe must not turn a health check into an outage.
"""

from __future__ import annotations

import logging
import threading
import time
from datetime import datetime, timezone

from ..core.config import get_settings

logger = logging.getLogger(__name__)

# How long each Celery broadcast waits for replies, and how long a result is reused.
_PING_TIMEOUT_SECONDS = 2
_CACHE_TTL_SECONDS = 30
# Hard deadline for the whole probe, so an unreachable broker cannot hold up a request or the boot. Budget:
# `control.ping` with no destination always waits the full _PING_TIMEOUT_SECONDS (kombu only sets a reply
# limit when a destination is given), and `inspect().active_queues()` waits its full timeout unless every
# named worker has replied. That is 2 s + 2 s, plus two broker connections and the reply handling, so the
# deadline must stay well above the sum of the two timeouts or a slow-but-fine reply reads as a failure.
_PING_DEADLINE_SECONDS = 8

_cache_lock = threading.Lock()
_cached: dict | None = None
_cached_at: float = 0.0


def _now() -> float:
    return time.monotonic()


def video_storage_status() -> dict:
    """Whether recording uploads can work: ``{"provider", "configured", "reason"}``.

    Applies the same predicates as the upload gate (``proctoring.routes_public._video_storage_provider``)
    to the effective provider. ``reason`` names the missing settings, never their values.
    """
    from .supabase_storage import supabase_video_storage_enabled
    from .vimeo_media import vimeo_video_storage_enabled

    provider = get_settings().PROCTORING_VIDEO_STORAGE_PROVIDER
    if provider == "vimeo":
        configured = vimeo_video_storage_enabled()
        reason = None if configured else "VIMEO_ACCESS_TOKEN is empty"
    elif provider == "supabase":
        configured = supabase_video_storage_enabled()
        reason = None if configured else "SUPABASE_URL / SUPABASE_SECRET_KEY / SUPABASE_STORAGE_BUCKET are not all set"
    else:
        configured = False
        reason = f"unsupported provider '{provider}'"
    return {"provider": provider, "configured": bool(configured), "reason": reason}


def _workers_serving_queue(queue: str) -> bool | None:
    """True/False when the live workers' queues are known, None when no worker answered the question."""
    from ..core.celery_app import celery_app

    replies = celery_app.control.ping(timeout=_PING_TIMEOUT_SECONDS) or []
    names = [name for reply in replies for name in reply]
    if not names:
        return False
    queues = celery_app.control.inspect(destination=names, timeout=_PING_TIMEOUT_SECONDS).active_queues()
    if not queues:
        return None
    return any(
        str(entry.get("name")) == queue
        for worker_queues in queues.values()
        for entry in (worker_queues or [])
    )


def _probe_inference_workers(queue: str) -> bool | None:
    """False: the ping came back empty (or the broker call failed). None: unknown (deadline hit)."""
    outcome: dict = {}

    def _run() -> None:
        try:
            outcome["value"] = _workers_serving_queue(queue)
        except Exception as exc:
            logger.warning("Inference worker ping failed: %s", exc)
            outcome["value"] = False

    thread = threading.Thread(target=_run, name="inference-worker-ping", daemon=True)
    thread.start()
    thread.join(_PING_DEADLINE_SECONDS)
    if thread.is_alive():
        logger.warning("Inference worker probe did not finish within %ss", _PING_DEADLINE_SECONDS)
        return None
    return outcome.get("value", False)


def inference_worker_status() -> dict:
    """``{"mode", "available", "checked_at"}``.

    ``available`` is only computed in celery mode (a ping on the broker, filtered to workers consuming the
    inference queue, cached for ~30 s); in any other mode it is None. It is also None (unknown) when workers
    answered but their queues could not be read, or when the probe hit its deadline. Only an empty ping or a
    failing broker call gives False.
    """
    global _cached, _cached_at
    settings = get_settings()
    mode = settings.PROCTORING_INFERENCE_MODE
    if mode != "celery":
        return {"mode": mode, "available": None, "checked_at": datetime.now(timezone.utc).isoformat()}

    with _cache_lock:
        if _cached is not None and _now() - _cached_at < _CACHE_TTL_SECONDS:
            return dict(_cached)
        available = _probe_inference_workers(settings.PROCTORING_INFERENCE_QUEUE)
        _cached = {"mode": mode, "available": available, "checked_at": datetime.now(timezone.utc).isoformat()}
        _cached_at = _now()
        return dict(_cached)


def clear_inference_status_cache() -> None:
    global _cached, _cached_at
    with _cache_lock:
        _cached = None
        _cached_at = 0.0
