"""Identity matching engine readiness: DeepFace (Facenet512) or the weak MediaPipe fallback.

Prod's OpenCV 5 ships no cv2/data/*.xml, so DeepFace's "opencv" detector raised on every call and identity
checks silently matched with MediaPipe landmarks, under which strangers passed. These tests pin the probe
that reports this (``/api/health`` and the boot log) and the ERROR lines on the fallback path. Nothing here
downloads weights or imports tensorflow: the probe only stats files, and the DeepFace class is faked.
"""
import logging
import os

import cv2
import numpy as np
import pytest

import src.app.detection.face_verification as face_verification
import src.app.main as app_main
from src.app.core.config import get_settings
from src.app.detection import haar_cascade
from src.app.services import proctoring_readiness
from src.app.services.proctoring_readiness import identity_matching_status

CASCADES = (haar_cascade.FRONTAL_FACE_CASCADE_FILENAME, haar_cascade.EYE_CASCADE_FILENAME)


@pytest.fixture()
def matching_env(monkeypatch, tmp_path):
    """Everything DeepFace needs, in tmp dirs: package 'installed', both cascades, a dummy weights file."""
    data_dir = tmp_path / "cv2-data"
    data_dir.mkdir()
    for name in CASCADES:
        (data_dir / name).write_bytes((haar_cascade.VENDORED_FRONTAL_FACE_CASCADE.parent / name).read_bytes())
    home = tmp_path / "deepface-home"
    weights = home / ".deepface" / "weights" / "facenet512_weights.h5"
    weights.parent.mkdir(parents=True)
    weights.write_bytes(b"dummy weights")
    monkeypatch.setattr(proctoring_readiness, "_deepface_installed", lambda: True)
    monkeypatch.setattr(proctoring_readiness, "_cv2_data_dir", lambda: str(data_dir))
    monkeypatch.setenv("DEEPFACE_HOME", str(home))
    monkeypatch.delenv("DEEPFACE_MODEL", raising=False)  # default model: Facenet512
    monkeypatch.setattr(get_settings(), "PROCTORING_INFERENCE_MODE", "local")  # /api/health: no broker ping
    return {"data_dir": data_dir, "home": home, "weights": weights}


# --------------------------------------------------------------------------- probe


def test_identity_matching_is_deepface_when_everything_is_present(matching_env):
    assert identity_matching_status() == {"engine": "deepface", "reason": None}


@pytest.mark.parametrize("missing", CASCADES)
def test_identity_matching_falls_back_when_a_cascade_is_missing(matching_env, missing):
    (matching_env["data_dir"] / missing).unlink()
    status = identity_matching_status()
    assert status["engine"] == "fallback"
    assert missing in status["reason"] and str(matching_env["data_dir"]) in status["reason"]


def test_identity_matching_falls_back_when_weights_are_missing(matching_env):
    matching_env["weights"].unlink()
    status = identity_matching_status()
    assert status["engine"] == "fallback"
    assert "Facenet512 weights" in status["reason"] and str(matching_env["weights"]) in status["reason"]


def test_identity_matching_falls_back_when_deepface_is_not_installed(matching_env, monkeypatch):
    monkeypatch.setattr(proctoring_readiness, "_deepface_installed", lambda: False)
    status = identity_matching_status()
    assert status["engine"] == "fallback"
    assert "deepface" in status["reason"]


def test_identity_matching_weights_default_to_home_without_deepface_home(matching_env, monkeypatch, tmp_path):
    monkeypatch.delenv("DEEPFACE_HOME")
    monkeypatch.setenv("HOME", str(matching_env["home"]))
    assert identity_matching_status()["engine"] == "deepface"
    monkeypatch.setenv("HOME", str(tmp_path / "empty-home"))
    assert identity_matching_status()["engine"] == "fallback"


def test_identity_matching_probe_never_raises(matching_env, monkeypatch):
    def _boom():
        raise RuntimeError("cv2 exploded")

    monkeypatch.setattr(proctoring_readiness, "_cv2_data_dir", _boom)
    status = identity_matching_status()
    assert status["engine"] == "fallback" and "RuntimeError" in status["reason"]


def test_probe_looks_where_deepface_looks(monkeypatch, tmp_path):
    # deepface/models/face_detection/OpenCv.py (__get_opencv_path) and deepface/commons/folder_utils.py
    # (get_deepface_home). Neither module imports tensorflow.
    assert proctoring_readiness._cv2_data_dir() == os.path.join(os.path.dirname(cv2.__file__), "data")
    opencv_detector = pytest.importorskip("deepface.models.face_detection.OpenCv")
    folder_utils = pytest.importorskip("deepface.commons.folder_utils")
    assert proctoring_readiness._cv2_data_dir() == opencv_detector.OpenCvClient._OpenCvClient__get_opencv_path(None)
    monkeypatch.setenv("DEEPFACE_HOME", str(tmp_path))
    assert proctoring_readiness._deepface_home() == folder_utils.get_deepface_home()
    monkeypatch.delenv("DEEPFACE_HOME")
    assert proctoring_readiness._deepface_home() == folder_utils.get_deepface_home()


# --------------------------------------------------------------------------- /api/health


def test_health_reports_deepface_engine(client, matching_env):
    resp = client.get("/api/health")
    assert resp.status_code == 200
    assert resp.json()["identity_matching"] == {"engine": "deepface"}


