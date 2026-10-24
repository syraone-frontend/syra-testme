"""Role-permission config: features missing from the stored matrix take their default.

These tests run with the production fallback switched OFF. Under pytest,
PYTEST_CURRENT_TEST makes deps.permission_defaults_enabled() return True, which
would hide every missing/invalid-row path, so the autouse fixture patches it to
False in both namespaces that look it up (deps and admin_settings import it by name).
"""

import importlib.util
import json
import uuid
from pathlib import Path

import pytest
from alembic.migration import MigrationContext
from alembic.operations import Operations
from sqlalchemy import select
from starlette.websockets import WebSocketDisconnect

import src.app.api.deps as deps
import src.app.main as app_main
from src.app.api.routes import admin_settings as admin_settings_routes
from src.app.models import AuditLog, RoleEnum, SystemSettings

PERMISSIONS_KEY = "permissions_config"
GATED_ENDPOINT = "/api/proctoring/admin/sessions"  # proctoring.admin + ADMIN, DB only (no Redis)
MIGRATION_FILE = next(
    parent / "backend" / "alembic" / "versions" / "202610221200_bootstrap_permissions_config.py"
    for parent in Path(__file__).resolve().parents
    if (parent / "backend" / "alembic" / "versions").is_dir()
)
# The Roles page "Restore Defaults" list (frontend/src/utils/permissions.js) and any
# row written before 2026-03-22: every default feature except proctoring.admin.
LEGACY_ROWS = [dict(row) for row in deps.DEFAULT_PERMISSION_ROWS if row["feature"] != "proctoring.admin"]


@pytest.fixture(autouse=True)
def production_permission_mode(monkeypatch):
    monkeypatch.setattr(deps, "permission_defaults_enabled", lambda: False)
    monkeypatch.setattr(admin_settings_routes, "permission_defaults_enabled", lambda: False)
    deps.invalidate_permission_rows_cache()
    admin_settings_routes._maintenance_public_cache.invalidate()
    yield
    deps.invalidate_permission_rows_cache()
    admin_settings_routes._maintenance_public_cache.invalidate()
    # The maintenance middleware caches the mode process-wide; never leak it.
    app_main._maintenance_mode_cache.update({"mode": "off", "expires_at": 0.0})


def _store_setting(db, key, value):
    db.add(SystemSettings(key=key, value=value))
    db.commit()
    deps.invalidate_permission_rows_cache()


def _store_permissions(db, rows):
    _store_setting(db, PERMISSIONS_KEY, json.dumps(rows))


def _stored_permissions_value(db):
    db.expire_all()
    return db.scalar(select(SystemSettings.value).where(SystemSettings.key == PERMISSIONS_KEY))


def _row(rows, feature):
    return next(row for row in rows if row["feature"] == feature)


def _load_bootstrap_migration():
    spec = importlib.util.spec_from_file_location("bootstrap_permissions_config_migration", MIGRATION_FILE)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def _run_bootstrap_migration(db):
    module = _load_bootstrap_migration()
    with db.get_bind().begin() as connection:
        with Operations.context(MigrationContext.configure(connection)):
            module.upgrade()
    deps.invalidate_permission_rows_cache()


# --- merge helper -----------------------------------------------------------------

def test_merge_appends_missing_defaults_and_keeps_stored_values_and_order():
    stored = [
        {"feature": "Manage Roles", "admin": True, "instructor": False, "learner": False},
        {"feature": "Create Exams", "admin": False, "instructor": True, "learner": False},  # legacy alias
        {"feature": "View Dashboard", "admin": False, "instructor": False, "learner": False},  # explicit false
        {"feature": "Custom Feature", "admin": True, "instructor": False, "learner": False},  # unknown, kept
    ]

    merged = deps.merge_with_default_permission_rows(stored)

    features = [row["feature"] for row in merged]
    assert features[:4] == ["Manage Roles", "Create Tests", "View Dashboard", "Custom Feature"]
    assert sorted(features) == sorted({*features})  # no duplicates
    assert set(row["feature"] for row in deps.DEFAULT_PERMISSION_ROWS) <= set(features)
    assert _row(merged, "Create Tests") == {"feature": "Create Tests", "admin": False, "instructor": True, "learner": False}
    assert _row(merged, "View Dashboard")["learner"] is False
    assert _row(merged, "proctoring.admin") == {
        "feature": "proctoring.admin", "admin": True, "instructor": False, "learner": False,
    }


