"""Proctoring attempt endpoints and precheck: staff reach only attempts on exams they own; learners only their own."""
from datetime import datetime, timezone

import pytest
from sqlalchemy import select

from src.app.core.security import create_access_token
from src.app.models import (
    Attempt,
    AttemptStatus,
    Course,
    CourseStatus,
    Exam,
    ExamStatus,
    ExamType,
    Node,
    ProctoringEvent,
    RoleEnum,
    SeverityEnum,
)
from src.app.services.normalized_relations import set_exam_proctoring


def _headers(user) -> dict[str, str]:
    token = create_access_token(str(user.id), user.user_id, user.role.value, name=user.name, email=user.email)
    return {"Authorization": f"Bearer {token}"}


def _attempt(db, exam, user, status=AttemptStatus.SUBMITTED) -> Attempt:
    now = datetime.now(timezone.utc)
    attempt = Attempt(
        exam_id=exam.id,
        user_id=user.id,
        status=status,
        started_at=now,
        submitted_at=now if status == AttemptStatus.SUBMITTED else None,
    )
    db.add(attempt)
    db.commit()
    db.refresh(attempt)
    return attempt


@pytest.fixture()
def owned_exam(db, admin_user):
    """An OPEN exam owned by admin_user (owner A), with no proctoring checks required."""
    now = datetime.now(timezone.utc)
    course = Course(title="Access Course", status=CourseStatus.DRAFT, created_by_id=admin_user.id, created_at=now, updated_at=now)
    db.add(course)
    db.flush()
    node = Node(course_id=course.id, title="Module 1", order=0, created_at=now, updated_at=now)
    db.add(node)
    db.flush()
    exam = Exam(
        node_id=node.id,
        title="Access Exam",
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
        "identity_required": False,
        "camera_required": False,
        "mic_required": False,
        "fullscreen_required": False,
        "lighting_required": False,
    })
    db.commit()
    db.refresh(exam)
    return exam


@pytest.fixture()
def submitted_attempt(db, owned_exam, learner_user):
    attempt = _attempt(db, owned_exam, learner_user)
    db.add(ProctoringEvent(
        attempt_id=attempt.id,
        event_type="FACE_NOT_DETECTED",
        severity=SeverityEnum.HIGH,
        detail="No face",
        occurred_at=datetime.now(timezone.utc),
    ))
    db.commit()
    return attempt


@pytest.fixture()
def other_admin(make_user):
    return make_user(email="admin-b@example.com", name="Admin B", user_id="ADM002", role=RoleEnum.ADMIN)


@pytest.fixture()
def other_admin_headers(other_admin):
    return _headers(other_admin)


def _events(db, attempt_id, event_type):
    db.expire_all()
    return list(db.scalars(
        select(ProctoringEvent).where(ProctoringEvent.attempt_id == attempt_id, ProctoringEvent.event_type == event_type)
    ))


def test_events_summary_forbidden_for_non_owner_admin(client, admin_headers, other_admin_headers, submitted_attempt):
    for path in ("events", "summary"):
        denied = client.get(f"/api/proctoring/{submitted_attempt.id}/{path}", headers=other_admin_headers)
        assert denied.status_code == 403, (path, denied.text)
        assert denied.json() == {"detail": "Not allowed"}
        assert client.get(f"/api/proctoring/{submitted_attempt.id}/{path}", headers=admin_headers).status_code == 200


def test_generate_report_forbidden_for_non_owner_admin(client, admin_headers, other_admin_headers, submitted_attempt):
    denied = client.post(f"/api/proctoring/{submitted_attempt.id}/generate-report", headers=other_admin_headers)
    assert denied.status_code == 403
    assert denied.json() == {"detail": "Not allowed"}

    allowed = client.post(f"/api/proctoring/{submitted_attempt.id}/generate-report", headers=admin_headers)
    assert allowed.status_code == 200
    assert allowed.headers["content-type"].startswith("text/html")


def test_videos_forbidden_for_non_owner_admin(client, admin_headers, other_admin_headers, submitted_attempt):
    denied = client.get(f"/api/proctoring/{submitted_attempt.id}/videos", headers=other_admin_headers)
    assert denied.status_code == 403

    progress = client.post(
        f"/api/proctoring/{submitted_attempt.id}/video/upload-progress",
        headers=other_admin_headers,
        json={"session_id": "s1", "source": "camera", "status": "uploading", "uploaded_bytes": 10, "total_bytes": 100},
    )
    assert progress.status_code == 403

    allowed = client.get(f"/api/proctoring/{submitted_attempt.id}/videos", headers=admin_headers)
    assert allowed.status_code == 200
    assert allowed.json() == []


