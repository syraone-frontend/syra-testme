import base64
import re
import zlib
from datetime import datetime, timezone
from uuid import UUID

from src.app.models import (
    Attempt,
    AttemptStatus,
    Category,
    CategoryType,
    Exam,
    ExamStatus,
    ExamType,
    ProctoringEvent,
    RoleEnum,
    SeverityEnum,
    User,
)
from src.app.modules.reports.service import (
    ReportService,
    _format_report_datetime,
    _humanize_code,
    _test_type_label,
)


def _pdf_text(pdf: bytes) -> bytes:
    """Decode reportlab page streams (/ASCII85Decode /FlateDecode)."""
    chunks = []
    for match in re.finditer(rb"stream\r?\n(.*?)endstream", pdf, re.S):
        data = match.group(1).strip()
        if data.endswith(b"~>"):
            data = base64.a85decode(data[:-2])
        try:
            data = zlib.decompress(data)
        except zlib.error:
            pass
        chunks.append(data)
    return b"\n".join(chunks)


def test_report_label_helpers():
    assert _humanize_code(AttemptStatus.IN_PROGRESS) == "In Progress"
    assert _humanize_code(None) == "N/A"
    assert _humanize_code("", "Unknown") == "Unknown"
    assert _test_type_label(ExamType.MCQ) == "Single Choice"
    assert _test_type_label(ExamType.MULTI) == "Multiple Choice"
    assert _test_type_label(ExamType.TEXT) == "Essay"
    assert _test_type_label(ExamType.TRUEFALSE) == "True / False"
    assert _test_type_label(ExamType.ORDERING) == "Ordering"
    assert _test_type_label(ExamType.FILLINBLANK) == "Fill in the Blanks"
    assert _test_type_label(ExamType.MATCHING) == "Matching"
    assert _test_type_label("NEW_KIND") == "New Kind"
    aware = datetime(2026, 10, 22, 14, 38, 51, 123456, tzinfo=timezone.utc)
    assert _format_report_datetime(aware) == "2026-10-22 14:38"
    assert _format_report_datetime(aware.replace(tzinfo=None)) == "2026-10-22 14:38"
    assert _format_report_datetime(None) == "N/A"


def test_test_report_rows_are_human_readable():
    exam = Exam(
        title="U",
        type=ExamType.MULTI,
        status=ExamStatus.CLOSED,
        time_limit=None,
        max_attempts=2,
        passing_score=None,
    )
    exam.admin_config = None
    exam.category = Category(name="Safety", type=CategoryType.TEST)
    attempt = Attempt(
        status=AttemptStatus.IN_PROGRESS,
        score=None,
        started_at=datetime(2026, 10, 22, 14, 38, 51, 123456, tzinfo=timezone.utc),
        submitted_at=None,
        precheck_passed_at=None,
        id_verified=False,
        lighting_score=None,
    )
    attempt.user = User(name="L", user_id="L1", email="l@example.com", role=RoleEnum.LEARNER, hashed_password="x")
    svc = ReportService(repository=None)

    summary = svc._test_report_summary_rows(exam, [attempt])
    rows = svc._test_report_attempt_rows(attempt, [])

    assert summary[0] == ["Type", "Multiple Choice", "Status", "Draft"]
    assert summary[1] == ["Category", "Safety", "Time limit", "No limit"]
    assert ["Status", "In Progress"] in rows
    assert ["Started", "2026-10-22 14:38"] in rows
    assert ["Submitted", "N/A"] in rows
    for row in summary + rows:
        for cell in row:
            text = str(cell)
            for bad in ("ExamType.", "ExamStatus.", "AttemptStatus.", "None min"):
                assert bad not in text


def test_test_report_pdf_endpoint_has_no_enum_reprs(client, admin_headers, admin_user, learner_user, db):
    created = client.post(
        "/api/admin/tests/",
        headers=admin_headers,
        json={
            "name": "PDF Labels",
            "type": "MCQ",
            "time_limit_minutes": 45,
            "attempts_allowed": 2,
            "passing_score": 70,
        },
    )
    assert created.status_code == 201
    exam_id = created.json()["id"]
    question = client.post(
        "/api/questions/",
        headers=admin_headers,
        json={
            "exam_id": exam_id,
            "question_type": "MCQ",
            "text": "What color is the sky?",
            "options": ["Blue", "Green"],
            "correct_answer": "A",
            "points": 1,
            "order": 0,
        },
    )
    assert question.status_code == 200
    published = client.post(f"/api/admin/tests/{exam_id}/publish", headers=admin_headers)
    assert published.status_code == 200

    category = Category(name="Safety", type=CategoryType.TEST, created_by_id=admin_user.id)
    db.add(category)
    db.commit()
    exam = db.get(Exam, UUID(exam_id))
    exam.category_id = category.id
    attempt = Attempt(
        exam_id=exam.id,
        user_id=learner_user.id,
        status=AttemptStatus.GRADED,
        score=75.0,
        started_at=datetime(2026, 10, 22, 14, 38, 51, 123456, tzinfo=timezone.utc),
        submitted_at=datetime(2026, 10, 22, 15, 5, 9, 654321, tzinfo=timezone.utc),
    )
    db.add(attempt)
    db.commit()
    db.add(ProctoringEvent(attempt_id=attempt.id, event_type="FACE_NOT_DETECTED", severity=SeverityEnum.HIGH, detail="x"))
    db.commit()

    response = client.get(f"/api/reports/test/{exam_id}/pdf", headers=admin_headers)

    assert response.status_code == 200
    assert response.headers["content-type"].startswith("application/pdf")
    assert response.content.startswith(b"%PDF")
    text = _pdf_text(response.content)
    for bad in (b"ExamType.", b"ExamStatus.", b"AttemptStatus.", b"None min", str(category.id).encode(), b".123456", b"+00:00"):
        assert bad not in text
    for good in (b"Single Choice", b"Published", b"Graded", b"45 min", b"Safety", b"Face Not Detected", b"2026-10-22 14:38"):
        assert good in text