def test_health_reports_fallback_engine_without_failing_or_leaking_paths(client, matching_env):
    matching_env["weights"].unlink()
    resp = client.get("/api/health")
    assert resp.status_code == 200
    body = resp.json()
    assert body["status"] == "ok"
    assert body["identity_matching"] == {"engine": "fallback"}
    assert str(matching_env["home"]) not in resp.text


# --------------------------------------------------------------------------- boot log


def test_startup_logs_info_when_deepface_is_ready(matching_env, caplog):
    with caplog.at_level(logging.INFO, logger="syra"):
        app_main._log_identity_matching_status()
    messages = [(r.levelno, r.getMessage()) for r in caplog.records]
    assert (logging.INFO, "Identity matching engine: DeepFace (Facenet512)") in messages
    assert not [m for level, m in messages if level >= logging.ERROR]


def test_startup_logs_error_on_every_boot_when_matching_falls_back(matching_env, monkeypatch, caplog, tmp_path):
    (matching_env["data_dir"] / haar_cascade.EYE_CASCADE_FILENAME).unlink()
    monkeypatch.setenv("SYRA_STARTUP_INIT_MARKER", str(tmp_path / "init.done"))
    monkeypatch.setenv("SYRA_STARTUP_INIT_LOCK", str(tmp_path / "init.lock"))
    for marker_present in (False, True):
        # The marker exists on the second boot (restart): the error must still be logged.
        caplog.clear()
        with caplog.at_level(logging.INFO, logger="syra"):
            app_main._run_startup_initialization_once_per_container(is_test_env=True)
        errors = [r.getMessage() for r in caplog.records if r.levelno == logging.ERROR]
        assert any(
            m.startswith("Identity matching is using the weak fallback (")
            and "haarcascade_eye.xml" in m
            and m.endswith("): different people can pass the identity check")
            for m in errors
        ), marker_present


def test_startup_identity_matching_log_never_raises(monkeypatch):
    def _boom():
        raise RuntimeError("probe exploded")

    monkeypatch.setattr(app_main, "identity_matching_status", _boom)
    app_main._log_identity_matching_status()


# --------------------------------------------------------------------------- fallback ERROR lines


class _FailingDeepFace:
    @staticmethod
    def represent(**_kwargs):
        raise ValueError("Confirm that opencv is installed on your environment!")


def test_detected_signature_logs_error_when_deepface_falls_back(monkeypatch, caplog):
    monkeypatch.setattr(face_verification, "_get_deepface_class", lambda: _FailingDeepFace)
    monkeypatch.setattr(face_verification, "_embedding_via_landmarks", lambda _frame: [0.0] * 120)
    with caplog.at_level(logging.WARNING):
        vec = face_verification.compute_face_signature_detected(np.zeros((64, 64, 3), dtype=np.uint8))
    assert vec == [0.0] * 120  # the fallback is kept
    errors = [r.getMessage() for r in caplog.records if r.levelno == logging.ERROR]
    assert any("DeepFace with detection failed" in m and "falling back to MediaPipe landmark" in m for m in errors)


def test_embedding_via_deepface_logs_error_once_when_it_falls_back(monkeypatch, caplog):
    monkeypatch.setattr(face_verification, "_get_deepface_class", lambda: _FailingDeepFace)
    monkeypatch.setattr(face_verification, "_deepface_warned", False)
    frame = np.zeros((64, 64, 3), dtype=np.uint8)
    with caplog.at_level(logging.WARNING):
        assert face_verification._embedding_via_deepface(frame, detector_backend="opencv") is None
        assert face_verification._embedding_via_deepface(frame, detector_backend="opencv") is None
    errors = [r.getMessage() for r in caplog.records if r.levelno == logging.ERROR]
    assert len(errors) == 1  # once per process: this path runs on every live proctoring frame
    assert "DeepFace represent() failed" in errors[0] and "falling back to MediaPipe landmark" in errors[0]


# --------------------------------------------------------------------------- DEEPFACE_MODEL override


@pytest.mark.parametrize("model", [None, "Facenet512"])
def test_identity_matching_is_deepface_with_the_default_model(matching_env, monkeypatch, model):
    if model is None:
        monkeypatch.delenv("DEEPFACE_MODEL", raising=False)
    else:
        monkeypatch.setenv("DEEPFACE_MODEL", model)
    assert identity_matching_status() == {"engine": "deepface", "reason": None}


@pytest.mark.parametrize("model", ["ArcFace", "Facenet", "facenet512", ""])
def test_identity_matching_falls_back_when_deepface_model_is_overridden(matching_env, monkeypatch, model):
    # face_verification honours DEEPFACE_MODEL; the probe only knows Facenet512's weights, and the precheck
    # labels any non-512-D signature "mediapipe" (e.g. Facenet is 128-D), so "deepface" would mislead.
    monkeypatch.setenv("DEEPFACE_MODEL", model)
    status = identity_matching_status()
    assert status["engine"] == "fallback"
    assert f"DEEPFACE_MODEL={model!r}" in status["reason"] and "Facenet512" in status["reason"]


def test_probe_uses_the_same_model_default_as_face_verification():
    assert face_verification._deepface_model_name == os.environ.get("DEEPFACE_MODEL", "Facenet512")
    assert proctoring_readiness._SUPPORTED_DEEPFACE_MODEL == "Facenet512"
