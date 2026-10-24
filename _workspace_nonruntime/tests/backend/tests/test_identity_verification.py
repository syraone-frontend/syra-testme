"""Identity check (POST /api/precheck/{id}) with the real Haar cascade and the bypass OFF.

CI runs with PRECHECK_ALLOW_TEST_BYPASS=true and (today) OpenCV 4.x, whose wheel still
ships cv2.data/*.xml. Prod's OpenCV 5 ships none, which made every identity check 500.
These tests therefore (a) switch the bypass off explicitly, (b) never stub
_largest_face_box, and (c) prove the vendored cascade is used even when cv2.data is empty.
"""
import base64
import hashlib
import logging
import uuid
from datetime import datetime, timezone
from pathlib import Path

import cv2
import numpy as np
import pytest

import src.app.api.routes.attempts as attempts_shim
import src.app.api.routes.precheck as precheck_routes
import src.app.detection.face_verification as face_verification
import src.app.main as app_main
import src.app.modules.attempts.routes_public as attempts_impl
from src.app.core.config import get_settings
from src.app.core.i18n import _load_messages, translate
from src.app.core.security import create_access_token
from src.app.detection import haar_cascade
from src.app.models import Attempt, AttemptStatus, Course, CourseStatus, Exam, ExamStatus, ExamType, Node, RoleEnum
from src.app.services.normalized_relations import set_exam_proctoring

FIXTURES_DIR = Path(__file__).resolve().parents[2] / "frontend" / "tests" / "e2e" / "fixtures"
SELFIE = FIXTURES_DIR / "ocr-selfie-grace.jpg"      # public-domain Grace Hopper portrait (Wikimedia)
ID_CARD = FIXTURES_DIR / "ocr-id-card-grace.png"    # synthetic "SYRA ID CARD" with the same face, ID A1234567
VENDORED_SHA256 = "0f7d4527844eb514d4a4948e822da90fbb16a34a0bbbbc6adc6498747a5aafb0"
VENDORED_EYE_SHA256 = "71cc64fc305a355dc60067880f6fbbd43dd155bd63ee3844661a1bda34b2fd8c"  # opencv-python 4.x wheel
UNAVAILABLE_EN = translate("identity_check_unavailable")
SUCCESS_KEYS = {
    "status", "requirements", "face_match_score", "lighting_ok", "id_verified", "all_pass", "failure_reasons",
    "ocr_available", "ocr_candidates", "manual_id_valid", "id_selfie_similarity", "id_face_ratio",
    "id_document_outline", "signature_mode", "id_number_match", "name_match", "identity_verified_by_ocr",
}


def _data_url(path: Path, mime: str) -> str:
    return f"data:{mime};base64," + base64.b64encode(path.read_bytes()).decode()


def _precheck_payload(**overrides):
    payload = {  # same shape VerifyIdentityPage.jsx:305-314 sends
        "selfie_b64": _data_url(SELFIE, "image/jpeg"),
        "id_b64": _data_url(ID_CARD, "image/png"),
        "lighting_score": 0.8,
        "mic_ok": True,
        "cam_ok": True,
        "fs_ok": True,
        "id_text": "A1234567",  # manual ID: OCR differs per env (no tesseract locally, no 'ara' on CI)
        "test_pass": False,
    }
    payload.update(overrides)
    return payload


@pytest.fixture()
def identity_env(monkeypatch, tmp_path):
    """Bypass OFF, evidence written to tmp, DeepFace off (CI would download ~90 MB of weights)."""
    monkeypatch.setattr(precheck_routes, "ALLOW_TEST_BYPASS", False)
    monkeypatch.setattr(precheck_routes.settings, "PRECHECK_ALLOW_TEST_BYPASS", False)
    monkeypatch.setattr(precheck_routes.settings, "MEDIA_STORAGE_PROVIDER", "local")
    monkeypatch.setattr(precheck_routes, "EVIDENCE_DIR", tmp_path)
    monkeypatch.setattr(face_verification, "_get_deepface_class", lambda: None)
    return tmp_path


