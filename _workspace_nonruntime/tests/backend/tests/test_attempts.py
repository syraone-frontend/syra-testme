from datetime import datetime, timedelta, timezone
from threading import Event, Thread
import time

from sqlalchemy import func, select

import src.app.modules.attempts.routes_public as attempts_routes
import src.app.modules.proctoring.routes_public as proctoring_routes
from src.app.core.config import get_settings
from src.app.core.security import create_access_token
from src.app.models import (
    AccessMode,
    Attempt,
    AttemptAnswer,
    AttemptStatus,
    Course,
    CourseStatus,
    Exam,
    ExamStatus,
    ExamType,
    GradingScale,
    Node,
    Question,
    RoleEnum,
    Schedule,
    User,
)


def _assign_exam_to_learner(client, admin_headers, exam_id, learner_id, db):
    response = client.post(
        "/api/schedules/",
        headers=admin_headers,
        json={
            "exam_id": exam_id,
            "user_id": str(learner_id),
            "scheduled_at": (datetime.now(timezone.utc) + timedelta(minutes=5)).isoformat(),
            "access_mode": "OPEN",
        },
    )
    assert response.status_code == 200
    schedule = db.get(Schedule, response.json()["id"])
    schedule.scheduled_at = datetime.now(timezone.utc) - timedelta(minutes=5)
    db.add(schedule)
    db.commit()
    db.refresh(schedule)
    return response.json()


def _insert_schedule(db, exam_id, user_id):
    """Insert an already-open schedule directly, bypassing the API's visibility check."""
    schedule = Schedule(
        exam_id=exam_id,
        user_id=user_id,
        access_mode=AccessMode.OPEN,
        scheduled_at=datetime.now(timezone.utc) - timedelta(minutes=5),
    )
    db.add(schedule)
    db.commit()
    db.refresh(schedule)
    return schedule


def _create_open_exam(client, admin_headers, *, grading_scale_id=None, learner_id=None, db=None, title="Practice Test"):
    exam_response = client.post(
        "/api/exams/",
        headers=admin_headers,
        json={
            "title": title,
            "exam_type": "MCQ",
            "status": "CLOSED",
            "time_limit_minutes": 30,
            "max_attempts": 3,
            "passing_score": 60,
            "grading_scale_id": grading_scale_id,
        },
    )
    assert exam_response.status_code == 200
    exam_id = exam_response.json()["id"]

    question_response = client.post(
        "/api/questions/",
        headers=admin_headers,
        json={
            "exam_id": exam_id,
            "question_type": "MCQ",
            "text": "What is 2 + 2?",
            "options": ["3", "4"],
            "correct_answer": "B",
            "points": 2,
            "order": 0,
        },
    )
    assert question_response.status_code == 200

    publish_response = client.put(
        f"/api/exams/{exam_id}",
        headers=admin_headers,
        json={"status": "OPEN"},
    )
    assert publish_response.status_code == 200
    if learner_id:
        _assign_exam_to_learner(client, admin_headers, exam_id, learner_id, db)
    return publish_response.json(), question_response.json()


def _start_attempt(client, learner_headers, exam_id, question_id, answer):
    attempt_response = client.post(
        "/api/attempts/",
        headers=learner_headers,
        json={"exam_id": exam_id},
    )
    assert attempt_response.status_code == 200
    attempt_id = attempt_response.json()["id"]

    answer_response = client.post(
        f"/api/attempts/{attempt_id}/answers",
        headers=learner_headers,
        json={"question_id": question_id, "answer": answer},
    )
    assert answer_response.status_code == 200

    submit_response = client.post(
        f"/api/attempts/{attempt_id}/submit",
        headers=learner_headers,
    )
    return attempt_id, answer_response.json(), submit_response


def test_submit_correct_attempt_returns_full_score(client, admin_headers, learner_headers, learner_user, db):
    exam, question = _create_open_exam(client, admin_headers, learner_id=learner_user.id, db=db)
    _, _, submit_response = _start_attempt(
        client,
        learner_headers,
        exam["id"],
        question["id"],
        "B",
    )

    assert submit_response.status_code == 200
    body = submit_response.json()
    assert body["status"] == "SUBMITTED"
    assert body["score"] == 100.0
    assert body["grade"] is None


