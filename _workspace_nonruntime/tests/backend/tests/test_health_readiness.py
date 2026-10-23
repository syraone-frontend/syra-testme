import logging

import pytest
from fastapi import HTTPException

import src.app.main as app_main
from src.app.core.celery_app import celery_app
from src.app.core.config import get_settings
from src.app.modules.proctoring import routes_public
from src.app.services import proctoring_readiness
from src.app.services.proctoring_readiness import video_storage_status

SECRET_TOKEN = "vimeo-secret-token-value"
SECRET_KEY = "supabase-secret-key-value"


@pytest.fixture(autouse=True)
def _hermetic_inference(monkeypatch):
    """Pin the inference mode to local and keep every test off the real Celery broker.

    A test that opts into celery mode must replace ``control.ping`` / ``control.inspect`` with fakes
    (``_patch_celery``). If any test reaches the real ones, this fixture fails it at teardown, even when
    the production code swallowed the error.
    """
    reached_real_broker = []

    def _real_ping(*args, **kwargs):
        reached_real_broker.append("ping")
        raise RuntimeError("test reached the real celery broker")

    def _real_inspect(*args, **kwargs):
        reached_real_broker.append("inspect")
        raise RuntimeError("test reached the real celery broker")

    monkeypatch.setattr(get_settings(), "PROCTORING_INFERENCE_MODE", "local")
    monkeypatch.setattr(celery_app.control, "ping", _real_ping)
    monkeypatch.setattr(celery_app.control, "inspect", _real_inspect)
    proctoring_readiness.clear_inference_status_cache()
    yield
    proctoring_readiness.clear_inference_status_cache()
    assert reached_real_broker == []


def _set_storage(monkeypatch, *, provider, vimeo_token="", supabase=False):
    settings = get_settings()
    monkeypatch.setattr(settings, "PROCTORING_VIDEO_STORAGE_PROVIDER", provider)
    monkeypatch.setattr(settings, "VIMEO_ACCESS_TOKEN", vimeo_token)
    monkeypatch.setattr(settings, "SUPABASE_URL", "https://example.supabase.co" if supabase else "")
    monkeypatch.setattr(settings, "SUPABASE_SECRET_KEY", SECRET_KEY if supabase else "")
    monkeypatch.setattr(settings, "SUPABASE_STORAGE_BUCKET", "bucket" if supabase else "")


def _set_inference(monkeypatch, mode, queue="proctoring-inference"):
    settings = get_settings()
    monkeypatch.setattr(settings, "PROCTORING_INFERENCE_MODE", mode)
    monkeypatch.setattr(settings, "PROCTORING_INFERENCE_QUEUE", queue)


class _FakeInspect:
    def __init__(self, queues):
        self._queues = queues

    def active_queues(self):
        return self._queues


def _patch_celery(monkeypatch, *, ping, queues=None):
    calls = {"ping": 0}

    def _ping(*args, **kwargs):
        calls["ping"] += 1
        calls["ping_kwargs"] = kwargs
        return ping

    monkeypatch.setattr(celery_app.control, "ping", _ping)
    monkeypatch.setattr(celery_app.control, "inspect", lambda *a, **k: _FakeInspect(queues))
    return calls


def test_health_reports_unconfigured_vimeo_without_failing(client, monkeypatch):
    _set_storage(monkeypatch, provider="vimeo", vimeo_token="")
    resp = client.get("/api/health")
    assert resp.status_code == 200
    body = resp.json()
    assert body["status"] == "ok"
    assert body["video_storage"] == {"provider": "vimeo", "configured": False}


def test_health_reports_configured_vimeo(client, monkeypatch):
    _set_storage(monkeypatch, provider="vimeo", vimeo_token=SECRET_TOKEN)
    resp = client.get("/api/health")
    assert resp.status_code == 200
    assert resp.json()["video_storage"] == {"provider": "vimeo", "configured": True}
    assert SECRET_TOKEN not in resp.text
    assert SECRET_TOKEN not in str(video_storage_status())


def test_health_reports_unconfigured_supabase(client, monkeypatch):
    _set_storage(monkeypatch, provider="supabase", supabase=False)
    resp = client.get("/api/health")
    assert resp.status_code == 200
    assert resp.json()["video_storage"] == {"provider": "supabase", "configured": False}


