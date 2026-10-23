from datetime import datetime, timedelta, timezone

from sqlalchemy import func, select

from src.app.core.security import create_access_token
from src.app.models import (
    AccessMode,
    Course,
    CourseStatus,
    Exam,
    ExamStatus,
    ExamType,
    Node,
    RoleEnum,
    Schedule,
)


DEFAULT_COURSE_DESCRIPTION = "Auto-created course"


def _headers_for(user) -> dict[str, str]:
    token = create_access_token(str(user.id), user.user_id, user.role.value, name=user.name, email=user.email)
    return {"Authorization": f"Bearer {token}"}


def _other_admin(make_user):
    return make_user(email="other@example.com", name="Other Admin", user_id="ADM002", role=RoleEnum.ADMIN)


def _course_with_node(db, owner, *, title, status=CourseStatus.PUBLISHED):
    now = datetime.now(timezone.utc)
    course = Course(title=title, description="", status=status, created_by_id=owner.id, created_at=now, updated_at=now)
    db.add(course)
    db.flush()
    node = Node(course_id=course.id, title="Module 1", order=0, created_at=now, updated_at=now)
    db.add(node)
    db.commit()
    db.refresh(node)
    return course, node


def _create_admin_test(client, headers, *, name="Ownership Test", node_id=None):
    body = {"name": name, "type": "MCQ", "time_limit_minutes": 30, "attempts_allowed": 1, "passing_score": 70}
    if node_id is not None:
        body["node_id"] = str(node_id)
    return client.post("/api/admin/tests/", headers=headers, json=body)


def _default_courses(db, owner_id):
    db.expire_all()
    return db.scalars(
        select(Course).where(
            Course.created_by_id == owner_id,
            Course.title == "General",
            Course.description == DEFAULT_COURSE_DESCRIPTION,
        )
    ).all()


def test_create_test_without_node_uses_actor_default_course(client, db, admin_user, admin_headers, make_user):
    other_admin = _other_admin(make_user)
    _, other_node = _course_with_node(db, other_admin, title="Other Admin Course")

    response = _create_admin_test(client, admin_headers)

    assert response.status_code == 201, response.text
    body = response.json()
    assert body["course_title"] == "General"
    assert body["node_id"] != str(other_node.id)
    course = db.get(Course, body["course_id"])
    assert course.created_by_id == admin_user.id
    assert course.status == CourseStatus.DRAFT


def test_create_test_without_node_reuses_the_same_default_node(client, db, admin_user, admin_headers):
    first = _create_admin_test(client, admin_headers, name="First Course-less")
    second = _create_admin_test(client, admin_headers, name="Second Course-less")

    assert first.status_code == 201, first.text
    assert second.status_code == 201, second.text
    assert first.json()["node_id"] == second.json()["node_id"]
    assert len(_default_courses(db, admin_user.id)) == 1


def test_two_admins_course_less_tests_with_same_name_do_not_collide(client, admin_headers, make_user):
    other_headers = _headers_for(_other_admin(make_user))

    mine = _create_admin_test(client, admin_headers, name="Same Name")
    theirs = _create_admin_test(client, other_headers, name="Same Name")

    assert mine.status_code == 201, mine.text
    assert theirs.status_code == 201, theirs.text
    assert mine.json()["node_id"] != theirs.json()["node_id"]


def test_create_test_with_foreign_node_returns_404_and_creates_nothing(client, db, admin_headers, make_user):
    other_admin = _other_admin(make_user)
    _, other_node = _course_with_node(db, other_admin, title="Foreign Course")

    response = _create_admin_test(client, admin_headers, name="Should Not Exist", node_id=other_node.id)

    assert response.status_code == 404
    assert response.json()["error"]["code"] == "NOT_FOUND"
    assert response.json()["detail"] == "Node not found"
    db.expire_all()
    assert db.scalar(select(func.count(Exam.id)).where(Exam.title == "Should Not Exist")) == 0


def _legacy_exam_on_node(db, owner, node, *, title="Legacy Foreign Node Test"):
    now = datetime.now(timezone.utc)
    exam = Exam(
        node_id=node.id,
        title=title,
        type=ExamType.MCQ,
        status=ExamStatus.CLOSED,
        max_attempts=1,
        time_limit=30,
        created_by_id=owner.id,
        created_at=now,
        updated_at=now,
    )
    db.add(exam)
    db.commit()
    db.refresh(exam)
    return exam