def test_learner_can_fetch_questions_without_correct_answers(client, admin_headers, learner_headers, learner_user, db):
    exam, _question = _create_open_exam(client, admin_headers, learner_id=learner_user.id, db=db)

    response = client.get(
        "/api/questions/",
        headers=learner_headers,
        params={"exam_id": exam["id"]},
    )

    assert response.status_code == 200
    body = response.json()
    assert len(body) == 1
    assert body[0]["question_type"] == "MCQ"
    assert body[0]["correct_answer"] is None


def test_submit_incorrect_attempt_returns_zero_score(client, admin_headers, learner_headers, learner_user, db):
    exam, question = _create_open_exam(client, admin_headers, learner_id=learner_user.id, db=db)
    _, _, submit_response = _start_attempt(
        client,
        learner_headers,
        exam["id"],
        question["id"],
        "A",
    )

    assert submit_response.status_code == 200
    body = submit_response.json()
    assert body["status"] == "SUBMITTED"
    assert body["score"] == 0.0
    assert body["grade"] is None


def test_grading_scale_label_is_applied_on_submit(client, admin_headers, learner_headers, learner_user, db):
    scale = GradingScale(
        name="Letter Grades",
        labels=[
            {"label": "A", "min_score": 90, "max_score": 100},
            {"label": "B", "min_score": 80, "max_score": 89.99},
        ],
    )
    db.add(scale)
    db.commit()
    db.refresh(scale)

    exam, question = _create_open_exam(
        client,
        admin_headers,
        grading_scale_id=str(scale.id),
        learner_id=learner_user.id,
        db=db,
    )
    _, _, submit_response = _start_attempt(
        client,
        learner_headers,
        exam["id"],
        question["id"],
        "B",
    )

    assert submit_response.status_code == 200
    body = submit_response.json()
    assert body["score"] == 100.0
    assert body["grade"] == "A"


def test_manual_review_finalize_sets_graded_status(client, admin_headers, learner_headers, learner_user, db):
    exam_response = client.post(
        "/api/exams/",
        headers=admin_headers,
        json={
            "title": "Essay Test",
            "exam_type": "TEXT",
            "status": "CLOSED",
            "time_limit_minutes": 30,
            "max_attempts": 2,
            "passing_score": 50,
        },
    )
    assert exam_response.status_code == 200
    exam_id = exam_response.json()["id"]

    question_response = client.post(
        "/api/questions/",
        headers=admin_headers,
        json={
            "exam_id": exam_id,
            "question_type": "TEXT",
            "text": "Explain event bubbling.",
            "points": 5,
            "order": 0,
        },
    )
    assert question_response.status_code == 200
    question_id = question_response.json()["id"]

    open_response = client.put(
        f"/api/exams/{exam_id}",
        headers=admin_headers,
        json={"status": "OPEN"},
    )
    assert open_response.status_code == 200
    _assign_exam_to_learner(client, admin_headers, exam_id, learner_user.id, db)

    attempt_response = client.post(
        "/api/attempts/",
        headers=learner_headers,
        json={"exam_id": exam_id},
    )
    assert attempt_response.status_code == 200
    attempt_id = attempt_response.json()["id"]

    answer_response = client.post(
        f"/api/attempts/{attempt_id}/answers",
        headers=learner_headers,
        json={"question_id": question_id, "answer": "It propagates to ancestor elements."},
    )
    assert answer_response.status_code == 200
    answer_id = answer_response.json()["id"]

    submit_response = client.post(
        f"/api/attempts/{attempt_id}/submit",
        headers=learner_headers,
    )
    assert submit_response.status_code == 200
    assert submit_response.json()["score"] == 0.0
    assert submit_response.json()["pending_manual_review"] is True

    review_response = client.post(
        f"/api/attempts/{attempt_id}/answers/{answer_id}/review",
        headers=admin_headers,
        json={"points_earned": 5},
    )
    assert review_response.status_code == 200
    assert review_response.json()["points_earned"] == 5.0

    finalize_response = client.post(
        f"/api/attempts/{attempt_id}/finalize-review",
        headers=admin_headers,
    )

    assert finalize_response.status_code == 200
    body = finalize_response.json()
    assert body["status"] == "GRADED"
    assert body["score"] == 100.0


