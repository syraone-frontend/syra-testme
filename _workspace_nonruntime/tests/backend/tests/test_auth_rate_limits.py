import asyncio

from fastapi import FastAPI, Request
from fastapi.routing import APIRoute
from fastapi.testclient import TestClient
from slowapi.errors import RateLimitExceeded

from src.app.core.config import get_settings
from src.app.core.limiter import limiter
from src.app.main import app, rate_limit_handler

LIMITED_AUTH_PATHS = (
    "/api/auth/signup",
    "/api/auth/login",
    "/api/auth/refresh",
    "/api/auth/forgot-password",
    "/api/auth/reset-password",
)
RATE_LIMIT_BODY = {"detail": "Rate limit exceeded. Try again later."}
UNKNOWN_LOGIN = {"email": "nobody@example.com", "password": "Password123!"}


def _post_route(path: str) -> APIRoute:
    for route in app.routes:
        if isinstance(route, APIRoute) and route.path == path and "POST" in route.methods:
            return route
    raise AssertionError(f"no POST route registered for {path}")


def test_limited_auth_routes_register_the_rate_limited_endpoint():
    for path in LIMITED_AUTH_PATHS:
        endpoint = _post_route(path).endpoint
        assert hasattr(endpoint, "__wrapped__"), f"{path} registers the undecorated function"
        assert f"{endpoint.__module__}.{endpoint.__name__}" in limiter._dynamic_route_limits, path


def test_auth_request_bodies_stay_json_and_openapi_builds(client, learner_user):
    good = client.post("/api/auth/login", json={"email": learner_user.email, "password": "Password123!"})
    assert good.status_code == 200, good.text
    bad = client.post("/api/auth/login", json={"email": learner_user.email, "password": "WrongPassword123!"})
    assert bad.status_code == 401, bad.text

    openapi = client.get("/openapi.json")
    assert openapi.status_code == 200
    paths = openapi.json()["paths"]
    for path in LIMITED_AUTH_PATHS:
        operation = paths[path]["post"]
        assert "requestBody" in operation, path
        assert "body" not in {param["name"] for param in operation.get("parameters", [])}, path


def test_login_rate_limit_returns_429_with_retry_after(client, monkeypatch):
    monkeypatch.setattr(get_settings(), "RATE_LIMIT_LOGIN", "3/minute")

    statuses = [client.post("/api/auth/login", json=UNKNOWN_LOGIN).status_code for _ in range(3)]
    assert statuses == [401, 401, 401]

    limited = client.post("/api/auth/login", json=UNKNOWN_LOGIN)
    assert limited.status_code == 429
    assert limited.json() == RATE_LIMIT_BODY
    assert limited.headers["retry-after"] == "60"


def test_refresh_rate_limit(client, monkeypatch):
    monkeypatch.setattr(get_settings(), "RATE_LIMIT_REFRESH", "2/minute")

    responses = [client.post("/api/auth/refresh", json={"refresh_token": "not-a-token"}) for _ in range(3)]

    assert [r.status_code for r in responses] == [401, 401, 429]
    assert responses[-1].json() == RATE_LIMIT_BODY
    assert responses[-1].headers["retry-after"] == "60"


def test_forgot_password_default_limit_is_enforced(client):
    assert get_settings().RATE_LIMIT_FORGOT == "5/minute"

    responses = [client.post("/api/auth/forgot-password", json={"email": "nobody@example.com"}) for _ in range(6)]

    assert [r.status_code for r in responses] == [202] * 5 + [429]
    assert responses[-1].json() == RATE_LIMIT_BODY


def test_signup_and_reset_password_use_the_login_limit(client, monkeypatch):
    monkeypatch.setattr(get_settings(), "RATE_LIMIT_LOGIN", "1/minute")
    signup_body = {
        "email": "new.user@example.com",
        "name": "New User",
        "user_id": "LRN777",
        "password": "Password123!",
    }
    reset_body = {"token": "not-a-token", "new_password": "Password123!"}

    signup = [client.post("/api/auth/signup", json=signup_body) for _ in range(2)]
    assert [r.status_code for r in signup] == [403, 429]
    assert signup[-1].json() == RATE_LIMIT_BODY

    reset = [client.post("/api/auth/reset-password", json=reset_body) for _ in range(2)]
    assert [r.status_code for r in reset] == [401, 429]
    assert reset[-1].json() == RATE_LIMIT_BODY


def test_rate_limit_429_carries_cors_headers(client, monkeypatch):
    monkeypatch.setattr(get_settings(), "RATE_LIMIT_LOGIN", "1/minute")
    origin = "http://localhost:5173"

    first = client.post("/api/auth/login", json=UNKNOWN_LOGIN, headers={"Origin": origin})
    limited = client.post("/api/auth/login", json=UNKNOWN_LOGIN, headers={"Origin": origin})

    assert first.status_code == 401
    assert limited.status_code == 429
    assert limited.json() == RATE_LIMIT_BODY
    assert limited.headers["access-control-allow-origin"] == origin
    assert limited.headers["access-control-allow-credentials"] == "true"


def test_limiter_keeps_working_when_redis_is_unreachable():
    from src.app.core.limiter import build_limiter

    unreachable = build_limiter("redis://127.0.0.1:1/0")
    tiny = FastAPI()
    tiny.state.limiter = unreachable
    tiny.add_exception_handler(RateLimitExceeded, rate_limit_handler)

    @tiny.post("/x")
    @unreachable.limit(lambda: "2/minute")
    def x(request: Request):
        return {"ok": True}

    with TestClient(tiny) as tiny_client:
        responses = [tiny_client.post("/x") for _ in range(3)]

    assert [r.status_code for r in responses] == [200, 200, 429]
    assert responses[-1].json() == RATE_LIMIT_BODY
    assert responses[-1].headers["retry-after"] == "60"


def test_dead_rate_limit_storage_is_never_probed_on_the_event_loop(client, monkeypatch):
    # With Redis marked dead, slowapi re-probes it with a blocking storage.check() (1 s timeout
    # on a hung Redis). That probe must never run on the event loop for routes that are not
    # rate limited, and on limited (sync) routes it must run in the threadpool.
    probes = []

    def _recording_check():
        try:
            asyncio.get_running_loop()
            probes.append("event-loop")
        except RuntimeError:
            probes.append("threadpool")
        return False

    monkeypatch.setattr(limiter, "_storage_dead", True)
    monkeypatch.setattr(limiter._storage, "check", _recording_check)

    for _ in range(3):
        monkeypatch.setattr(limiter, "_Limiter__last_check_backend", 0.0)  # make the next probe due
        monkeypatch.setattr(limiter, "_Limiter__check_backend_count", 0)
        assert client.get("/api/version").status_code == 200
    assert probes == []

    monkeypatch.setattr(limiter, "_Limiter__last_check_backend", 0.0)
    monkeypatch.setattr(limiter, "_Limiter__check_backend_count", 0)
    assert client.post("/api/auth/login", json=UNKNOWN_LOGIN).status_code == 401
    assert probes == ["threadpool"]