def test_merge_respects_legacy_alias_rows():
    stored = [{"feature": "Create Exams", "admin": True, "instructor": False, "learner": False}]
    merged = {row["feature"]: row for row in deps.merge_with_default_permission_rows(stored)}
    assert merged["Create Tests"] == {"feature": "Create Tests", "admin": True, "instructor": False, "learner": False}
    assert "Create Exams" not in merged and merged["proctoring.admin"]["admin"] is True


def test_permission_allowed_stays_a_pure_lookup():
    # Only load_permission_rows merges defaults; callers passing their own rows are unaffected.
    assert deps.permission_allowed(LEGACY_ROWS, RoleEnum.ADMIN, "proctoring.admin") is False


# --- runtime enforcement ------------------------------------------------------------

def test_admin_allowed_on_feature_missing_from_stored_config(client, db, admin_headers):
    _store_permissions(db, LEGACY_ROWS)

    response = client.get(GATED_ENDPOINT, headers=admin_headers)

    assert response.status_code == 200, response.text


def test_live_monitor_endpoint_allowed_for_admin_with_legacy_config(client, db, admin_headers, monkeypatch):
    # The exact call behind the reported "Access Denied" (AdminLiveMonitor.jsx -> GET /proctoring/admin/live).
    from src.app.services import live_bus

    async def _no_sessions():
        return []

    monkeypatch.setattr(live_bus, "get_all_sessions", _no_sessions)  # CI has no Redis
    _store_permissions(db, LEGACY_ROWS)

    response = client.get("/api/proctoring/admin/live", headers=admin_headers)

    assert response.status_code == 200, response.text
    assert response.json() == {"active_sessions": []}


def _stub_live_session(monkeypatch, exam):
    """Replace every live_bus call the Live Monitor WebSocket makes (CI has no Redis)."""
    from src.app.services import live_bus

    attempt_id = str(uuid.uuid4())
    session_info = {"attempt_id": attempt_id, "exam_id": str(exam.id)}

    async def _get_session_info(requested_id):
        return dict(session_info) if requested_id == attempt_id else None

    async def _get_latest_thumb(_attempt_id):
        return None

    async def _subscribe(_attempt_id):
        yield {"type": "session_ended"}

    monkeypatch.setattr(live_bus, "get_session_info", _get_session_info)
    monkeypatch.setattr(live_bus, "get_latest_thumb", _get_latest_thumb)
    monkeypatch.setattr(live_bus, "subscribe", _subscribe)
    return attempt_id


def test_live_monitor_ws_requires_proctoring_admin(
    client, db, admin_user, admin_headers, admin_token, link_learner_to_admin, monkeypatch,
):
    # The owner check passes (admin_user owns the exam), so only the feature gate can deny.
    attempt_id = _stub_live_session(monkeypatch, link_learner_to_admin)
    rows = [dict(row) for row in deps.DEFAULT_PERMISSION_ROWS]
    _row(rows, "proctoring.admin")["admin"] = False
    _store_permissions(db, rows)
    assert client.get(GATED_ENDPOINT, headers=admin_headers).status_code == 403  # same gate as the HTTP API

    with pytest.raises(WebSocketDisconnect) as closed:
        with client.websocket_connect(f"/api/proctoring/admin/live/{attempt_id}/ws?token={admin_token}") as ws:
            ws.receive_json()

    assert closed.value.code == 4403


