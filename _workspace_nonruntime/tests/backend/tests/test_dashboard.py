from sqlalchemy import select

from src.app.core.security import create_access_token
from src.app.models import Attempt, AttemptStatus, RoleEnum, User
from src.app.modules.users.repository import UserRepository
from src.app.modules.users.service import UserService, visible_users_clause
from src.app.utils.pagination import PaginationParams

from tests.test_attempts import _assign_exam_to_learner, _create_open_exam, _start_attempt


def _headers_for(user: User) -> dict[str, str]:
    token = create_access_token(
        str(user.id),
        user.user_id,
        user.role.value,
        name=user.name,
        email=user.email,
    )
    return {"Authorization": f"Bearer {token}"}


def _create_learner_via_api(client, headers, suffix: str) -> dict:
    response = client.post(
        "/api/users/",
        headers=headers,
        json={
            "email": f"created.{suffix}@example.com",
            "name": f"Created {suffix}",
            "user_id": f"CRT{suffix}",
            "role": "LEARNER",
            "password": "Password123!",
            "is_active": True,
        },
    )
    assert response.status_code == 200, response.text
    return response.json()


def _users_page_total(client, headers, role: str | None = None) -> int:
    url = "/api/users/?limit=100" + (f"&role={role}" if role else "")
    response = client.get(url, headers=headers)
    assert response.status_code == 200, response.text
    return response.json()["total"]


def test_dashboard_user_counts_match_users_page_visibility(client, admin_headers, admin_user, db):
    """Prod pattern: the admin creates 2 learners and schedules both; 1 attempts."""
    l1 = _create_learner_via_api(client, admin_headers, "001")
    l2 = _create_learner_via_api(client, admin_headers, "002")
    exam, question = _create_open_exam(client, admin_headers)
    _assign_exam_to_learner(client, admin_headers, exam["id"], l1["id"], db)
    _assign_exam_to_learner(client, admin_headers, exam["id"], l2["id"], db)
    _start_attempt(client, _headers_for(db.get(User, l1["id"])), exam["id"], question["id"], "B")

    body = client.get("/api/dashboard/", headers=admin_headers).json()

    assert body["total_users"] == 3
    assert body["total_learners"] == 2
    assert body["total_users"] == _users_page_total(client, admin_headers)
    assert body["total_learners"] == _users_page_total(client, admin_headers, "LEARNER")


def test_dashboard_counts_users_created_but_never_scheduled_or_attempted(client, admin_headers, make_user, db):
    scheduled_only = make_user(email="s@example.com", name="S", user_id="SCH001", role=RoleEnum.LEARNER)
    attempted = make_user(email="a@example.com", name="A", user_id="ATT001", role=RoleEnum.LEARNER)
    exam, question = _create_open_exam(client, admin_headers)
    _assign_exam_to_learner(client, admin_headers, exam["id"], scheduled_only.id, db)
    _assign_exam_to_learner(client, admin_headers, exam["id"], attempted.id, db)
    _start_attempt(client, _headers_for(attempted), exam["id"], question["id"], "B")
    _create_learner_via_api(client, admin_headers, "003")

    body = client.get("/api/dashboard/", headers=admin_headers).json()

    assert body["total_learners"] == 3
    assert body["total_learners"] == _users_page_total(client, admin_headers, "LEARNER")


def test_dashboard_user_counts_exclude_other_admins_learners(client, admin_headers, make_user, db):
    admin_b = make_user(email="admin.b@example.com", name="Admin B", user_id="ADM002", role=RoleEnum.ADMIN)
    headers_b = _headers_for(admin_b)
    _create_learner_via_api(client, headers_b, "901")
    b_scheduled = make_user(email="bs@example.com", name="BS", user_id="BSC001", role=RoleEnum.LEARNER)
    b_exam, _ = _create_open_exam(client, headers_b, title="Admin B Exam")
    _assign_exam_to_learner(client, headers_b, b_exam["id"], b_scheduled.id, db)

    body_a = client.get("/api/dashboard/", headers=admin_headers).json()
    assert body_a["total_users"] == 1
    assert body_a["total_learners"] == 0
    assert body_a["total_admins"] == 1

    body_b = client.get("/api/dashboard/", headers=headers_b).json()
    assert body_b["total_learners"] == 2
    assert body_b["total_learners"] == _users_page_total(client, headers_b, "LEARNER")


def test_visible_users_clause_matches_list_users(client, admin_headers, admin_user, make_user, db):
    other = make_user(email="other.admin@example.com", name="Other", user_id="ADM003", role=RoleEnum.ADMIN)
    created = _create_learner_via_api(client, admin_headers, "004")
    scheduled = make_user(email="sc@example.com", name="Sc", user_id="SCH002", role=RoleEnum.LEARNER)
    attempted = make_user(email="at@example.com", name="At", user_id="ATT002", role=RoleEnum.LEARNER)
    stranger = make_user(email="st@example.com", name="St", user_id="STR001", role=RoleEnum.LEARNER)
    exam, _question = _create_open_exam(client, admin_headers)
    _assign_exam_to_learner(client, admin_headers, exam["id"], scheduled.id, db)
    db.add(Attempt(exam_id=exam["id"], user_id=attempted.id, status=AttemptStatus.SUBMITTED))
    db.commit()
    other_exam, _ = _create_open_exam(client, _headers_for(other), title="Other Admin Exam")
    _assign_exam_to_learner(client, _headers_for(other), other_exam["id"], stranger.id, db)

    clause_ids = {str(i) for i in db.scalars(select(User.id).where(visible_users_clause(admin_user)))}
    service = UserService(UserRepository(db))
    page = service.list_users(
        pagination=PaginationParams(page=1, page_size=100),
        role=None,
        is_active=None,
        actor_id=admin_user.id,
    )

    assert clause_ids == {str(item.id) for item in page["items"]}
    assert clause_ids == {str(admin_user.id), created["id"], str(scheduled.id), str(attempted.id)}
    assert str(stranger.id) not in clause_ids
