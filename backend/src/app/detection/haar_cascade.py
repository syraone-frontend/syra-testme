"""Shared loader for OpenCV's Haar frontal-face cascade.

OpenCV 5 wheels no longer ship ``cv2/data/*.xml`` (and the plain ``opencv-python``
5 wheel may not expose ``cv2.CascadeClassifier`` at all; it moved to contrib), so
``cv2.CascadeClassifier(cv2.data.haarcascades + "...")`` silently builds an EMPTY
classifier whose ``detectMultiScale`` raises ``cv2.error (-215) !empty()``.

The cascade is therefore vendored next to this module in ``data/`` (unchanged
from the opencv-python 4.x wheel; the Intel License Agreement header that its
redistribution terms require is kept inside the XML). ``cv2.data`` is only a
fallback for when the vendored file is missing.
"""

from __future__ import annotations

import logging
from pathlib import Path
from typing import Any, Iterable, NamedTuple

import cv2

logger = logging.getLogger(__name__)

FRONTAL_FACE_CASCADE_FILENAME = "haarcascade_frontalface_default.xml"
VENDORED_FRONTAL_FACE_CASCADE = Path(__file__).resolve().parent / "data" / FRONTAL_FACE_CASCADE_FILENAME
# Not used by this module: DeepFace's "opencv" detector needs it (with the frontal one) in cv2/data,
# where the Docker image copies both (backend/Dockerfile).
EYE_CASCADE_FILENAME = "haarcascade_eye.xml"
VENDORED_EYE_CASCADE = Path(__file__).resolve().parent / "data" / EYE_CASCADE_FILENAME


class FaceDetectorUnavailable(RuntimeError):
    """The Haar face detector cannot run (cascade missing/empty, or OpenCV failed)."""


class LoadedCascade(NamedTuple):
    classifier: Any | None  # cv2.CascadeClassifier, or None when nothing usable was found
    source: Path | None


def frontal_face_cascade_candidates() -> list[Path]:
    """Vendored file first; the cv2.data copy (OpenCV < 5 wheels) only as a fallback."""
    candidates = [VENDORED_FRONTAL_FACE_CASCADE]
    cv2_data_dir = getattr(getattr(cv2, "data", None), "haarcascades", None)
    if cv2_data_dir:
        candidates.append(Path(cv2_data_dir) / FRONTAL_FACE_CASCADE_FILENAME)
    return candidates


def load_frontal_face_cascade(candidates: Iterable[Path] | None = None) -> LoadedCascade:
    """Build a NEW classifier from the first loadable candidate. Never raises.

    A new instance per call on purpose: OpenCV cascades are not safe to share
    across threads, so each module keeps its own instance as it did before.
    """
    classifier_cls = getattr(cv2, "CascadeClassifier", None)
    if classifier_cls is None:
        logger.warning("cv2.CascadeClassifier is not available in OpenCV %s", getattr(cv2, "__version__", "?"))
        return LoadedCascade(None, None)
    paths = frontal_face_cascade_candidates() if candidates is None else [Path(p) for p in candidates]
    for path in paths:
        if not path.is_file():
            continue
        try:
            classifier = classifier_cls(str(path))
        except Exception:  # cv2.error for a corrupt or unreadable file
            logger.warning("Haar cascade at %s could not be loaded", path, exc_info=True)
            continue
        if not classifier.empty():
            return LoadedCascade(classifier, path)
        logger.warning("Haar cascade at %s loaded empty", path)
    return LoadedCascade(None, None)