@pytest.fixture()
def identity_attempt(db, admin_user, learner_user):
    """Admin-owned OPEN exam that requires identity (other system checks off) + an IN_PROGRESS attempt."""
    now = datetime.now(timezone.utc)
    course = Course(title="Identity Course", status=CourseStatus.DRAFT, created_by_id=admin_user.id, created_at=now, updated_at=now)
    db.add(course)
    db.flush()
    node = Node(course_id=course.id, title="Module 1", order=0, created_at=now, updated_at=now)
    db.add(node)
    db.flush()
    exam = Exam(
        node_id=node.id,
        title="Identity Exam",
        type=ExamType.MCQ,
        status=ExamStatus.OPEN,
        max_attempts=1,
        time_limit=60,
        created_by_id=admin_user.id,
        created_at=now,
        updated_at=now,
    )
    db.add(exam)
    db.flush()
    set_exam_proctoring(exam, {
        "identity_required": True,
        "camera_required": False,
        "mic_required": False,
        "fullscreen_required": False,
        "lighting_required": False,
    })
    attempt = Attempt(exam_id=exam.id, user_id=learner_user.id, status=AttemptStatus.IN_PROGRESS, started_at=now)
    db.add(attempt)
    db.commit()
    db.refresh(attempt)
    return attempt


def _reload(db, attempt):
    db.expire_all()
    return db.get(Attempt, attempt.id)


# --------------------------------------------------------------------------- cascade


def test_vendored_cascade_file_is_intact():
    path = haar_cascade.VENDORED_FRONTAL_FACE_CASCADE
    assert path.is_file()
    data = path.read_bytes()
    assert hashlib.sha256(data).hexdigest() == VENDORED_SHA256  # catches CRLF/whitespace rewrites
    assert b"Intel License Agreement" in data[:4096]  # redistribution notice stays with the file


def test_vendored_eye_cascade_file_is_intact_and_loads():
    # DeepFace's "opencv" detector needs this file in cv2/data; the Docker image copies it there.
    path = haar_cascade.VENDORED_EYE_CASCADE
    assert path.is_file()
    data = path.read_bytes()
    assert hashlib.sha256(data).hexdigest() == VENDORED_EYE_SHA256  # catches CRLF/whitespace rewrites
    assert b"Intel License Agreement" in data[:4096]
    classifier = cv2.CascadeClassifier(str(path))
    assert not classifier.empty()


def test_cascade_loader_prefers_vendored_file():
    loaded = haar_cascade.load_frontal_face_cascade()
    assert loaded.classifier is not None and not loaded.classifier.empty()
    assert loaded.source == haar_cascade.VENDORED_FRONTAL_FACE_CASCADE


def test_cascade_loader_works_when_cv2_ships_no_xml(monkeypatch, tmp_path):
    # OpenCV 5 wheels: cv2.data has no XML. Simulated here because CI installs OpenCV 4.x.
    monkeypatch.setattr(cv2.data, "haarcascades", str(tmp_path) + "/")
    loaded = haar_cascade.load_frontal_face_cascade()
    assert loaded.classifier is not None and not loaded.classifier.empty()
    assert loaded.source == haar_cascade.VENDORED_FRONTAL_FACE_CASCADE


def test_cascade_loader_returns_none_when_nothing_is_loadable(tmp_path):
    garbage = tmp_path / "garbage.xml"
    garbage.write_text("<opencv_storage></opencv_storage>\n")
    loaded = haar_cascade.load_frontal_face_cascade([tmp_path / "missing.xml", garbage])
    assert loaded.classifier is None and loaded.source is None


def test_precheck_module_loaded_the_vendored_cascade_at_import():
    assert precheck_routes.face_detector_source() == haar_cascade.VENDORED_FRONTAL_FACE_CASCADE


def test_startup_logs_error_when_face_detector_is_missing(monkeypatch, caplog):
    monkeypatch.setattr(precheck_routes, "_HAAR_FACE", None)
    with caplog.at_level(logging.INFO, logger="syra"):
        app_main._log_identity_face_detector_status()
    errors = [r for r in caplog.records if r.levelno == logging.ERROR]
    assert errors and "face detector is NOT loaded" in errors[0].getMessage()


# --------------------------------------------------------------------------- precheck


def test_precheck_passes_genuine_learner_with_real_cascade_and_bypass_off(client, db, learner_headers, identity_attempt, identity_env):
    response = client.post(f"/api/precheck/{identity_attempt.id}", headers=learner_headers, json=_precheck_payload())

    assert response.status_code == 200, response.text
    body = response.json()
    assert set(body) == SUCCESS_KEYS  # success contract unchanged (VerifyIdentityPage reads all_pass/failure_reasons)
    assert body["signature_mode"]["id"] != "bypass"
    assert body["id_face_ratio"] > 0  # Haar found the face on the ID card (precheck.py _largest_face_box(id_img))
    assert body["signature_mode"]["id"] != "none"
    assert body["failure_reasons"] == []
    assert body["all_pass"] is True
    attempt = _reload(db, identity_attempt)
    assert attempt.precheck_passed_at is not None
    assert attempt.identity_verified is True and attempt.id_verified is True
    assert Path(attempt.selfie_path).parent == identity_env and Path(attempt.selfie_path).is_file()
    assert Path(attempt.id_doc_path).is_file()