def test_live_monitor_ws_allows_admin_with_legacy_config(client, db, admin_token, link_learner_to_admin, monkeypatch):
    # proctoring.admin is absent from the stored row, so it takes its default (admin: true).
    attempt_id = _stub_live_session(monkeypatch, link_learner_to_admin)
    _store_permissions(db, LEGACY_ROWS)

    with client.websocket_connect(f"/api/proctoring/admin/live/{attempt_id}/ws?token={admin_token}") as ws:
        connected = ws.receive_json()
        ended = ws.receive_json()

    assert connected["type"] == "connected"
    assert connected["attempt_id"] == attempt_id
    assert ended == {"type": "session_ended"}


def test_live_monitor_ws_fails_closed_without_permissions_config(
    client, admin_token, link_learner_to_admin, monkeypatch,
):
    # No permissions_config row: load_permission_rows raises 503; the socket is refused, never accepted.
    attempt_id = _stub_live_session(monkeypatch, link_learner_to_admin)

    with pytest.raises(WebSocketDisconnect) as closed:
        with client.websocket_connect(f"/api/proctoring/admin/live/{attempt_id}/ws?token={admin_token}") as ws:
            ws.receive_json()

    assert closed.value.code == 4403


def test_explicit_false_in_stored_config_still_denies(client, db, admin_headers):
    rows = [dict(row) for row in deps.DEFAULT_PERMISSION_ROWS]
    _row(rows, "proctoring.admin")["admin"] = False
    _store_permissions(db, rows)

    response = client.get(GATED_ENDPOINT, headers=admin_headers)

    assert response.status_code == 403
    assert response.json()["detail"] == "Insufficient permissions"


def test_permissions_public_includes_defaults_for_missing_features(client, db, admin_headers, learner_headers):
    _store_permissions(db, LEGACY_ROWS)

    admin_payload = client.get("/api/admin-settings/permissions/public", headers=admin_headers).json()
    learner_payload = client.get("/api/admin-settings/permissions/public", headers=learner_headers).json()

    assert "proctoring.admin" in admin_payload["allowed_features"]
    assert _row(admin_payload["permissions"], "proctoring.admin") == {
        "feature": "proctoring.admin", "admin": True, "instructor": False, "learner": False,
    }
    assert len(admin_payload["permissions"]) == len(deps.DEFAULT_PERMISSION_ROWS)
    assert "proctoring.admin" not in learner_payload["allowed_features"]
    assert "Take Tests" in learner_payload["allowed_features"]


def test_absent_permissions_row_still_fails_closed_at_runtime(client, admin_headers):
    response = client.get("/api/admin-settings/permissions/public", headers=admin_headers)

    assert response.status_code == 503


@pytest.mark.parametrize("raw_value", ["not json", "[]", "{}"], ids=["invalid-json", "empty-list", "not-a-list"])
def test_invalid_or_empty_permissions_row_still_fails_closed(client, db, admin_headers, raw_value):
    _store_setting(db, PERMISSIONS_KEY, raw_value)

    assert client.get("/api/admin-settings/permissions/public", headers=admin_headers).status_code == 503
    assert client.get(GATED_ENDPOINT, headers=admin_headers).status_code == 503


# --- Roles page API (GET / list / PUT) ------------------------------------------------

def test_get_permissions_config_returns_merged_rows_without_writing(client, db, admin_headers):
    _store_permissions(db, LEGACY_ROWS)

    response = client.get(f"/api/admin-settings/{PERMISSIONS_KEY}", headers=admin_headers)

    assert response.status_code == 200, response.text
    body = response.json()
    assert body["key"] == PERMISSIONS_KEY
    rows = json.loads(body["value"])
    assert [row["feature"] for row in rows] == [row["feature"] for row in LEGACY_ROWS] + ["proctoring.admin"]
    assert json.loads(_stored_permissions_value(db)) == LEGACY_ROWS  # GET never writes


