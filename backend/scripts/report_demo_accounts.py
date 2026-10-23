"""Report the accounts that scripts created with public default passwords (read-only, no password checks).

Run inside the Docker backend container:
  python scripts/report_demo_accounts.py
  python scripts/report_demo_accounts.py --json

Logic: src/app/ops/demo_accounts.py.
"""
import os
import sys

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

from src.app.ops.demo_accounts import main  # noqa: E402

if __name__ == "__main__":
    sys.exit(main())