@pytest.mark.parametrize(
    "selfie_b64",
    [
        "data:image/png;base64,",  # 0-byte upload: cv2.imdecode raised (-215) !buf.empty() -> 500 before the fix
        "data:image/png;base64," + base64.b64encode(b"definitely not an image").decode(),
        "data:image/jpeg;base64," + base64.b64encode(SELFIE.read_bytes()[:64]).decode(),  # truncated JPEG header
    ],
    ids=["empty", "garbage", "truncated"],
)
def test_precheck_unreadable_image_returns_400(client, db, learner_headers, identity_attempt, identity_env, selfie_b64):
    response = client.post(
        f"/api/precheck/{identity_attempt.id}",
        headers=learner_headers,
        json=_precheck_payload(selfie_b64=selfie_b64),
    )
    assert response.status_code == 400
    assert response.json() == {"detail": translate("unable_read_images")}
    assert _reload(db, identity_attempt).precheck_passed_at is None


def test_precheck_returns_503_with_plain_message_when_face_detector_unavailable(
    client, db, learner_headers, identity_attempt, identity_env, monkeypatch, caplog
):
    monkeypatch.setattr(precheck_routes, "_HAAR_FACE", cv2.CascadeClassifier())  # empty, like OpenCV 5 without the XML
    with caplog.at_level(logging.ERROR):
        response = client.post(f"/api/precheck/{identity_attempt.id}", headers=learner_headers, json=_precheck_payload())

    assert response.status_code == 503
    assert response.json() == {"detail": UNAVAILABLE_EN}
    assert "Internal server error" not in response.text
    attempt = _reload(db, identity_attempt)
    assert attempt.precheck_passed_at is None and attempt.identity_verified is False
    assert list(identity_env.iterdir()) == []  # no evidence written
    assert any(str(identity_attempt.id) in r.getMessage() for r in caplog.records if r.levelno == logging.ERROR)


def test_precheck_returns_503_when_evidence_storage_fails(client, db, learner_headers, identity_attempt, identity_env, monkeypatch):
    async def _storage_down(*_args, **_kwargs):
        raise RuntimeError("Supabase storage is not configured")

    monkeypatch.setattr(precheck_routes.settings, "MEDIA_STORAGE_PROVIDER", "supabase")
    monkeypatch.setattr(precheck_routes, "upload_bytes_to_supabase", _storage_down)

    response = client.post(f"/api/precheck/{identity_attempt.id}", headers=learner_headers, json=_precheck_payload())

    assert response.status_code == 503
    assert response.json() == {"detail": UNAVAILABLE_EN}
    assert _reload(db, identity_attempt).precheck_passed_at is None


def test_precheck_503_message_follows_accept_language(client, learner_headers, identity_attempt, identity_env, monkeypatch):
    monkeypatch.setattr(precheck_routes, "_HAAR_FACE", None)
    response = client.post(
        f"/api/precheck/{identity_attempt.id}",
        headers={**learner_headers, "Accept-Language": "ar"},
        json=_precheck_payload(),
    )
    assert response.status_code == 503
    assert response.json()["detail"] == _load_messages("ar")["identity_check_unavailable"]
    assert response.json()["detail"] != UNAVAILABLE_EN


def test_precheck_null_thresholds_fall_back_to_defaults(client, db, learner_headers, identity_attempt, identity_env):
    exam = db.get(Exam, identity_attempt.exam_id)
    exam.proctoring_config = {
        "lighting_min_score": None,
        "face_verify_id_threshold": None,
        "id_selfie_similarity_threshold": None,
        "id_face_max_area_ratio": "not-a-number",
    }
    exam.proctoring_config_rel.lighting_min_score = None
    exam.proctoring_config_rel.face_verify_id_threshold = None
    db.commit()

    response = client.post(f"/api/precheck/{identity_attempt.id}", headers=learner_headers, json=_precheck_payload())

    assert response.status_code == 200, response.text
    assert response.json()["all_pass"] is True


def _b64_image(img, ext: str, mime: str) -> str:
    ok, buf = cv2.imencode(ext, img)
    assert ok
    return f"data:{mime};base64," + base64.b64encode(buf.tobytes()).decode()


