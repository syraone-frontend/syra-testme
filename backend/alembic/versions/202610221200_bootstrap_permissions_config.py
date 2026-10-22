"""bootstrap the permissions_config system setting when it is absent

Without a 'permissions_config' row every permission-gated endpoint answers 503
(deps.load_permission_rows fails closed outside E2E/pytest since d49b26b), and
only scripts/reset_permissions.py used to create it. This data migration
creates the row from the default role matrix exactly once, for databases that
never had one. An existing row (default, customised or invalid) is never
touched, and the runtime still fails closed if the row disappears later.

Revision ID: 202610221200
Revises: 202608101735
Create Date: 2026-10-22 12:00:00
"""
from __future__ import annotations

import json
import uuid

from alembic import op
import sqlalchemy as sa


revision = "202610221200"
down_revision = "202608101735"
branch_labels = None
depends_on = None

PERMISSIONS_CONFIG_KEY = "permissions_config"
# Frozen copy of api/deps.py DEFAULT_PERMISSION_ROWS at this revision. Do not import
# the live constant: a migration must write the same row whenever it runs. Features
# added later are filled in at runtime by deps.merge_with_default_permission_rows.
DEFAULT_PERMISSION_ROWS = [
    {"feature": "View Dashboard", "admin": True, "instructor": True, "learner": True},
    {"feature": "Manage Users", "admin": True, "instructor": False, "learner": False},
    {"feature": "Create Tests", "admin": True, "instructor": False, "learner": False},
    {"feature": "Edit Tests", "admin": True, "instructor": False, "learner": False},
    {"feature": "Delete Tests", "admin": True, "instructor": False, "learner": False},
    {"feature": "Manage Categories", "admin": True, "instructor": False, "learner": False},
    {"feature": "Manage Grading Scales", "admin": True, "instructor": False, "learner": False},
    {"feature": "Manage Question Pools", "admin": True, "instructor": False, "learner": False},
    {"feature": "Assign Schedules", "admin": True, "instructor": False, "learner": False},
    {"feature": "View Attempt Analysis", "admin": True, "instructor": True, "learner": False},
    {"feature": "Generate Reports", "admin": True, "instructor": False, "learner": False},
    {"feature": "Take Tests", "admin": False, "instructor": False, "learner": True},
    {"feature": "View Own Attempts", "admin": True, "instructor": True, "learner": True},
    {"feature": "View Own Schedule", "admin": True, "instructor": True, "learner": True},
    {"feature": "View Audit Log", "admin": True, "instructor": False, "learner": False},
    {"feature": "Manage Roles", "admin": True, "instructor": False, "learner": False},
    {"feature": "System Settings", "admin": True, "instructor": False, "learner": False},
    {"feature": "proctoring.admin", "admin": True, "instructor": False, "learner": False},
]


def upgrade() -> None:
    bind = op.get_bind()
    params = {"key": PERMISSIONS_CONFIG_KEY, "value": json.dumps(DEFAULT_PERMISSION_ROWS)}
    if bind.dialect.name == "postgresql":
        # Atomic insert-if-absent; system_settings.key is UNIQUE (initial schema).
        bind.execute(
            sa.text(
                "INSERT INTO system_settings (id, key, value, updated_at) "
                "VALUES (gen_random_uuid(), :key, :value, CURRENT_TIMESTAMP) "
                "ON CONFLICT (key) DO NOTHING"
            ),
            params,
        )
        return
    exists = bind.execute(
        sa.text("SELECT 1 FROM system_settings WHERE key = :key"),
        {"key": PERMISSIONS_CONFIG_KEY},
    ).first()
    if exists is None:
        bind.execute(
            sa.text(
                "INSERT INTO system_settings (id, key, value, updated_at) "
                "VALUES (:id, :key, :value, CURRENT_TIMESTAMP)"
            ),
            {**params, "id": str(uuid.uuid4())},
        )


def downgrade() -> None:
    # Intentionally left in place: removing the row would 503 every gated endpoint.
    return None
