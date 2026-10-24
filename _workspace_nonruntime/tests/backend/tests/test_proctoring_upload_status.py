"""Recording upload status: failed and missing uploads are reported truthfully, with only the statuses the admin UI knows."""
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace

import pytest

import src.app.modules.proctoring.routes_public as proctoring_routes
from src.app.models import Attempt, AttemptStatus, ProctoringEvent, SeverityEnum

FRONTEND_STATUSES = {"not_started", "queued", "uploading", "processing", "waiting", "complete", "error"}
NOW = datetime(2026, 1, 1, 12, 0, tzinfo=timezone.utc)
SAVED_META = {"provider": "supabase", "path": "videos/a.webm", "source": "camera", "session_id": "s1", "size": 2048}


def _attempt(status=AttemptStatus.SUBMITTED, submitted_at=NOW - timedelta(minutes=30), recorded=True):
    # A recorded journey requires both the camera and the screen recording (get_proctoring_requirements).
    config = {"camera_required": recorded}
    return SimpleNamespace(
        id="a1",
        status=status,
        submitted_at=submitted_at,
        exam=SimpleNamespace(proctoring_config=config, proctoring_config_rel=None),
    )


def _saved(*sources):
    items = {}
    for source in sources or ("camera", "screen"):
        item = proctoring_routes._normalize_saved_video_meta({**SAVED_META, "source": source}, NOW)
        assert item is not None
        items[source] = item
    return items


def _progress(status="complete", percent=100, at=NOW - timedelta(minutes=5), source="camera"):
    return {source: proctoring_routes._normalize_video_upload_progress_meta(
        {"session_id": "s1", "source": source, "status": status, "progress_percent": percent,
         "uploaded_bytes": 10, "total_bytes": 10},
        at,
    )}


def _failed(at=NOW - timedelta(minutes=1), source="camera"):
    return {source: proctoring_routes._normalize_video_upload_failed_meta(
        {"status": "FAILED", "session_id": "s1", "source": source, "size": 10}, at,
    )}


def _summary(attempt, **kwargs):
    return proctoring_routes._build_attempt_video_upload_summary(attempt, now=NOW, **kwargs)


def _assert_in_frontend_set(summary):
    assert summary["status"] in FRONTEND_STATUSES
    for source in summary["sources"]:
        assert source["status"] in FRONTEND_STATUSES


def test_failed_event_overrides_client_complete():
    summary = _summary(_attempt(), progress_by_source=_progress("complete"), failed_by_source=_failed())

    assert summary["status"] == "error"
    assert summary["status_label"] == "Upload failed"
    assert {item["source"]: item["status"] for item in summary["sources"]}["camera"] == "error"
    assert summary["all_required_uploaded"] is False


def test_progress_newer_than_failed_event_wins_for_a_retry():
    failed = _failed(at=NOW - timedelta(minutes=10))
    progress = _progress("uploading", 40, at=NOW - timedelta(minutes=1))

    summary = _summary(_attempt(), progress_by_source=progress, failed_by_source=failed)

    assert {item["source"]: item["status"] for item in summary["sources"]}["camera"] == "uploading"
    assert summary["status"] == "uploading"


def test_failed_event_is_scoped_to_its_own_source():
    summary = _summary(_attempt(), saved_by_source=_saved("camera"), failed_by_source=_failed(source="screen"))

    by_source = {item["source"]: item["status"] for item in summary["sources"]}
    assert by_source == {"camera": "complete", "screen": "error"}
    assert summary["status"] == "error"


def test_client_complete_without_saved_is_processing():
    summary = _summary(_attempt(), progress_by_source=_progress("complete"))

    source = {item["source"]: item for item in summary["sources"]}["camera"]
    assert source["status"] == "processing"
    assert source["progress_percent"] <= 99
    assert summary["status"] != "complete"
    assert summary["all_required_uploaded"] is False
    assert summary["completed_sources"] == []


def test_closed_attempt_without_uploads_becomes_not_uploaded_after_10_minutes():
    old = _attempt(submitted_at=NOW - proctoring_routes.NOT_UPLOADED_AFTER - timedelta(seconds=1))

    summary = _summary(old)

    assert summary["status"] == "error"
    assert summary["status_label"] == "Not uploaded"
    _assert_in_frontend_set(summary)

    naive = _attempt(submitted_at=(NOW - timedelta(hours=1)).replace(tzinfo=None))
    graded = _attempt(status=AttemptStatus.GRADED, submitted_at=NOW - timedelta(hours=1))
    assert _summary(naive)["status_label"] == "Not uploaded"
    assert _summary(graded)["status_label"] == "Not uploaded"


def test_recent_closed_attempt_still_waiting():
    recent = _attempt(submitted_at=NOW - timedelta(minutes=2))
    naive_recent = _attempt(submitted_at=(NOW - timedelta(minutes=2)).replace(tzinfo=None))

    for attempt in (recent, naive_recent):
        summary = _summary(attempt)
        assert summary["status"] == "waiting"
        assert summary["status_label"] == "Waiting to upload"


def test_old_closed_attempt_with_an_upload_row_is_not_reported_not_uploaded():
    summary = _summary(_attempt(), progress_by_source=_progress("uploading", 30, source="screen"))

    assert summary["status_label"] != "Not uploaded"
    assert summary["status"] == "uploading"


def test_closed_attempt_with_one_source_saved_and_the_other_never_uploaded_is_not_uploaded():
    old = _attempt(submitted_at=NOW - timedelta(minutes=11))

    summary = _summary(old, saved_by_source=_saved("camera"))

    assert summary["uploading"] is False
    assert summary["status"] == "error"
    assert summary["status_label"] == "Not uploaded"
    by_source = {item["source"]: item["status"] for item in summary["sources"]}
    assert by_source == {"camera": "complete", "screen": "error"}
    assert summary["all_required_uploaded"] is False
    _assert_in_frontend_set(summary)