def _unusual_images(kind: str) -> dict:
    """Camera/phone captures the happy path never sends (Review Focus 3)."""
    selfie = cv2.imread(str(SELFIE), cv2.IMREAD_COLOR)
    if kind == "gray_jpeg":  # single-channel JPEG (some webcams, scanned IDs)
        return {"selfie_b64": _b64_image(cv2.cvtColor(selfie, cv2.COLOR_BGR2GRAY), ".jpg", "image/jpeg")}
    if kind == "rgba_png":  # 4-channel PNG (screenshots, canvas exports)
        return {"selfie_b64": _b64_image(cv2.cvtColor(selfie, cv2.COLOR_BGR2BGRA), ".png", "image/png")}
    if kind == "one_pixel_png":  # 1x1 PNG for both images: decodes fine, nothing to detect
        pixel = np.full((1, 1, 3), 128, dtype=np.uint8)
        return {"selfie_b64": _b64_image(pixel, ".png", "image/png"), "id_b64": _b64_image(pixel, ".png", "image/png")}
    if kind == "oversized_b64":  # valid 12 MP phone photo, several MB of base64
        big = cv2.resize(selfie, (4000, 3000), interpolation=cv2.INTER_LINEAR)
        return {"selfie_b64": _b64_image(big, ".jpg", "image/jpeg")}
    raise AssertionError(kind)


@pytest.mark.parametrize("kind", ["gray_jpeg", "rgba_png", "one_pixel_png", "oversized_b64"])
def test_precheck_unusual_images_never_500(client, learner_headers, identity_attempt, identity_env, kind):
    resp = client.post(f"/api/precheck/{identity_attempt.id}", json=_precheck_payload(**_unusual_images(kind)), headers=learner_headers)
    assert resp.status_code in {200, 400, 413, 422, 503}
    assert resp.json().get("detail") != "Internal server error"


def test_face_present_rejects_empty_and_garbage_bytes():
    # _face_present used to call cv2.imdecode on an empty buffer (raises -> 500).
    assert attempts_shim._face_present(b"") is False
    assert attempts_shim._face_present(b"not an image") is False


# --------------------------------------------------------------------------- N3: single-photo verify-identity


@pytest.fixture()
def stub_identity_photo(monkeypatch):
    # The shim (src.app.api.routes.attempts) forwards these at call time.
    monkeypatch.setattr(attempts_shim, "_face_present", lambda _raw: True)
    monkeypatch.setattr(attempts_shim, "compute_live_face_signature", lambda _raw: [0.1, 0.2, 0.3])
    monkeypatch.setattr(attempts_shim, "_save_identity_photo", lambda *_a, **_k: None)


def _verify_identity(client, headers, attempt_id):
    return client.post(
        f"/api/attempts/{attempt_id}/verify-identity",
        headers=headers,
        json={"photo_base64": _data_url(SELFIE, "image/jpeg")},
    )


def test_learner_cannot_self_verify_identity_when_bypass_is_off(client, db, learner_headers, identity_attempt, stub_identity_photo, monkeypatch):
    monkeypatch.setattr(attempts_impl.settings, "PRECHECK_ALLOW_TEST_BYPASS", False)

    response = _verify_identity(client, learner_headers, identity_attempt.id)

    assert response.status_code == 403
    attempt = _reload(db, identity_attempt)
    assert attempt.identity_verified is False and attempt.precheck_passed_at is None


def test_learner_self_verify_kept_as_test_hook_when_bypass_is_on(client, db, learner_headers, identity_attempt, stub_identity_photo, monkeypatch):
    # E2E specs (admin-wizard, core-test-cycle, full-proctoring-full-cycle) bootstrap this way.
    monkeypatch.setattr(attempts_impl.settings, "PRECHECK_ALLOW_TEST_BYPASS", True)

    response = _verify_identity(client, learner_headers, identity_attempt.id)

    assert response.status_code == 200
    assert response.json()["identity_verified"] is True


def test_learner_cannot_self_verify_on_production_like_stack_even_with_bypass_flag(client, db, learner_headers, identity_attempt, stub_identity_photo, monkeypatch):
    # The gate must read the EFFECTIVE flag: a production-like stack ignores PRECHECK_ALLOW_TEST_BYPASS=true.
    settings = get_settings()
    assert settings is attempts_impl.settings
    monkeypatch.setattr(settings, "PRECHECK_ALLOW_TEST_BYPASS", True)
    monkeypatch.setattr(settings, "APP_ENV", "production")
    assert settings.PRECHECK_ALLOW_TEST_BYPASS is True and settings.precheck_test_bypass_enabled is False

    response = _verify_identity(client, learner_headers, identity_attempt.id)

    assert response.status_code == 403
    attempt = _reload(db, identity_attempt)
    assert attempt.identity_verified is False and attempt.precheck_passed_at is None