def test_auto_submit_waits_for_inflight_answer_commit_and_scores_it(
    client,
    admin_headers,
    learner_headers,
    learner_user,
    db,
    session_factory,
):
    exam_response = client.post(
        "/api/exams/",
        headers=admin_headers,
        json={
            "title": "Auto Submit Race Test",
            "exam_type": "TEXT",
            "status": "CLOSED",
            "time_limit_minutes": 30,
            "max_attempts": 2,
            "passing_score": 50,
        },
    )
    assert exam_response.status_code == 200
    exam_id = exam_response.json()["id"]

    essay_question_response = client.post(
        "/api/questions/",
        headers=admin_headers,
        json={
            "exam_id": exam_id,
            "question_type": "TEXT",
            "text": "Explain event bubbling.",
            "points": 1,
            "order": 0,
        },
    )
    assert essay_question_response.status_code == 200
    essay_question_id = essay_question_response.json()["id"]

    mcq_question_response = client.post(
        "/api/questions/",
        headers=admin_headers,
        json={
            "exam_id": exam_id,
            "question_type": "MCQ",
            "text": "What is 2 + 2?",
            "options": ["3", "4"],
            "correct_answer": "B",
            "points": 1,
            "order": 1,
        },
    )
    assert mcq_question_response.status_code == 200
    mcq_question_id = mcq_question_response.json()["id"]

    open_response = client.put(
        f"/api/exams/{exam_id}",
        headers=admin_headers,
        json={"status": "OPEN"},
    )
    assert open_response.status_code == 200
    _assign_exam_to_learner(client, admin_headers, exam_id, learner_user.id, db)

    attempt_response = client.post(
        "/api/attempts/",
        headers=learner_headers,
        json={"exam_id": exam_id},
    )
    assert attempt_response.status_code == 200
    attempt_id = attempt_response.json()["id"]

    essay_answer_response = client.post(
        f"/api/attempts/{attempt_id}/answers",
        headers=learner_headers,
        json={"question_id": essay_question_id, "answer": "It propagates to ancestor elements."},
    )
    assert essay_answer_response.status_code == 200

    stale_db = session_factory()
    attempt_pk = stale_db.get(Attempt, attempt_id).id
    stale_attempt = stale_db.get(Attempt, attempt_pk)

    lock_ready = Event()

    def _commit_mcq_answer():
        worker_db = session_factory()
        try:
            locked_attempt = worker_db.scalar(
                select(Attempt).where(Attempt.id == attempt_pk).with_for_update()
            )
            assert locked_attempt is not None
            worker_db.add(
                AttemptAnswer(
                    attempt_id=locked_attempt.id,
                    question_id=mcq_question_id,
                    answer="B",
                )
            )
            lock_ready.set()
            time.sleep(0.3)
            worker_db.commit()
        finally:
            worker_db.close()

    writer = Thread(target=_commit_mcq_answer)
    writer.start()
    assert lock_ready.wait(timeout=5)

    proctoring_routes._auto_submit_attempt(
        stale_db,
        stale_attempt,
        violation_count=3,
        reason="Auto-submitted during proctoring test",
    )
    writer.join(timeout=5)
    assert not writer.is_alive()

    verify_db = session_factory()
    try:
        persisted_attempt = verify_db.get(Attempt, attempt_pk)
        assert persisted_attempt is not None
        assert persisted_attempt.status.value == "SUBMITTED"
        assert persisted_attempt.score == 50.0

        answers = verify_db.scalars(
            select(AttemptAnswer)
            .where(AttemptAnswer.attempt_id == attempt_pk)
            .order_by(AttemptAnswer.question_id)
        ).all()
        assert len(answers) == 2
        mcq_answer = next(answer for answer in answers if str(answer.question_id) == mcq_question_id)
        essay_answer = next(answer for answer in answers if str(answer.question_id) == essay_question_id)
        assert mcq_answer.points_earned == 1.0
        assert essay_answer.points_earned is None
    finally:
        verify_db.close()
        stale_db.close()