def test_update_test_keeps_existing_foreign_node(client, db, admin_user, admin_headers, make_user):
    other_admin = _other_admin(make_user)
    _, other_node = _course_with_node(db, other_admin, title="Seed Course")
    exam = _legacy_exam_on_node(db, admin_user, other_node)

    response = client.patch(
        f"/api/admin/tests/{exam.id}",
        headers=admin_headers,
        json={"name": "Renamed On Foreign Node", "node_id": str(other_node.id)},
    )

    assert response.status_code == 200, response.text
    assert response.json()["node_id"] == str(other_node.id)
    db.expire_all()
    assert db.get(Exam, exam.id).node_id == other_node.id


def test_update_test_rejects_move_to_foreign_node(client, db, admin_user, admin_headers, make_user):
    other_admin = _other_admin(make_user)
    _, other_node = _course_with_node(db, other_admin, title="Foreign Target Course")
    _, own_node = _course_with_node(db, admin_user, title="Own Course")
    exam = _legacy_exam_on_node(db, admin_user, own_node)

    response = client.patch(
        f"/api/admin/tests/{exam.id}",
        headers=admin_headers,
        json={"node_id": str(other_node.id)},
    )

    assert response.status_code == 404
    assert response.json()["error"]["code"] == "NOT_FOUND"
    db.expire_all()
    assert db.get(Exam, exam.id).node_id == own_node.id


def test_update_test_moves_to_own_node(client, db, admin_user, admin_headers):
    _, first_node = _course_with_node(db, admin_user, title="Own First Course")
    _, second_node = _course_with_node(db, admin_user, title="Own Second Course")
    exam = _legacy_exam_on_node(db, admin_user, first_node)

    response = client.patch(
        f"/api/admin/tests/{exam.id}",
        headers=admin_headers,
        json={"node_id": str(second_node.id)},
    )

    assert response.status_code == 200, response.text
    assert response.json()["node_id"] == str(second_node.id)


def test_duplicate_name_in_same_module_returns_409(client, db, admin_user, admin_headers):
    _, own_node = _course_with_node(db, admin_user, title="Duplicate Course")

    first = _create_admin_test(client, admin_headers, name="Twice", node_id=own_node.id)
    second = _create_admin_test(client, admin_headers, name="Twice", node_id=own_node.id)

    assert first.status_code == 201, first.text
    assert second.status_code == 409
    body = second.json()
    assert body["error"]["code"] == "CONFLICT"
    assert body["detail"] == "A test with this name already exists in this module"


def _duplicate(client, headers, exam_id):
    return client.post(f"/api/admin/tests/{exam_id}/duplicate", headers=headers)


def test_duplicating_a_test_on_a_foreign_node_puts_the_copy_on_the_actor_default_node(
    client, db, admin_user, admin_headers, make_user
):
    other_admin = _other_admin(make_user)
    _, other_node = _course_with_node(db, other_admin, title="Foreign Seed Course")
    exam = _legacy_exam_on_node(db, admin_user, other_node, title="Legacy On Foreign Node")

    response = _duplicate(client, admin_headers, exam.id)

    assert response.status_code == 200, response.text
    body = response.json()
    assert body["node_id"] != str(other_node.id)
    assert body["course_title"] == "General"
    assert body["name"] == "Legacy On Foreign Node (Copy)"
    db.expire_all()
    copy = db.get(Exam, body["id"])
    course = db.get(Node, copy.node_id).course
    assert course.created_by_id == admin_user.id
    assert [c.id for c in _default_courses(db, admin_user.id)] == [course.id]
    assert db.get(Exam, exam.id).node_id == other_node.id  # the source test stays where it is


def test_duplicating_a_test_on_an_owned_node_keeps_the_node(client, db, admin_user, admin_headers):
    _, own_node = _course_with_node(db, admin_user, title="Own Duplicate Course")
    exam = _legacy_exam_on_node(db, admin_user, own_node, title="Owned Original")

    response = _duplicate(client, admin_headers, exam.id)

    assert response.status_code == 200, response.text
    assert response.json()["node_id"] == str(own_node.id)
    assert response.json()["name"] == "Owned Original (Copy)"


def test_duplicate_title_is_unique_in_the_module_the_copy_lands_in(client, db, admin_user, admin_headers, make_user):
    other_admin = _other_admin(make_user)
    _, other_node = _course_with_node(db, other_admin, title="Foreign Course For Titles")
    exam = _legacy_exam_on_node(db, admin_user, other_node, title="Shared Title")
    existing = _create_admin_test(client, admin_headers, name="Shared Title (Copy)")
    assert existing.status_code == 201, existing.text

    response = _duplicate(client, admin_headers, exam.id)

    assert response.status_code == 200, response.text
    assert response.json()["node_id"] == existing.json()["node_id"]
    assert response.json()["name"] == "Shared Title (Copy 2)"


