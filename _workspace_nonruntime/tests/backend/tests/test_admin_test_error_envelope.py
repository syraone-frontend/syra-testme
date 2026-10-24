from uuid import uuid4

from src.app.core.security import create_access_token
from src.app.models import RoleEnum
from src.app.modules.tests.service import TestServiceError


def _create_admin_test(client, headers, *, name="Envelope Test"):
    response = client.post(
        "/api/admin/tests/",
        headers=headers,
        json={
            "name": name,
            "type": "MCQ",
            "time_limit_minutes": 45,
            "attempts_allowed": 2,
            "passing_score": 70,
        },
    )
    assert response.status_code == 201
    return response.json()


def _add_question(client, headers, exam_id):
    response = client.post(
        "/api/questions/",
        headers=headers,
        json={
            "exam_id": exam_id,
            "question_type": "MCQ",
            "text": "What color is the sky?",
            "options": ["Blue", "Green"],
            "correct_answer": "A",
            "points": 1,
            "order": 0,
        },
    )
    assert response.status_code == 200


def test_test_service_error_response_has_detail_and_error():
    exc = TestServiceError(
        code="NOT_FOUND",
        message="Test not found",
        status_code=404,
        details={"field": "id"},
    )

    assert exc.to_response() == {
        "detail": "Test not found",
        "error": {
            "code": "NOT_FOUND",
            "message": "Test not found",
            "details": {"field": "id"},
        },
    }


def test_unknown_admin_test_returns_readable_404(client, admin_headers):
    response = client.get(f"/api/admin/tests/{uuid4()}", headers=admin_headers)

    assert response.status_code == 404
    body = response.json()
    assert body["detail"] == "Test not found"
    assert body["error"]["code"] == "NOT_FOUND"
    assert body["error"]["message"] == "Test not found"


def test_malformed_admin_test_id_returns_readable_404(client, admin_headers):
    response = client.get("/api/admin/tests/not-a-uuid", headers=admin_headers)

    assert response.status_code == 404
    assert response.json()["detail"] == "Test not found"


def test_other_admins_test_returns_readable_404(client, admin_headers, make_user):
    test_body = _create_admin_test(client, admin_headers)
    other = make_user(
        email="other-admin@example.com",
        name="Other Admin",
        user_id="ADM002",
        role=RoleEnum.ADMIN,
    )
    other_headers = {
        "Authorization": "Bearer "
        + create_access_token(
            str(other.id),
            other.user_id,
            other.role.value,
            name=other.name,
            email=other.email,
        )
    }

    response = client.get(f"/api/admin/tests/{test_body['id']}", headers=other_headers)

    assert response.status_code == 404
    assert response.json()["detail"] == "Test not found"


def test_publish_without_questions_returns_readable_400(client, admin_headers):
    test_body = _create_admin_test(client, admin_headers)

    response = client.post(f"/api/admin/tests/{test_body['id']}/publish", headers=admin_headers)

    assert response.status_code == 400
    body = response.json()
    assert body["detail"] == "Test must have at least one question before publishing"
    assert body["error"]["message"] == body["detail"]


def test_delete_published_test_returns_readable_409(client, admin_headers):
    test_body = _create_admin_test(client, admin_headers)
    _add_question(client, admin_headers, test_body["id"])
    publish = client.post(f"/api/admin/tests/{test_body['id']}/publish", headers=admin_headers)
    assert publish.status_code == 200

    response = client.delete(f"/api/admin/tests/{test_body['id']}", headers=admin_headers)

    assert response.status_code == 409
    assert response.json()["detail"] == "Only draft tests can be deleted"