def test_finalize_attempt_review_backfills_missing_auto_scores(
    client,
    admin_headers,
    learner_headers,
    learner_user,
    db,
):
    exam_response = client.post(
        "/api/exams/",
        headers=admin_headers,
        json={
            "title": "Manual Review Backfill Test",
            "exam_type": "TEXT",
            "status": "CLOSED",
            "time_limit_minutes": 30,
            "max_attempts": 2,
            "passing_score": 50,
        },
    )
    assert exam_response.status_code == 200
    exam_id = exam_response.json()["id"]

    essay_question_response = client.post(
        "/api/questions/",
        headers=admin_headers,
        json={
            "exam_id": exam_id,
            "question_type": "TEXT",
            "text": "Explain event bubbling.",
            "points": 1,
            "order": 0,
        },
    )
    assert essay_question_response.status_code == 200
    essay_question_id = essay_question_response.json()["id"]

    mcq_question_response = client.post(
        "/api/questions/",
        headers=admin_headers,
        json={
            "exam_id": exam_id,
            "question_type": "MCQ",
            "text": "What is 2 + 2?",
            "options": ["3", "4"],
            "correct_answer": "B",
            "points": 1,
            "order": 1,
        },
    )
    assert mcq_question_response.status_code == 200
    mcq_question_id = mcq_question_response.json()["id"]

    open_response = client.put(
        f"/api/exams/{exam_id}",
        headers=admin_headers,
        json={"status": "OPEN"},
    )
    assert open_response.status_code == 200
    _assign_exam_to_learner(client, admin_headers, exam_id, learner_user.id, db)

    attempt_response = client.post(
        "/api/attempts/",
        headers=learner_headers,
        json={"exam_id": exam_id},
    )
    assert attempt_response.status_code == 200
    attempt_id = attempt_response.json()["id"]

    essay_answer_response = client.post(
        f"/api/attempts/{attempt_id}/answers",
        headers=learner_headers,
        json={"question_id": essay_question_id, "answer": "It propagates to ancestor elements."},
    )
    assert essay_answer_response.status_code == 200
    essay_answer_id = essay_answer_response.json()["id"]

    mcq_answer_response = client.post(
        f"/api/attempts/{attempt_id}/answers",
        headers=learner_headers,
        json={"question_id": mcq_question_id, "answer": "B"},
    )
    assert mcq_answer_response.status_code == 200

    submit_response = client.post(
        f"/api/attempts/{attempt_id}/submit",
        headers=learner_headers,
    )
    assert submit_response.status_code == 200
    assert submit_response.json()["score"] == 50.0
    assert submit_response.json()["pending_manual_review"] is True

    mcq_answer = db.scalar(
        select(AttemptAnswer).where(
            AttemptAnswer.attempt_id == attempt_id,
            AttemptAnswer.question_id == mcq_question_id,
        )
    )
    assert mcq_answer is not None
    mcq_answer.is_correct = None
    mcq_answer.points_earned = None
    db.add(mcq_answer)
    db.commit()

    review_response = client.post(
        f"/api/attempts/{attempt_id}/answers/{essay_answer_id}/review",
        headers=admin_headers,
        json={"points_earned": 1},
    )
    assert review_response.status_code == 200

    finalize_response = client.post(
        f"/api/attempts/{attempt_id}/finalize-review",
        headers=admin_headers,
    )

    assert finalize_response.status_code == 200
    body = finalize_response.json()
    assert body["status"] == "GRADED"
    assert body["score"] == 100.0

    db.refresh(mcq_answer)
    assert mcq_answer.points_earned == 1.0