def test_exam_owner_can_verify_identity_with_bypass_off(client, db, admin_headers, identity_attempt, stub_identity_photo, monkeypatch):
    monkeypatch.setattr(attempts_impl.settings, "PRECHECK_ALLOW_TEST_BYPASS", False)

    response = _verify_identity(client, admin_headers, identity_attempt.id)

    assert response.status_code == 200
    assert response.json()["identity_verified"] is True
    assert _reload(db, identity_attempt).precheck_passed_at is not None


def test_instructor_who_does_not_own_the_exam_cannot_verify_identity(client, make_user, identity_attempt, stub_identity_photo, monkeypatch):
    monkeypatch.setattr(attempts_impl.settings, "PRECHECK_ALLOW_TEST_BYPASS", False)
    other = make_user(email="other-instructor@example.com", name="Other Instructor", user_id="INS999", role=RoleEnum.INSTRUCTOR)
    token = create_access_token(str(other.id), other.user_id, other.role.value, name=other.name, email=other.email)

    response = _verify_identity(client, {"Authorization": f"Bearer {token}"}, identity_attempt.id)

    assert response.status_code == 403  # ensure_exam_owner is called with status_code=403 here


def test_verify_identity_unknown_attempt_is_404(client, admin_headers, stub_identity_photo):
    response = _verify_identity(client, admin_headers, uuid.uuid4())
    assert response.status_code == 404


# --------------------------------------------------------------------------- matching engine ERROR per check


def _fake_signatures(monkeypatch, selfie_mode: str, id_mode: str):
    """Replace the signature function: the selfie is computed first (precheck.py), then the ID."""
    dims = {"deepface": 512, "mediapipe": 120, "haar": 4096}
    modes = iter([selfie_mode, id_mode])

    def _signature(_img, *, use_detection=False):
        mode = next(modes)
        return (None if mode == "none" else [1.0] + [0.0] * (dims[mode] - 1)), mode

    monkeypatch.setattr(precheck_routes, "_compute_signature_with_fallback", _signature)


def _engine_errors(caplog):
    return [
        r.getMessage() for r in caplog.records
        if r.levelno == logging.ERROR and r.getMessage().startswith("Identity check for attempt ")
    ]


# Same dimensions on both sides, so the dimension-mismatch retry (real MediaPipe) never runs; "none" = no face found.
@pytest.mark.parametrize("selfie_mode,id_mode", [("mediapipe", "mediapipe"), ("haar", "haar"), ("deepface", "none")])
def test_precheck_logs_one_error_when_matching_did_not_use_deepface(
    client, learner_headers, identity_attempt, identity_env, monkeypatch, caplog, selfie_mode, id_mode
):
    _fake_signatures(monkeypatch, selfie_mode, id_mode)
    with caplog.at_level(logging.INFO):
        response = client.post(f"/api/precheck/{identity_attempt.id}", headers=learner_headers, json=_precheck_payload())

    assert response.status_code == 200, response.text
    assert response.json()["signature_mode"] == {"selfie": selfie_mode, "id": id_mode}  # response unchanged
    assert _engine_errors(caplog) == [
        f"Identity check for attempt {identity_attempt.id} used {selfie_mode}/{id_mode} matching instead of DeepFace"
    ]


def test_precheck_logs_no_engine_error_when_both_signatures_are_deepface(
    client, learner_headers, identity_attempt, identity_env, monkeypatch, caplog
):
    _fake_signatures(monkeypatch, "deepface", "deepface")
    with caplog.at_level(logging.INFO):
        response = client.post(f"/api/precheck/{identity_attempt.id}", headers=learner_headers, json=_precheck_payload())

    assert response.status_code == 200, response.text
    assert response.json()["signature_mode"] == {"selfie": "deepface", "id": "deepface"}
    assert response.json()["face_match_score"] == pytest.approx(0.0)
    assert _engine_errors(caplog) == []


# --------------------------------------------------------------------------- live proctoring baseline