def test_recently_closed_attempt_with_one_source_saved_is_still_uploading():
    recent = _attempt(submitted_at=NOW - timedelta(minutes=2))

    summary = _summary(recent, saved_by_source=_saved("camera"))

    assert summary["status"] == "uploading"
    assert summary["status_label"] == "Uploading in background"
    assert {item["source"]: item["status"] for item in summary["sources"]}["screen"] == "not_started"
    _assert_in_frontend_set(summary)


def test_a_real_failure_keeps_the_upload_failed_label_next_to_a_never_uploaded_source():
    summary = _summary(_attempt(submitted_at=NOW - timedelta(minutes=11)), failed_by_source=_failed())

    assert summary["status"] == "error"
    assert summary["status_label"] == "Upload failed"
    assert {item["source"]: item["status"] for item in summary["sources"]} == {"camera": "error", "screen": "error"}


def test_attempt_without_required_recording_is_never_not_uploaded():
    summary = _summary(_attempt(recorded=False))

    assert summary["status_label"] != "Not uploaded"


def test_default_now_and_missing_submitted_at_do_not_raise():
    summary = proctoring_routes._build_attempt_video_upload_summary(_attempt(submitted_at=None))
    assert summary["status"] == "waiting"
    old = proctoring_routes._build_attempt_video_upload_summary(
        _attempt(submitted_at=datetime.now(timezone.utc).replace(tzinfo=None) - timedelta(hours=1))
    )
    assert old["status_label"] == "Not uploaded"


def test_saved_video_still_complete():
    summary = _summary(_attempt(), saved_by_source=_saved(), failed_by_source=_failed(), progress_by_source=_progress())

    assert summary["status"] == "complete"
    assert summary["status_label"] == "Upload complete"
    assert summary["all_required_uploaded"] is True
    assert all(item["has_saved_video"] for item in summary["sources"])


@pytest.mark.parametrize("attempt_status", [AttemptStatus.IN_PROGRESS, AttemptStatus.SUBMITTED, AttemptStatus.GRADED])
def test_statuses_stay_in_frontend_set(attempt_status):
    attempt = _attempt(status=attempt_status)
    old = _attempt(status=attempt_status, submitted_at=NOW - timedelta(days=1))
    combos = [
        {},
        {"saved_by_source": _saved()},
        {"saved_by_source": _saved("camera")},
        {"progress_by_source": _progress("complete")},
        {"progress_by_source": _progress("uploading", 40)},
        {"progress_by_source": _progress("bogus-status", 40)},
        {"progress_by_source": _progress("error", 0)},
        {"failed_by_source": _failed()},
        {"failed_by_source": _failed(), "progress_by_source": _progress("complete")},
        {"saved_by_source": _saved(), "failed_by_source": _failed(source="screen")},
        {"saved_by_source": _saved("camera"), "progress_by_source": _progress("uploading", 40, source="screen")},
    ]
    for subject in (attempt, old):
        for kwargs in combos:
            _assert_in_frontend_set(_summary(subject, **kwargs))


def test_exam_endpoint_gathers_failed_events_in_one_batch(client, db, admin_headers, admin_user, learner_user):
    created = client.post(
        "/api/exams/",
        headers=admin_headers,
        json={
            "title": "Upload status",
            "exam_type": "MCQ",
            "status": "CLOSED",
            "passing_score": 60,
            "proctoring_config": {"camera_required": True},
        },
    )
    assert created.status_code == 200, created.text
    exam_id = created.json()["id"]

    closed_at = datetime.now(timezone.utc) - timedelta(hours=1)
    attempts = {}
    for name in ("failed", "missing", "saved"):
        attempt = Attempt(
            user_id=learner_user.id, exam_id=exam_id, status=AttemptStatus.SUBMITTED, submitted_at=closed_at,
        )
        db.add(attempt)
        db.flush()
        attempts[name] = attempt.id

    def _event(attempt_id, event_type, meta, occurred_at):
        db.add(ProctoringEvent(
            attempt_id=attempt_id, event_type=event_type, severity=SeverityEnum.LOW, detail="x", meta=meta,
            occurred_at=occurred_at,
        ))

    _event(attempts["failed"], "VIDEO_UPLOAD_PROGRESS",
           {"session_id": "s1", "source": "camera", "status": "complete", "progress_percent": 100},
           closed_at + timedelta(minutes=1))
    _event(attempts["failed"], "VIDEO_UPLOAD_FAILED",
           {"status": "FAILED", "session_id": "s1", "source": "camera"}, closed_at + timedelta(minutes=2))
    for source in ("camera", "screen"):
        _event(attempts["saved"], "VIDEO_SAVED", {**SAVED_META, "source": source}, closed_at + timedelta(minutes=1))
    db.commit()

    proctoring_routes._video_upload_status_cache.invalidate()
    response = client.get(f"/api/proctoring/exam/{exam_id}/video-upload-status", headers=admin_headers)

    assert response.status_code == 200, response.text
    by_attempt = {row["attempt_id"]: row for row in response.json()}
    assert by_attempt[str(attempts["failed"])]["status"] == "error"
    assert by_attempt[str(attempts["failed"])]["status_label"] == "Upload failed"
    assert by_attempt[str(attempts["missing"])]["status_label"] == "Not uploaded"
    assert by_attempt[str(attempts["saved"])]["status"] == "complete"
    for row in by_attempt.values():
        _assert_in_frontend_set(row)
