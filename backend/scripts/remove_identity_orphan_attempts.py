"""Remove the attempts that the never-verified-attempt bug scored 0 % at timeout (dry run by default).

Run inside the Docker backend container, after the image containing src/app/ops/identity_orphans_repair.py is deployed:
  python scripts/remove_identity_orphan_attempts.py --since 2026-08-17
  python scripts/remove_identity_orphan_attempts.py --since 2026-08-17 --apply --backup-json /app/storage/repair/identity-orphans.json

Exit codes: 0 done / nothing to do, 1 usage error, 2 aborted or something was left untouched.
See src/app/ops/identity_orphans_repair.py.
"""
import os
import sys

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

from src.app.ops.identity_orphans_repair import main  # noqa: E402

if __name__ == "__main__":
    # Titles and names may hold any script; a console that cannot encode them must not crash the report.
    for stream in (sys.stdout, sys.stderr):
        try:
            stream.reconfigure(errors="backslashreplace")
        except (AttributeError, ValueError):
            pass
    sys.exit(main())
