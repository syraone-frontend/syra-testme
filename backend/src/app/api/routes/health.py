from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import text
from sqlalchemy.orm import Session

from ...core.i18n import translate as _t
from ...services.proctoring_readiness import identity_matching_status, inference_worker_status, video_storage_status
from ..deps import get_db_dep

router = APIRouter()


@router.get("/health")
def health():
    """Always 200 "ok": readiness is reported, never enforced, so no healthcheck can restart a container."""
    storage = video_storage_status()
    return {
        "status": "ok",
        # provider and configured only: the reason names env vars, which stay out of the public body.
        "video_storage": {"provider": storage["provider"], "configured": storage["configured"]},
        "inference_worker": inference_worker_status(),
        # engine only: the reason names filesystem paths, which stay out of the public body (logged at boot).
        "identity_matching": {"engine": identity_matching_status()["engine"]},
    }


@router.get("/health/db")
def health_db(db: Session = Depends(get_db_dep)):
    try:
        db.execute(text("SELECT 1"))
        return {"status": "ok"}
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=_t("database_unavailable"),
        ) from exc