def test_admin_attempt_list_only_shows_owned_exam_attempts(client, admin_headers, learner_headers, learner_user, make_user, db):
    own_exam, own_question = _create_open_exam(
        client,
        admin_headers,
        learner_id=learner_user.id,
        db=db,
        title="Practice Test - Owner",
    )
    own_attempt_id, _, own_submit_response = _start_attempt(
        client,
        learner_headers,
        own_exam["id"],
        own_question["id"],
        "B",
    )
    assert own_submit_response.status_code == 200

    other_admin = make_user(
        email="other-admin@example.com",
        name="Other Admin",
        user_id="ADM777",
        role=RoleEnum.ADMIN,
    )
    other_admin_headers = {
        "Authorization": f"Bearer {create_access_token(str(other_admin.id), other_admin.user_id, other_admin.role.value, name=other_admin.name, email=other_admin.email)}",
    }
    other_exam, other_question = _create_open_exam(client, other_admin_headers, title="Practice Test - Other")
    _insert_schedule(db, other_exam["id"], learner_user.id)
    other_attempt_id, _, other_submit_response = _start_attempt(
        client,
        learner_headers,
        other_exam["id"],
        other_question["id"],
        "B",
    )
    assert other_submit_response.status_code == 200

    response = client.get("/api/attempts/", headers=admin_headers)

    assert response.status_code == 200
    attempt_ids = {item["id"] for item in response.json()["items"]}
    assert own_attempt_id in attempt_ids
    assert other_attempt_id not in attempt_ids


def _two_admins_with_one_attempt_each(client, admin_headers, learner_headers, learner_user, make_user, db):
    own_exam, own_question = _create_open_exam(
        client, admin_headers, learner_id=learner_user.id, db=db, title="Purge - Own"
    )
    own_attempt_id, _, own_submit = _start_attempt(client, learner_headers, own_exam["id"], own_question["id"], "B")
    assert own_submit.status_code == 200

    other_admin = make_user(
        email="purge-other-admin@example.com",
        name="Other Admin",
        user_id="ADM778",
        role=RoleEnum.ADMIN,
    )
    other_admin_headers = {
        "Authorization": f"Bearer {create_access_token(str(other_admin.id), other_admin.user_id, other_admin.role.value, name=other_admin.name, email=other_admin.email)}",
    }
    other_exam, other_question = _create_open_exam(client, other_admin_headers, title="Purge - Other")
    _insert_schedule(db, other_exam["id"], learner_user.id)
    other_attempt_id, _, other_submit = _start_attempt(
        client, learner_headers, other_exam["id"], other_question["id"], "B"
    )
    assert other_submit.status_code == 200
    return own_attempt_id, other_attempt_id


def test_purge_only_deletes_own_exam_attempts(
    client, admin_headers, learner_headers, learner_user, make_user, db, monkeypatch
):
    monkeypatch.setattr(get_settings(), "E2E_SEED_ENABLED", True)
    monkeypatch.setattr(get_settings(), "APP_ENV", "")
    own_attempt_id, other_attempt_id = _two_admins_with_one_attempt_each(
        client, admin_headers, learner_headers, learner_user, make_user, db
    )

    response = client.delete("/api/attempts/purge", headers=admin_headers)

    assert response.status_code == 200
    assert response.json() == {"detail": "Deleted 1 attempt(s)"}
    db.expunge_all()
    assert db.get(Attempt, own_attempt_id) is None
    assert db.get(Attempt, other_attempt_id) is not None


def test_purge_forbidden_when_e2e_disabled(
    client, admin_headers, learner_headers, learner_user, make_user, db, monkeypatch
):
    own_attempt_id, _ = _two_admins_with_one_attempt_each(
        client, admin_headers, learner_headers, learner_user, make_user, db
    )
    monkeypatch.setattr(get_settings(), "E2E_SEED_ENABLED", False)

    response = client.delete("/api/attempts/purge", headers=admin_headers)

    assert response.status_code == 403
    db.expunge_all()
    assert db.get(Attempt, own_attempt_id) is not None


