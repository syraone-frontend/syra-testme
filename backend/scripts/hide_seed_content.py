"""Hide the seed content that seed_mass_data.py left in a real database (dry run by default).

Run inside the Docker backend container, after the image containing src/app/ops/seed_cleanup.py is deployed:
  python scripts/hide_seed_content.py --tag 20260407131958 [--survey-id <uuid> ...] [--publish-general]
  python scripts/hide_seed_content.py --tag 20260407131958 [--survey-id <uuid> ...] [--publish-general] --apply

Exit codes: 0 done / nothing to do, 1 usage error, 2 aborted and rolled back. See src/app/ops/seed_cleanup.py.
"""
import os
import sys

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

from src.app.ops.seed_cleanup import main  # noqa: E402

if __name__ == "__main__":
    # Titles may hold any script; a console that cannot encode them must not crash the report.
    for stream in (sys.stdout, sys.stderr):
        try:
            stream.reconfigure(errors="backslashreplace")
        except (AttributeError, ValueError):
            pass
    sys.exit(main())