LANDMARK_BASELINE = [0.5] + [0.0] * 119  # 120-D: what compute_landmark_signature returns
HAAR_BASELINE = [0.25] + [0.0] * 4095    # 4096-D: what _fallback_face_signature returns


def _no_call(name):
    def _fail(*_args, **_kwargs):
        raise AssertionError(f"{name} must not be called")

    return _fail


def test_precheck_stores_landmark_baseline_not_the_deepface_embedding(
    client, db, learner_headers, identity_attempt, identity_env, monkeypatch, caplog
):
    # DeepFace matched ID vs selfie (512-D); live proctoring must get the cheap landmark vector instead,
    # or FaceVerifier would run DeepFace (~0.8 s CPU) on every live frame.
    _fake_signatures(monkeypatch, "deepface", "deepface")
    seen = []
    monkeypatch.setattr(precheck_routes, "compute_landmark_signature", lambda img: seen.append(img.shape) or LANDMARK_BASELINE)
    monkeypatch.setattr(precheck_routes, "_fallback_face_signature", _no_call("_fallback_face_signature"))
    with caplog.at_level(logging.INFO):
        response = client.post(f"/api/precheck/{identity_attempt.id}", headers=learner_headers, json=_precheck_payload())

    assert response.status_code == 200, response.text
    body = response.json()
    assert body["signature_mode"] == {"selfie": "deepface", "id": "deepface"}  # the match itself is unchanged
    assert body["face_match_score"] == pytest.approx(0.0)
    assert _engine_errors(caplog) == []
    assert seen == [cv2.imread(str(SELFIE), cv2.IMREAD_COLOR).shape]  # computed from the selfie, once
    assert _reload(db, identity_attempt).face_signature == LANDMARK_BASELINE


def test_precheck_stores_haar_baseline_when_mediapipe_finds_no_face_and_deepface_matched(
    client, db, learner_headers, identity_attempt, identity_env, monkeypatch
):
    _fake_signatures(monkeypatch, "deepface", "deepface")
    monkeypatch.setattr(precheck_routes, "compute_landmark_signature", lambda _img: None)
    monkeypatch.setattr(precheck_routes, "_fallback_face_signature", lambda _img: HAAR_BASELINE)
    response = client.post(f"/api/precheck/{identity_attempt.id}", headers=learner_headers, json=_precheck_payload())

    assert response.status_code == 200, response.text
    stored = _reload(db, identity_attempt).face_signature
    assert stored == HAAR_BASELINE and len(stored) != 512


@pytest.mark.parametrize("mode", ["mediapipe", "haar"])
def test_precheck_keeps_storing_the_selfie_signature_when_matching_did_not_use_deepface(
    client, db, learner_headers, identity_attempt, identity_env, monkeypatch, mode
):
    # What prod stores today (DeepFace never ran there): the selfie's own landmark/Haar signature, not recomputed.
    _fake_signatures(monkeypatch, mode, mode)
    monkeypatch.setattr(precheck_routes, "compute_landmark_signature", _no_call("compute_landmark_signature"))
    response = client.post(f"/api/precheck/{identity_attempt.id}", headers=learner_headers, json=_precheck_payload())

    assert response.status_code == 200, response.text
    dims = {"mediapipe": 120, "haar": 4096}
    assert _reload(db, identity_attempt).face_signature == [1.0] + [0.0] * (dims[mode] - 1)


class _CountingDeepFace:
    calls = 0

    @classmethod
    def represent(cls, **_kwargs):
        cls.calls += 1
        return [{"embedding": [1.0] + [0.0] * 511}]


def test_verify_identity_stores_landmark_signature_even_when_deepface_works(
    client, db, admin_headers, identity_attempt, monkeypatch
):
    monkeypatch.setattr(attempts_impl.settings, "PRECHECK_ALLOW_TEST_BYPASS", False)
    monkeypatch.setattr(attempts_shim, "_face_present", lambda _raw: True)
    monkeypatch.setattr(attempts_shim, "_save_identity_photo", lambda *_a, **_k: None)
    _CountingDeepFace.calls = 0
    monkeypatch.setattr(face_verification, "_get_deepface_class", lambda: _CountingDeepFace)
    monkeypatch.setattr(face_verification, "_embedding_via_landmarks", lambda _frame: LANDMARK_BASELINE)

    response = _verify_identity(client, admin_headers, identity_attempt.id)

    assert response.status_code == 200, response.text
    assert response.json()["identity_verified"] is True
    assert _reload(db, identity_attempt).face_signature == LANDMARK_BASELINE
    assert _CountingDeepFace.calls == 0
