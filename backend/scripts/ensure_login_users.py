"""Ensure the default login users exist for local, demo and staging stacks.

Run from the backend folder, or inside the Docker backend container:
  python scripts/ensure_login_users.py

Production-like stacks (APP_ENV=production or a non-local database) never create an account with a default
password, never re-activate a disabled account and never reset a password. A missing account is created there only
when its variable holds an explicit password of at least 12 characters that is not one of the public defaults.
Logic and rules: src/app/ops/login_users.py. Audit existing accounts with scripts/report_demo_accounts.py.

Environment:
  SYRA_ADMIN_PASSWORD, SYRA_INSTRUCTOR_PASSWORD, SYRA_STUDENT_PASSWORD, SYRA_FRANCPHONE_PASSWORD
  SYRA_RESET_LOGIN_PASSWORDS=1|0   (default 1 on local stacks; ignored with a warning in production)
"""
import logging
import os
import sys

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

from src.app.ops.login_users import main  # noqa: E402

if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s [%(name)s] %(message)s")
    sys.exit(main())
