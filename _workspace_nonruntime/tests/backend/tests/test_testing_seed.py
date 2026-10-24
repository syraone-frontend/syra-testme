from uuid import uuid4

import pytest
from fastapi import HTTPException

from src.app.api.routes.question_pools import _load_pool_questions
from src.app.core.config import get_settings
from src.app.models import QuestionPool, User
from src.app.services import testing_seed_service


def test_reset_seed_populates_seed_pool(monkeypatch, db):
    monkeypatch.setattr(testing_seed_service.settings, "E2E_SEED_ENABLED", True)

    result = testing_seed_service.reset_seed(db)

    pool = db.get(QuestionPool, result["pool"]["id"])
    questions = _load_pool_questions(db, pool.id)

    assert pool is not None
    assert len(questions) == 1
    assert str(questions[0].pool_id) == str(pool.id)


def _enable_e2e(monkeypatch, *, app_env=""):
    settings = get_settings()
    monkeypatch.setattr(settings, "E2E_SEED_ENABLED", True)
    monkeypatch.setattr(settings, "APP_ENV", app_env)


def test_reset_seed_endpoint_forbidden_when_e2e_disabled(client, admin_user, db, monkeypatch):
    monkeypatch.setattr(get_settings(), "E2E_SEED_ENABLED", False)

    response = client.post("/api/testing/reset-seed")

    assert response.status_code == 403
    assert response.json() == {"detail": "Seed endpoint disabled"}
    db.expunge_all()
    assert db.get(User, admin_user.id) is not None


def test_reset_seed_refused_on_production_like_stack(client, admin_user, db, monkeypatch):
    # Flipped after the client (and its startup checks) ran, as an operator mistake on a live process would be.
    _enable_e2e(monkeypatch, app_env="production")

    response = client.post("/api/testing/reset-seed")

    assert response.status_code == 403
    db.expunge_all()
    assert db.get(User, admin_user.id) is not None


def test_reset_seed_refused_when_configured_database_is_remote(client, admin_user, db, monkeypatch):
    # The session bind stays local (test DB); only settings.DATABASE_URL points at a remote host, so the
    # settings-level check is what has to refuse.
    settings = get_settings()
    _enable_e2e(monkeypatch)
    monkeypatch.setattr(settings, "DATABASE_URL", "postgresql+psycopg://u:p@db.example.com:5432/x")

    response = client.post("/api/testing/reset-seed")

    assert response.status_code == 403
    db.expunge_all()
    assert db.get(User, admin_user.id) is not None


def test_reset_seed_service_refuses_production_like_stack(db, monkeypatch):
    _enable_e2e(monkeypatch, app_env="production")

    with pytest.raises(HTTPException) as exc_info:
        testing_seed_service.reset_seed(db)

    assert exc_info.value.status_code == 403


def test_seed_attempt_video_forbidden_when_e2e_disabled(client, admin_headers, monkeypatch):
    monkeypatch.setattr(get_settings(), "E2E_SEED_ENABLED", False)

    response = client.post(f"/api/testing/attempts/{uuid4()}/video", headers=admin_headers, json={})

    assert response.status_code == 403
    assert response.json() == {"detail": "Seed endpoint disabled"}


def test_seed_attempt_video_forbidden_without_auth_when_e2e_disabled(client, monkeypatch):
    monkeypatch.setattr(get_settings(), "E2E_SEED_ENABLED", False)

    response = client.post(f"/api/testing/attempts/{uuid4()}/video", json={})

    assert response.status_code == 403