def test_health_db_contract_unchanged(client):
    resp = client.get("/api/health/db")
    assert resp.status_code == 200
    assert resp.json() == {"status": "ok"}


@pytest.mark.parametrize(
    "provider,vimeo_token,supabase",
    [
        ("vimeo", "", False),
        ("vimeo", "x", False),
        ("supabase", "", False),
        ("supabase", "", True),
        ("bogus", "x", True),
    ],
)
def test_video_storage_status_matches_upload_gate(monkeypatch, provider, vimeo_token, supabase):
    _set_storage(monkeypatch, provider=provider, vimeo_token=vimeo_token, supabase=supabase)
    try:
        routes_public._video_storage_provider()
        gate_accepts = True
    except HTTPException:
        gate_accepts = False
    status = video_storage_status()
    assert status["configured"] is gate_accepts
    assert status["provider"] == provider
    assert (status["reason"] is None) is gate_accepts
    assert set(status) == {"provider", "configured", "reason"}


def test_video_storage_status_never_leaks_secrets(monkeypatch):
    _set_storage(monkeypatch, provider="supabase", supabase=True)
    assert SECRET_KEY not in str(video_storage_status())


def test_startup_logs_error_for_unusable_video_storage(monkeypatch, caplog, tmp_path):
    _set_storage(monkeypatch, provider="vimeo", vimeo_token="")
    monkeypatch.setenv("SYRA_STARTUP_INIT_MARKER", str(tmp_path / "init.done"))
    monkeypatch.setenv("SYRA_STARTUP_INIT_LOCK", str(tmp_path / "init.lock"))
    for marker_present in (False, True):
        # The marker exists on the second boot (restart): the error must still be logged.
        caplog.clear()
        with caplog.at_level(logging.INFO, logger="syra"):
            app_main._run_startup_initialization_once_per_container(is_test_env=True)
        errors = [r.getMessage() for r in caplog.records if r.levelno == logging.ERROR]
        assert any("VIMEO_ACCESS_TOKEN" in m for m in errors), marker_present


def test_startup_is_quiet_when_storage_is_usable(monkeypatch, caplog):
    _set_storage(monkeypatch, provider="vimeo", vimeo_token=SECRET_TOKEN)
    caplog.clear()
    with caplog.at_level(logging.INFO, logger="syra"):
        app_main._log_proctoring_readiness()
    assert not [r for r in caplog.records if "video storage" in r.getMessage().lower()]
    assert SECRET_TOKEN not in caplog.text


def test_startup_logs_error_when_no_inference_worker_answers(monkeypatch, caplog):
    _set_storage(monkeypatch, provider="vimeo", vimeo_token=SECRET_TOKEN)
    _set_inference(monkeypatch, "celery")
    _patch_celery(monkeypatch, ping=[])
    caplog.clear()
    with caplog.at_level(logging.INFO, logger="syra"):
        app_main._log_proctoring_readiness()
    errors = [r.getMessage() for r in caplog.records if r.levelno == logging.ERROR]
    assert any("inference worker" in m.lower() for m in errors)


def test_startup_never_raises_when_ping_blows_up(monkeypatch):
    _set_inference(monkeypatch, "celery")

    def _boom(*args, **kwargs):
        raise RuntimeError("broker down")

    monkeypatch.setattr(celery_app.control, "ping", _boom)
    app_main._log_proctoring_readiness()


def test_health_reports_inference_worker_unavailable_without_failing(client, monkeypatch):
    _set_inference(monkeypatch, "celery")
    calls = _patch_celery(monkeypatch, ping=[])
    resp = client.get("/api/health")
    assert resp.status_code == 200
    body = resp.json()
    assert body["status"] == "ok"
    assert body["inference_worker"]["mode"] == "celery"
    assert body["inference_worker"]["available"] is False
    assert body["inference_worker"]["checked_at"]
    assert calls["ping_kwargs"]["timeout"] <= 2