def test_legacy_exam_create_without_node_uses_actor_default_course(client, db, admin_user, admin_headers, make_user):
    other_admin = _other_admin(make_user)
    _, other_node = _course_with_node(db, other_admin, title="Older Foreign Course")

    response = client.post("/api/exams/", headers=admin_headers, json={"title": "Legacy Course-less", "exam_type": "MCQ"})

    assert response.status_code == 200, response.text
    body = response.json()
    assert body["course_title"] == "General"
    assert body["node_id"] != str(other_node.id)
    course = db.get(Course, body["course_id"])
    assert course.created_by_id == admin_user.id
    assert course.status == CourseStatus.DRAFT


def test_legacy_exam_create_with_foreign_node_returns_404(client, db, admin_headers, make_user):
    other_admin = _other_admin(make_user)
    _, other_node = _course_with_node(db, other_admin, title="Legacy Foreign Course")

    response = client.post(
        "/api/exams/",
        headers=admin_headers,
        json={"title": "Legacy Foreign", "exam_type": "MCQ", "node_id": str(other_node.id)},
    )

    assert response.status_code == 404
    assert response.json()["detail"] == "Node not found"
    db.expire_all()
    assert db.scalar(select(func.count(Exam.id)).where(Exam.title == "Legacy Foreign")) == 0


def test_default_course_is_hidden_from_learner_courses_but_test_stays_listed(
    client, db, admin_headers, learner_user, learner_headers
):
    created = _create_admin_test(client, admin_headers, name="Learner Visible Test")
    assert created.status_code == 201, created.text
    exam = db.get(Exam, created.json()["id"])
    exam.status = ExamStatus.OPEN
    db.add(
        Schedule(
            exam_id=exam.id,
            user_id=learner_user.id,
            access_mode=AccessMode.OPEN,
            scheduled_at=datetime.now(timezone.utc) - timedelta(minutes=5),
        )
    )
    db.commit()

    courses = client.get("/api/courses/", headers=learner_headers)
    assert courses.status_code == 200
    assert created.json()["course_id"] not in {item["id"] for item in courses.json()}

    exams = client.get("/api/exams/?skip=0&limit=50", headers=learner_headers)
    assert exams.status_code == 200
    listed = {item["id"]: item for item in exams.json()["items"]}
    assert created.json()["id"] in listed
    assert listed[created.json()["id"]]["course_title"] == "General"


def test_course_title_unique_per_owner_only(client, admin_headers, make_user):
    other_headers = _headers_for(_other_admin(make_user))

    mine = client.post("/api/courses/", headers=admin_headers, json={"title": "General"})
    theirs = client.post("/api/courses/", headers=other_headers, json={"title": "General"})
    duplicate = client.post("/api/courses/", headers=admin_headers, json={"title": "general"})

    assert mine.status_code == 200, mine.text
    assert theirs.status_code == 200, theirs.text
    assert mine.json()["id"] != theirs.json()["id"]
    assert duplicate.status_code == 409
    assert duplicate.json()["detail"] == "Course title exists"


def test_saving_course_with_unchanged_title_never_conflicts(client, db, admin_user, admin_headers):
    hand_made = client.post("/api/courses/", headers=admin_headers, json={"title": "General", "description": "Mine"})
    assert hand_made.status_code == 200, hand_made.text
    course_less = _create_admin_test(client, admin_headers, name="Lands In Default General")
    assert course_less.status_code == 201, course_less.text
    default_course_id = course_less.json()["course_id"]
    assert default_course_id != hand_made.json()["id"]
    third = client.post("/api/courses/", headers=admin_headers, json={"title": "Third Course"})
    assert third.status_code == 200, third.text

    # Default course first: the unordered title lookup then meets the hand-made "General" before it.
    for course_id in (default_course_id, hand_made.json()["id"]):
        saved = client.put(
            f"/api/courses/{course_id}",
            headers=admin_headers,
            json={"title": "General", "description": "Edited description", "status": "DRAFT"},
        )
        assert saved.status_code == 200, saved.text
        assert saved.json()["description"] == "Edited description"

    renamed = client.put(
        f"/api/courses/{third.json()['id']}",
        headers=admin_headers,
        json={"title": "general", "status": "DRAFT"},
    )
    assert renamed.status_code == 409
    assert renamed.json()["detail"] == "Course title exists"