def test_list_settings_returns_merged_permissions_config(client, db, admin_headers):
    _store_permissions(db, LEGACY_ROWS)
    _store_setting(db, "allow_signup", "false")

    response = client.get("/api/admin-settings/", headers=admin_headers)

    assert response.status_code == 200, response.text
    by_key = {item["key"]: item for item in response.json()}
    assert by_key["allow_signup"]["value"] == "false"
    assert "proctoring.admin" in {row["feature"] for row in json.loads(by_key[PERMISSIONS_KEY]["value"])}


def test_get_permissions_config_returns_invalid_value_raw(client, db, admin_headers, monkeypatch):
    # Keeps the Roles page warning ("Stored permissions were invalid") reachable when the
    # E2E/pytest fallback lets the request through.
    monkeypatch.setattr(deps, "permission_defaults_enabled", lambda: True)
    _store_setting(db, PERMISSIONS_KEY, "not json")

    response = client.get(f"/api/admin-settings/{PERMISSIONS_KEY}", headers=admin_headers)

    assert response.status_code == 200
    assert response.json()["value"] == "not json"


def test_restore_defaults_save_keeps_proctoring_admin_and_logs_no_change(client, db, admin_user, admin_headers):
    _store_permissions(db, deps.DEFAULT_PERMISSION_ROWS)

    # Exactly what the Roles page sends after "Restore Defaults" + Save.
    response = client.put(
        f"/api/admin-settings/{PERMISSIONS_KEY}",
        headers=admin_headers,
        json={"value": json.dumps(LEGACY_ROWS)},
    )

    assert response.status_code == 200, response.text
    stored = json.loads(_stored_permissions_value(db))
    assert _row(stored, "proctoring.admin")["admin"] is True
    assert json.loads(response.json()["value"]) == stored
    assert client.get(GATED_ENDPOINT, headers=admin_headers).status_code == 200
    audit_actions = db.scalars(select(AuditLog.action).where(AuditLog.action == "ROLE_PERMISSIONS_UPDATED")).all()
    assert audit_actions == []


def test_explicit_false_saved_from_roles_page_denies_and_is_audited(client, db, admin_headers):
    _store_permissions(db, deps.DEFAULT_PERMISSION_ROWS)
    rows = [dict(row) for row in deps.DEFAULT_PERMISSION_ROWS]
    _row(rows, "proctoring.admin")["admin"] = False

    response = client.put(
        f"/api/admin-settings/{PERMISSIONS_KEY}",
        headers=admin_headers,
        json={"value": json.dumps(rows)},
    )

    assert response.status_code == 200, response.text  # not part of the admin floor
    assert client.get(GATED_ENDPOINT, headers=admin_headers).status_code == 403
    details = db.scalars(select(AuditLog.detail).where(AuditLog.action == "ROLE_PERMISSIONS_UPDATED")).all()
    assert details == ["role=ADMIN; removed=proctoring.admin"]


@pytest.mark.parametrize(
    "rows",
    [
        [],
        [{"feature": "System Settings", "admin": True, "instructor": False, "learner": False}],
        [
            {"feature": "Manage Roles", "admin": False, "instructor": False, "learner": False},
            {"feature": "System Settings", "admin": True, "instructor": False, "learner": False},
        ],
    ],
)
def test_put_permissions_config_still_enforces_admin_floor(client, db, admin_headers, rows):
    _store_permissions(db, deps.DEFAULT_PERMISSION_ROWS)

    response = client.put(
        f"/api/admin-settings/{PERMISSIONS_KEY}",
        headers=admin_headers,
        json={"value": json.dumps(rows)},
    )

    assert response.status_code == 400
    assert json.loads(_stored_permissions_value(db)) == deps.DEFAULT_PERMISSION_ROWS