def test_inference_worker_available_only_when_it_serves_the_inference_queue(monkeypatch):
    _set_inference(monkeypatch, "celery", queue="proctoring-inference")
    batch_only = {"w-batch@h": [{"name": "proctoring-batch"}]}
    _patch_celery(monkeypatch, ping=[{"w-batch@h": {"ok": "pong"}}], queues=batch_only)
    assert proctoring_readiness.inference_worker_status()["available"] is False

    proctoring_readiness.clear_inference_status_cache()
    both = {**batch_only, "w-inf@h": [{"name": "proctoring-inference"}]}
    _patch_celery(
        monkeypatch,
        ping=[{"w-batch@h": {"ok": "pong"}}, {"w-inf@h": {"ok": "pong"}}],
        queues=both,
    )
    assert proctoring_readiness.inference_worker_status()["available"] is True


def test_inference_worker_status_is_none_in_local_mode(client, monkeypatch):
    _set_inference(monkeypatch, "local")
    calls = _patch_celery(monkeypatch, ping=[])
    resp = client.get("/api/health")
    assert resp.status_code == 200
    assert resp.json()["inference_worker"]["mode"] == "local"
    assert resp.json()["inference_worker"]["available"] is None
    assert calls["ping"] == 0


def test_inference_status_is_cached(monkeypatch):
    _set_inference(monkeypatch, "celery")
    calls = _patch_celery(monkeypatch, ping=[])
    first = proctoring_readiness.inference_worker_status()
    second = proctoring_readiness.inference_worker_status()
    assert calls["ping"] == 1
    assert second == first

    later = proctoring_readiness._now() + 31
    monkeypatch.setattr(proctoring_readiness, "_now", lambda: later)
    proctoring_readiness.inference_worker_status()
    assert calls["ping"] == 2


class _FakeClockThread:
    """Runs the probe inline; the fake clock decides whether it 'finished' within join()."""

    elapsed = 0.0

    def __init__(self, target, **_kwargs):
        self._target = target
        self._join_timeout = None

    def start(self):
        self._target()

    def join(self, timeout=None):
        self._join_timeout = timeout

    def is_alive(self):
        return type(self).elapsed > self._join_timeout


def _slow_inspect_setup(monkeypatch, inspect_seconds):
    _set_inference(monkeypatch, "celery", queue="proctoring-inference")
    _FakeClockThread.elapsed = 0.0
    monkeypatch.setattr(proctoring_readiness.threading, "Thread", _FakeClockThread)

    class _SlowInspect:
        def active_queues(self):
            # ping already took its full 2 s; the inspect reply takes inspect_seconds on top.
            _FakeClockThread.elapsed = 2 + inspect_seconds
            return {"w@h": [{"name": "proctoring-inference"}]}

    monkeypatch.setattr(celery_app.control, "ping", lambda *a, **k: [{"w@h": {"ok": "pong"}}])
    monkeypatch.setattr(celery_app.control, "inspect", lambda *a, **k: _SlowInspect())


def test_deadline_covers_ping_and_inspect_budgets():
    assert proctoring_readiness._PING_DEADLINE_SECONDS >= 6
    assert proctoring_readiness._PING_DEADLINE_SECONDS >= 2 * proctoring_readiness._PING_TIMEOUT_SECONDS + 2


def test_slow_inspect_within_deadline_still_gives_the_right_answer(monkeypatch):
    # 2 s ping + 3 s inspect = 5 s: past the old 4 s deadline, inside the current one.
    _slow_inspect_setup(monkeypatch, inspect_seconds=3)
    assert proctoring_readiness.inference_worker_status()["available"] is True


def test_probe_that_never_returns_is_unknown_not_unavailable(monkeypatch, caplog):
    _slow_inspect_setup(monkeypatch, inspect_seconds=10**6)
    assert proctoring_readiness.inference_worker_status()["available"] is None
    proctoring_readiness.clear_inference_status_cache()
    caplog.clear()
    with caplog.at_level(logging.INFO, logger="syra"):
        app_main._log_proctoring_readiness()
    assert not [r for r in caplog.records if r.levelno == logging.ERROR and "inference worker" in r.getMessage().lower()]


def test_inference_status_survives_a_failing_ping(monkeypatch):
    _set_inference(monkeypatch, "celery")

    def _boom(*args, **kwargs):
        raise RuntimeError("broker down")

    monkeypatch.setattr(celery_app.control, "ping", _boom)
    status = proctoring_readiness.inference_worker_status()
    assert status["mode"] == "celery"
    assert status["available"] is False