def test_purge_forbidden_on_production_like_stack(
    client, admin_headers, learner_headers, learner_user, make_user, db, monkeypatch
):
    own_attempt_id, _ = _two_admins_with_one_attempt_each(
        client, admin_headers, learner_headers, learner_user, make_user, db
    )
    monkeypatch.setattr(get_settings(), "E2E_SEED_ENABLED", True)
    monkeypatch.setattr(get_settings(), "APP_ENV", "production")

    response = client.delete("/api/attempts/purge", headers=admin_headers)

    assert response.status_code == 403
    db.expunge_all()
    assert db.get(Attempt, own_attempt_id) is not None


def _create_learner_as(client, headers, suffix: str) -> dict:
    response = client.post(
        "/api/users/",
        headers=headers,
        json={
            "email": f"import.{suffix}@example.com",
            "name": f"Import {suffix}",
            "user_id": f"IMP{suffix}",
            "role": "LEARNER",
            "password": "Password123!",
            "is_active": True,
        },
    )
    assert response.status_code == 200, response.text
    return response.json()


def _insert_exam_owned_by(db, owner: User, title: str) -> Exam:
    course = Course(title=f"{title} Course", description="", status=CourseStatus.PUBLISHED, created_by_id=owner.id)
    db.add(course)
    db.flush()
    node = Node(course_id=course.id, title="Module 1", order=0)
    db.add(node)
    db.flush()
    exam = Exam(
        node_id=node.id,
        title=title,
        type=ExamType.MCQ,
        status=ExamStatus.OPEN,
        max_attempts=1,
        created_by_id=owner.id,
    )
    db.add(exam)
    db.commit()
    db.refresh(exam)
    return exam


def test_import_attempts_skips_user_not_visible_to_actor(client, admin_headers, make_user, db):
    admin_b = make_user(email="import-b@example.com", name="Admin B", user_id="ADM301", role=RoleEnum.ADMIN)
    stranger = make_user(email="import-str@example.com", name="Stranger", user_id="STR301", role=RoleEnum.LEARNER)
    own_learner = _create_learner_as(client, admin_headers, "301")
    _create_open_exam(client, admin_headers, title="Shared Import Title")
    _insert_exam_owned_by(db, admin_b, "Shared Import Title")
    _insert_exam_owned_by(db, admin_b, "B Only Import Title")

    response = client.post(
        "/api/attempts/import",
        headers=admin_headers,
        json=[
            {"user_id": admin_b.user_id, "test_title": "Shared Import Title", "score": 90},
            {"user_id": stranger.email, "test_title": "Shared Import Title", "score": 90},
            {"user_id": own_learner["user_id"], "test_title": "B Only Import Title", "score": 90},
        ],
    )

    assert response.status_code == 200, response.text
    assert response.json() == []
    db.expire_all()
    target_ids = [admin_b.id, stranger.id, own_learner["id"]]
    assert db.scalar(select(func.count(Attempt.id)).where(Attempt.user_id.in_(target_ids))) == 0
    assert client.get(f"/api/users/{admin_b.id}", headers=admin_headers).status_code == 404


def test_import_attempts_creates_for_visible_learner(client, admin_headers, db):
    learner = _create_learner_as(client, admin_headers, "302")
    exam, _question = _create_open_exam(client, admin_headers, title="Visible Import Title")

    response = client.post(
        "/api/attempts/import",
        headers=admin_headers,
        json=[{"user_id": learner["user_id"], "test_title": "Visible Import Title", "score": 80}],
    )

    assert response.status_code == 200, response.text
    body = response.json()
    assert len(body) == 1
    assert body[0]["exam_id"] == exam["id"]
    listed = client.get("/api/attempts/", headers=admin_headers)
    assert listed.status_code == 200
    assert body[0]["id"] in {item["id"] for item in listed.json()["items"]}


