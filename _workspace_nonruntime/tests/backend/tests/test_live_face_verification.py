"""Live proctoring face verification never runs DeepFace per frame.

The browser sends a frame every 750 ms to one shared inference worker (Celery, concurrency 1), and DeepFace
costs ~0.8 s of CPU per frame. Live checks therefore compare MediaPipe landmarks (or a Haar crop) with the
baseline the precheck stored. A 512-D DeepFace baseline disables live verification for the session with one
WARNING instead of running DeepFace or raising a dimension-mismatch alert on every frame. No weights, no
tensorflow: the DeepFace entry points are replaced with functions that fail the test if called.
"""
import logging
from types import SimpleNamespace

import numpy as np
import pytest

import src.app.detection.face_verification as face_verification
from src.app.detection.face_verification import FaceVerifier

FRAME = np.zeros((48, 48, 3), dtype=np.uint8)
DISABLED_MSG = "Live face verification disabled for this session"


def _landmarks(seed: int):
    rng = np.random.default_rng(seed)
    return [SimpleNamespace(x=float(x), y=float(y), z=float(z)) for x, y, z in rng.random((478, 3))]


@pytest.fixture(autouse=True)
def no_deepface(monkeypatch):
    def _fail(*_args, **_kwargs):
        raise AssertionError("DeepFace must not run on live frames")

    class _FailingDeepFace:
        represent = staticmethod(_fail)

    monkeypatch.setattr(face_verification, "_get_deepface_class", lambda: _FailingDeepFace)
    monkeypatch.setattr(face_verification, "_embedding_via_deepface", _fail)


def _disabled_warnings(caplog):
    return [r for r in caplog.records if r.levelno == logging.WARNING and DISABLED_MSG in r.getMessage()]


def test_deepface_baseline_disables_live_verification_with_one_warning(caplog):
    with caplog.at_level(logging.INFO):
        verifier = FaceVerifier(baseline=[1.0] + [0.0] * 511, threshold=0.18, enabled=True)
        results = [verifier.process_ndarray(FRAME) for _ in range(3)]
        results += [verifier.process_landmarks(_landmarks(1), frame=FRAME) for _ in range(3)]
        results.append(verifier.process_landmarks(None, frame=FRAME))

    assert verifier.enabled is False
    assert results == [None] * 7  # no DeepFace, no per-frame dimension-mismatch alert
    assert len(_disabled_warnings(caplog)) == 1


def test_deepface_baseline_on_a_session_with_verification_off_logs_nothing(caplog):
    with caplog.at_level(logging.INFO):
        verifier = FaceVerifier(baseline=[1.0] + [0.0] * 511, enabled=False)
    assert verifier.enabled is False
    assert _disabled_warnings(caplog) == []


def test_landmark_baseline_still_verifies_live_frames_without_deepface(caplog):
    same = _landmarks(1)
    baseline = face_verification._landmark_vector(same).tolist()
    assert len(baseline) == 120
    with caplog.at_level(logging.INFO):
        verifier = FaceVerifier(baseline=baseline, threshold=0.18, enabled=True)
    assert verifier.enabled is True and verifier.method == "landmark" and verifier.threshold == 0.18
    assert _disabled_warnings(caplog) == []

    assert verifier.process_landmarks(same, frame=FRAME) is None  # same face: no alert
    other = _landmarks(2)
    assert verifier.process_landmarks(other, frame=FRAME) is None  # first mismatch is debounced
    alert = verifier.process_landmarks(other, frame=FRAME)
    assert alert["event_type"] == "FACE_MISMATCH" and alert["meta"]["method"] == "landmark"


def test_haar_baseline_keeps_its_threshold_floor_and_method():
    verifier = FaceVerifier(baseline=[1.0] + [0.0] * 4095, threshold=0.1, enabled=True)
    assert verifier.enabled is True and verifier.method == "haar" and verifier.threshold == 0.18
