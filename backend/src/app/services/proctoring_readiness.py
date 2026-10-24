"""Readiness probes for the proctoring pipeline, reported by ``GET /api/health`` and logged at startup.

Every probe is best effort and never raises: a broken probe must not turn a health check into an outage.
"""

from __future__ import annotations

import importlib.util
import logging
import os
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


# DeepFace 0.0.100 looks these up itself: the cascades in ``os.path.dirname(cv2.__file__)/data``
# (deepface/models/face_detection/OpenCv.py) and the weights in ``$DEEPFACE_HOME/.deepface/weights``, where
# DEEPFACE_HOME defaults to ``~`` (deepface/commons/folder_utils.py, weight_utils.py).
_DEEPFACE_CASCADES = ("haarcascade_frontalface_default.xml", "haarcascade_eye.xml")
_FACENET512_WEIGHTS = os.path.join(".deepface", "weights", "facenet512_weights.h5")
_SUPPORTED_DEEPFACE_MODEL = "Facenet512"


def _deepface_installed() -> bool:
    return importlib.util.find_spec("deepface") is not None


def _cv2_data_dir() -> str:
    import cv2

    return os.path.join(os.path.dirname(cv2.__file__), "data")


def _deepface_home() -> str:
    return os.getenv("DEEPFACE_HOME", os.path.expanduser("~"))


def identity_matching_status() -> dict:
    """Which engine identity checks will match faces with: ``{"engine": "deepface" | "fallback", "reason"}``.

    "deepface" (Facenet512) needs the package, both Haar cascades in cv2's data dir (OpenCV 5 wheels ship
    none; the Docker image copies the vendored ones in) and the Facenet512 weights already on disk. Anything
    missing means ``detection.face_verification`` falls back to MediaPipe landmarks, which cannot tell
    different people apart; ``reason`` says what is missing. Cheap on purpose (no tensorflow/deepface
    import, a few stat calls), so it is not cached.

    A ``DEEPFACE_MODEL`` override (read by ``detection.face_verification``) other than Facenet512 reports
    "fallback": deepface keeps each model's weights file name in that model's own module, the image bakes
    only Facenet512, and the precheck treats any non-512-D signature as MediaPipe (threshold, mode).
    """
    try:
        if not _deepface_installed():
            return {"engine": "fallback", "reason": "the deepface package is not installed"}
        model = os.environ.get("DEEPFACE_MODEL", _SUPPORTED_DEEPFACE_MODEL)  # same default as face_verification
        if model != _SUPPORTED_DEEPFACE_MODEL:
            return {
                "engine": "fallback",
                "reason": (
                    f"DEEPFACE_MODEL={model!r} is not {_SUPPORTED_DEEPFACE_MODEL}, the only model the image "
                    "bakes and the identity check is tuned for"
                ),
            }
        data_dir = _cv2_data_dir()
        missing = [name for name in _DEEPFACE_CASCADES if not os.path.isfile(os.path.join(data_dir, name))]
        if missing:
            return {"engine": "fallback", "reason": f"{', '.join(missing)} missing from {data_dir}"}
        weights = os.path.join(_deepface_home(), _FACENET512_WEIGHTS)
        if not os.path.isfile(weights):
            return {"engine": "fallback", "reason": f"Facenet512 weights missing at {weights}"}
        return {"engine": "deepface", "reason": None}
    except Exception as exc:
        logger.warning("Identity matching readiness probe failed: %s", exc)
        return {"engine": "fallback", "reason": f"readiness probe failed ({type(exc).__name__})"}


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