def test_get_user_still_404_for_scheduled_only_learner(client, admin_headers, make_user, db):
    admin_b = make_user(email="sched-only-b@example.com", name="Admin B", user_id="ADM303", role=RoleEnum.ADMIN)
    learner = make_user(
        email="sched-only@example.com", name="Sched Only", user_id="SCO303", role=RoleEnum.LEARNER, created_by_id=admin_b.id
    )
    exam, _question = _create_open_exam(client, admin_headers, title="Scheduled Only Exam")
    _insert_schedule(db, exam["id"], learner.id)

    listed = client.get("/api/users/?limit=100", headers=admin_headers)
    assert listed.status_code == 200
    assert str(learner.id) in {item["id"] for item in listed.json()["items"]}

    assert client.get(f"/api/users/{learner.id}", headers=admin_headers).status_code == 404


def _certified_exam(client, admin_headers, db, *, passing_score=None, title="Certificate Test"):
    exam, question = _create_open_exam(client, admin_headers, title=title)
    row = db.get(Exam, exam["id"])
    row.certificate = {"title": "Certificate of Completion"}
    row.passing_score = passing_score
    db.add(row)
    db.commit()
    return row, question


def _insert_submitted_attempt(db, exam, user, score):
    attempt = Attempt(
        exam_id=exam.id,
        user_id=user.id,
        status=AttemptStatus.SUBMITTED,
        score=score,
        started_at=datetime.now(timezone.utc) - timedelta(minutes=10),
        submitted_at=datetime.now(timezone.utc) - timedelta(minutes=5),
    )
    db.add(attempt)
    db.commit()
    db.refresh(attempt)
    return attempt


def test_certificate_decision_blocks_null_score(client, admin_headers, learner_user, db):
    exam, _question = _certified_exam(client, admin_headers, db)
    unscored = _insert_submitted_attempt(db, exam, learner_user, None)
    scored = _insert_submitted_attempt(db, exam, learner_user, 80.0)

    blocked = attempts_routes._certificate_decision(unscored, db=db)
    assert blocked["eligible"] is False
    assert blocked["block_reason"] == "Awaiting score"
    assert attempts_routes._certificate_decision(scored, db=db)["eligible"] is True


def test_certificate_decisions_by_attempt_blocks_null_score(client, admin_headers, learner_user, db):
    exam, _question = _certified_exam(client, admin_headers, db)
    unscored = _insert_submitted_attempt(db, exam, learner_user, None)
    scored = _insert_submitted_attempt(db, exam, learner_user, 80.0)

    decisions = attempts_routes._certificate_decisions_by_attempt([unscored, scored], db=db)
    assert decisions[unscored.id]["eligible"] is False
    assert decisions[unscored.id]["block_reason"] == "Awaiting score"
    assert decisions[scored.id]["eligible"] is True


def test_certificate_not_eligible_when_score_is_null(client, admin_headers, learner_headers, learner_user, db):
    exam, _question = _certified_exam(client, admin_headers, db, passing_score=60)
    attempt = _insert_submitted_attempt(db, exam, learner_user, None)

    read = client.get(f"/api/attempts/{attempt.id}", headers=admin_headers)
    assert read.status_code == 200, read.text
    assert read.json()["certificate_eligible"] is False
    assert read.json()["certificate_block_reason"] == "Awaiting score"

    listed = client.get("/api/attempts/", headers=admin_headers)
    assert listed.status_code == 200, listed.text
    item = next(i for i in listed.json()["items"] if i["id"] == str(attempt.id))
    assert item["certificate_eligible"] is False
    assert item["certificate_block_reason"] == "Awaiting score"

    download = client.get(f"/api/attempts/{attempt.id}/certificate", headers=learner_headers)
    assert download.status_code == 400
    assert download.json() == {"detail": "Awaiting score"}


def test_certificate_still_eligible_for_zero_score_without_pass_mark(
    client, admin_headers, learner_headers, learner_user, db
):
    exam, _question = _certified_exam(client, admin_headers, db, passing_score=None)
    attempt = _insert_submitted_attempt(db, exam, learner_user, 0.0)

    read = client.get(f"/api/attempts/{attempt.id}", headers=admin_headers)
    assert read.status_code == 200, read.text
    assert read.json()["certificate_eligible"] is True
    assert read.json()["certificate_block_reason"] is None
    assert client.get(f"/api/attempts/{attempt.id}/certificate", headers=learner_headers).status_code == 200
