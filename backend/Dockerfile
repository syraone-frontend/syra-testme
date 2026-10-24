FROM python:3.11-slim-bookworm AS base

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1

WORKDIR /app

# System deps for OpenCV, YOLO, Tesseract OCR
RUN apt-get update && apt-get install -y --no-install-recommends \
    libgl1 \
    libglib2.0-0 \
    libgomp1 \
    tesseract-ocr \
    tesseract-ocr-ara \
    curl && \
    rm -rf /var/lib/apt/lists/*

# ── Python dependencies (cached layer) ──────────────────
COPY backend/requirements.txt ./requirements.txt
COPY backend/constraints.txt ./constraints.txt
RUN pip install --no-cache-dir --default-timeout=180 --retries 10 -r requirements.txt -c constraints.txt

# ── DeepFace Facenet512 weights (cached layer) ──────────
# Baked in so the first identity check after a deploy does not download ~90 MB from GitHub.
# deepface keeps weights in $DEEPFACE_HOME/.deepface/weights and only downloads a missing file;
# with the folders and the file present it writes nothing, so a read-only copy is enough for appuser.
ENV DEEPFACE_HOME=/opt/deepface
RUN mkdir -p /opt/deepface && \
    python -c "from deepface import DeepFace; DeepFace.build_model(model_name='Facenet512')" && \
    test -s /opt/deepface/.deepface/weights/facenet512_weights.h5 && \
    chmod -R a+rX /opt/deepface

# ── Application code ────────────────────────────────────
COPY backend/src/ ./src/
COPY backend/scripts/ ./scripts/
COPY backend/alembic/ ./alembic/
COPY backend/alembic.ini ./alembic.ini
COPY config.yaml ./config.yaml
COPY backend/yolov8n-face.pt ./yolov8n-face.pt
COPY backend/yolov8n.pt ./yolov8n.pt

# ── OpenCV cascades for DeepFace ───────────────────────
# OpenCV 5 wheels ship no cv2/data/*.xml, but DeepFace's "opencv" detector loads the frontal-face
# and eye cascades from there; without them every DeepFace call fails and identity matching falls
# back to MediaPipe landmarks, which let different people pass. Copy the vendored files in and
# fail the build unless both load and DeepFace's detector builds.
RUN python -c "import shutil, sys, cv2; from pathlib import Path; \
src = Path('/app/src/app/detection/data'); dst = Path(cv2.__file__).parent / 'data'; dst.mkdir(exist_ok=True); \
names = ('haarcascade_frontalface_default.xml', 'haarcascade_eye.xml'); \
[shutil.copyfile(src / name, dst / name) for name in names]; \
empty = [name for name in names if cv2.CascadeClassifier(str(dst / name)).empty()]; \
sys.exit(f'OpenCV cascades in {dst} did not load: {empty}') if empty else None; \
from deepface.models.face_detection.OpenCv import OpenCvClient; OpenCvClient(); \
print('OpenCV cascades for DeepFace installed in', dst)"

# ── Storage directories ────────────────────────────────
RUN mkdir -p /app/storage/videos /app/storage/evidence \
             /app/storage/identity /app/storage/reports \
             /app/storage/video_chunks

# ── Non-root user for security ─────────────────────────
RUN groupadd --gid 1000 appuser && \
    useradd --create-home --uid 1000 --gid appuser --shell /bin/bash appuser && \
    mkdir -p /home/appuser/.cache/fontconfig \
             /home/appuser/.config/matplotlib \
             /home/appuser/.config/Ultralytics && \
    chown -R appuser:appuser /app /home/appuser
ENV HOME=/home/appuser \
    XDG_CACHE_HOME=/home/appuser/.cache \
    MPLCONFIGDIR=/home/appuser/.config/matplotlib \
    YOLO_CONFIG_DIR=/home/appuser/.config/Ultralytics
USER appuser

EXPOSE 8000

HEALTHCHECK --interval=15s --timeout=10s --start-period=120s --retries=10 \
    CMD curl -f http://127.0.0.1:8000/api/health/db || exit 1

# Production: gunicorn with uvicorn workers for proper process management.
# Do not use --preload here: the SQLAlchemy engine is created at import time,
# and preloading would fork worker processes after the engine/pool already
# exists in the master process. That leads to inherited DB connections and
# intermittent request stalls under load.
# Live WebSocket monitoring state (_live_viewers) is process-local, so admin
# live-monitoring may degrade with >1 worker if sticky sessions are not used.
# All other state (AI inference, proctoring sessions) is handled by Celery workers,
# making multi-worker safe for general API traffic.
ENV WORKERS=4
CMD ["sh", "-c", "alembic upgrade head && gunicorn src.app.main:app -k uvicorn.workers.UvicornWorker --bind 0.0.0.0:8000 --workers ${WORKERS} --timeout 600 --graceful-timeout 120 --keep-alive 5 --access-logfile - --error-logfile - --forwarded-allow-ips '*'"]
