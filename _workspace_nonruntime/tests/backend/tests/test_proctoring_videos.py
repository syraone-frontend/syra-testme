"""Proctoring video readiness rules.

Cloudflare video storage was removed in 140b107 (Vimeo is the remote provider now),
so these tests pin the same invariant on the Vimeo code paths: a recording that is
still processing must never be reported as ready to stream.
"""
import asyncio

import src.app.modules.proctoring.routes_public as proctoring_routes
from src.app.services.vimeo_media import infer_vimeo_ready_to_stream

ATTEMPT_ID = "37d0acab-29f7-46d6-944a-e5bbeef8dbb5"
EMBED_URL = "https://player.vimeo.com/video/111?h=xy"


def test_infer_vimeo_ready_to_stream_blocks_unfinished_transcode():
    # Vimeo can already report the video "available" while the transcode is still running.
    assert infer_vimeo_ready_to_stream(transcode_status="in_progress", video_status="available") is False
    assert infer_vimeo_ready_to_stream(transcode_status="complete", video_status="transcoding") is True


def test_normalize_saved_video_meta_blocks_processing_vimeo_recordings():
    item = proctoring_routes._normalize_saved_video_meta({
        "provider": "vimeo",
        "name": "clip.webm",
        "source": "camera",
        "playback_url": EMBED_URL,
        "status": "processing",
    })

    assert item is not None
    assert item["ready_to_stream"] is False
    assert item["status"] == "processing"


def test_normalize_saved_video_meta_drops_removed_cloudflare_provider():
    item = proctoring_routes._normalize_saved_video_meta({
        "provider": "cloudflare",
        "name": "clip.m3u8",
        "source": "camera",
        "playback_url": "https://example.com/video.m3u8",
        "status": "ready",
        "ready_to_stream": True,
    })

    assert item is None


def test_build_vimeo_video_info_marks_processing_uploads_unplayable(tmp_path, monkeypatch):
    clip = tmp_path / "clip.webm"
    clip.write_bytes(b"abc")

    async def fake_upload(file_path, *, filename, source, client=None):
        return {
            "provider": "vimeo",
            "name": filename,
            "uid": "111",
            "uri": "/videos/111",
            "playback_url": EMBED_URL,
            "status": "processing",
            "ready_to_stream": False,
        }

    monkeypatch.setattr(proctoring_routes, "upload_video_to_vimeo", fake_upload)
    file_info = asyncio.run(
        proctoring_routes._build_vimeo_video_info(
            ATTEMPT_ID,
            session_id="session-1",
            source="camera",
            filename="clip.webm",
            file_path=clip,
            recording_started_at=None,
            recording_stopped_at=None,
        )
    )

    assert file_info["provider"] == "vimeo"
    assert file_info["ready_to_stream"] is False
    assert file_info["status"] == "processing"