def test_put_permissions_config_rejects_oversized_merged_value(client, db, admin_headers):
    _store_permissions(db, deps.DEFAULT_PERMISSION_ROWS)
    rows = [
        {"feature": "Manage Roles", "admin": True, "instructor": False, "learner": False},
        {"feature": "System Settings", "admin": True, "instructor": False, "learner": False},
    ] + [
        {"feature": f"Custom Feature {index:03d}", "admin": True, "instructor": False, "learner": False}
        for index in range(36)
    ]
    value = json.dumps(rows)
    assert len(value) <= 4096  # accepted by the request schema; too large once defaults are added

    response = client.put(f"/api/admin-settings/{PERMISSIONS_KEY}", headers=admin_headers, json={"value": value})

    assert response.status_code == 400


# --- bootstrap migration ----------------------------------------------------------------

def test_bootstrap_migration_creates_row_once_when_absent(client, db, admin_headers):
    _run_bootstrap_migration(db)
    first_value = _stored_permissions_value(db)
    _run_bootstrap_migration(db)

    count = len(db.scalars(select(SystemSettings.id).where(SystemSettings.key == PERMISSIONS_KEY)).all())
    assert count == 1
    assert _stored_permissions_value(db) == first_value
    rows = json.loads(first_value)
    assert {row["feature"] for row in rows} == {row["feature"] for row in deps.DEFAULT_PERMISSION_ROWS}
    assert _row(rows, "Manage Roles")["admin"] is True and _row(rows, "System Settings")["admin"] is True
    assert client.get("/api/admin-settings/permissions/public", headers=admin_headers).status_code == 200


@pytest.mark.parametrize(
    "existing_value", [json.dumps(LEGACY_ROWS), "not json", "[]"], ids=["customised", "invalid-json", "empty-list"]
)
def test_bootstrap_migration_never_overwrites_an_existing_row(db, existing_value):
    _store_setting(db, PERMISSIONS_KEY, existing_value)

    _run_bootstrap_migration(db)

    assert _stored_permissions_value(db) == existing_value


BOOTSTRAP_FROZEN_FEATURES = [
    "View Dashboard", "Manage Users", "Create Tests", "Edit Tests", "Delete Tests", "Manage Categories",
    "Manage Grading Scales", "Manage Question Pools", "Assign Schedules", "View Attempt Analysis", "Generate Reports",
    "Take Tests", "View Own Attempts", "View Own Schedule", "View Audit Log", "Manage Roles", "System Settings",
    "proctoring.admin",
]


def test_bootstrap_migration_frozen_rows_are_pinned_and_known_to_the_live_defaults():
    # A migration's rows are frozen at its revision: a feature added to the live defaults later is filled in at
    # runtime (merge_with_default_permission_rows), so the migration itself must never change to follow it.
    frozen = _load_bootstrap_migration().DEFAULT_PERMISSION_ROWS

    assert [row["feature"] for row in frozen] == BOOTSTRAP_FROZEN_FEATURES
    for row in frozen:
        assert set(row) == {"feature", "admin", "instructor", "learner"}
        assert all(isinstance(row[role], bool) for role in ("admin", "instructor", "learner"))
    live_features = {row["feature"] for row in deps.DEFAULT_PERMISSION_ROWS}
    assert set(BOOTSTRAP_FROZEN_FEATURES) <= live_features


# --- maintenance -------------------------------------------------------------------------

def test_maintenance_public_returns_off_when_unset(client):
    response = client.get("/api/admin-settings/maintenance/public")

    assert response.status_code == 200
    assert response.json() == {"mode": "off", "banner": ""}


def test_maintenance_public_treats_unknown_mode_as_off_like_the_middleware(client, db):
    _store_setting(db, "maintenance_mode", "sometimes")

    response = client.get("/api/admin-settings/maintenance/public")

    assert response.json() == {"mode": "off", "banner": ""}
    assert app_main._maintenance_blocks_request("sometimes", "POST", "/api/attempts/", "LEARNER") is False


def test_maintenance_public_reports_configured_mode_and_banner(client, db):
    _store_setting(db, "maintenance_mode", "read-only")
    _store_setting(db, "maintenance_banner", "Back at 18:00")

    response = client.get("/api/admin-settings/maintenance/public")

    assert response.json() == {"mode": "read-only", "banner": "Back at 18:00"}