def test_pause_resume_forbidden_for_non_owner_admin(
    client, db, admin_headers, other_admin_headers, owned_exam, learner_user,
):
    attempt = _attempt(db, owned_exam, learner_user, status=AttemptStatus.IN_PROGRESS)

    for action, event_type in (("pause", "ATTEMPT_PAUSED"), ("resume", "ATTEMPT_RESUMED")):
        denied = client.post(f"/api/proctoring/{attempt.id}/{action}", headers=other_admin_headers)
        assert denied.status_code == 403, (action, denied.text)
        assert _events(db, attempt.id, event_type) == []
    assert db.get(Attempt, attempt.id).status == AttemptStatus.IN_PROGRESS

    for action, event_type in (("pause", "ATTEMPT_PAUSED"), ("resume", "ATTEMPT_RESUMED")):
        assert client.post(f"/api/proctoring/{attempt.id}/{action}", headers=admin_headers).status_code == 200
        assert len(_events(db, attempt.id, event_type)) == 1


def test_learner_can_read_own_proctoring_summary(client, learner_headers, make_user, submitted_attempt):
    own = client.get(f"/api/proctoring/{submitted_attempt.id}/summary", headers=learner_headers)
    assert own.status_code == 200

    other_learner = make_user(email="learner-b@example.com", name="Learner B", user_id="LRN002", role=RoleEnum.LEARNER)
    denied = client.get(f"/api/proctoring/{submitted_attempt.id}/summary", headers=_headers(other_learner))
    assert denied.status_code == 403


def test_learner_can_post_upload_progress_on_own_attempt(client, db, learner_headers, owned_exam, learner_user):
    # The learner's browser posts recording progress while it uploads; the owner check must not touch that path.
    attempt = _attempt(db, owned_exam, learner_user, status=AttemptStatus.IN_PROGRESS)

    response = client.post(
        f"/api/proctoring/{attempt.id}/video/upload-progress",
        headers=learner_headers,
        json={"session_id": "s1", "source": "camera", "status": "uploading", "uploaded_bytes": 10, "total_bytes": 100},
    )

    assert response.status_code == 200, response.text
    assert len(_events(db, attempt.id, "VIDEO_UPLOAD_PROGRESS")) == 1
    assert client.get(f"/api/proctoring/{attempt.id}/videos", headers=learner_headers).status_code == 200


def test_exam_video_upload_status_forbidden_for_non_owner(
    client, admin_headers, other_admin_headers, owned_exam, submitted_attempt,
):
    path = f"/api/proctoring/exam/{owned_exam.id}/video-upload-status"
    allowed = client.get(path, headers=admin_headers)
    assert allowed.status_code == 200
    assert [row["attempt_id"] for row in allowed.json()] == [str(submitted_attempt.id)]

    # Asked after the owner, so a cached owner response must not leak to the non-owner either.
    denied = client.get(path, headers=other_admin_headers)
    assert denied.status_code == 404
    assert denied.json() == {"detail": "Test not found"}


def test_precheck_forbidden_for_non_owner_staff(
    client, db, admin_headers, other_admin, other_admin_headers, owned_exam, learner_user,
):
    attempt = _attempt(db, owned_exam, learner_user, status=AttemptStatus.IN_PROGRESS)

    denied = client.post(f"/api/precheck/{attempt.id}", headers=other_admin_headers, json={"lighting_score": 1.0})
    assert denied.status_code == 403
    assert denied.json() == {"detail": "Not allowed"}
    db.expire_all()
    assert db.get(Attempt, attempt.id).precheck_passed_at is None

    owner = client.post(f"/api/precheck/{attempt.id}", headers=admin_headers, json={"lighting_score": 1.0})
    assert owner.status_code == 200, owner.text

    # A staff member's own attempt passes on the first half of the rule, whoever owns the exam.
    own_attempt = _attempt(db, owned_exam, other_admin, status=AttemptStatus.IN_PROGRESS)
    own = client.post(f"/api/precheck/{own_attempt.id}", headers=other_admin_headers, json={"lighting_score": 1.0})
    assert own.status_code == 200, own.text


def test_owner_admin_still_reads_events_and_summary(client, admin_headers, submitted_attempt):
    events = client.get(f"/api/proctoring/{submitted_attempt.id}/events", headers=admin_headers)
    assert events.status_code == 200
    assert [event["event_type"] for event in events.json()] == ["FACE_NOT_DETECTED"]

    summary = client.get(f"/api/proctoring/{submitted_attempt.id}/summary", headers=admin_headers)
    assert summary.status_code == 200
