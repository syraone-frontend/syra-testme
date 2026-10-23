from datetime import datetime, timedelta, timezone

import pytest
from sqlalchemy import event

from src.app.models import Attempt, AttemptStatus, Course, CourseStatus, Exam, ExamStatus, ExamType, Node
from src.app.modules.attempts import routes_public as attempts_routes

ROWS = 16


@pytest.fixture()
def no_attempt_list_cache(monkeypatch):
    """Make every list call hit the database, so the statement count means something."""
    monkeypatch.setattr(
        attempts_routes._attempt_list_cache,
        "get_or_compute",
        lambda key, compute: compute(),
    )


@pytest.fixture()
def count_statements(session_factory):
    engine = session_factory.kw["bind"]
    statements: list[str] = []

    def _before_cursor_execute(conn, cursor, statement, parameters, context, executemany):
        statements.append(statement)

    event.listen(engine, "before_cursor_execute", _before_cursor_execute)
    try:
        def _count(fn) -> int:
            statements.clear()
            fn()
            return len(statements)

        yield _count
    finally:
        event.remove(engine, "before_cursor_execute", _before_cursor_execute)


@pytest.fixture()
def owned_exam(db, admin_user):
    now = datetime.now(timezone.utc)
    course = Course(
        title="Query Count Course",
        description="Attempt list query count",
        status=CourseStatus.DRAFT,
        created_by_id=admin_user.id,
        created_at=now,
        updated_at=now,
    )
    db.add(course)
    db.flush()
    node = Node(course_id=course.id, title="Module 1", order=0, created_at=now, updated_at=now)
    db.add(node)
    db.flush()
    exam = Exam(
        node_id=node.id,
        title="Query Count Exam",
        type=ExamType.MCQ,
        status=ExamStatus.OPEN,
        max_attempts=50,
        created_by_id=admin_user.id,
        created_at=now,
        updated_at=now,
    )
    db.add(exam)
    db.commit()
    return exam


@pytest.fixture()
def add_attempts(db, owned_exam, learner_user):
    created = 0

    def _add(n: int) -> None:
        nonlocal created
        now = datetime.now(timezone.utc)
        for _ in range(n):
            created += 1
            db.add(
                Attempt(
                    exam_id=owned_exam.id,
                    user_id=learner_user.id,
                    status=AttemptStatus.SUBMITTED,
                    score=50.0 + created,
                    grade="B",
                    started_at=now - timedelta(minutes=30),
                    submitted_at=now - timedelta(minutes=5),
                    identity_verified=True,
                    precheck_passed_at=now - timedelta(minutes=31),
                    lighting_score=0.8,
                    id_text={"lines": ["ID 123"]},
                    sections_finished=["s1"],
                    selfie_path=f"identity/selfie_{created}.bin",
                    id_doc_path=f"identity/id_{created}.bin",
                    created_at=now - timedelta(seconds=created),
                    updated_at=now,
                )
            )
        db.commit()

    return _add


def _assert_query_count_is_flat(client, headers, add_attempts, count_statements):
    url = "/api/attempts/?skip=0&limit=200"

    add_attempts(1)
    warm_up = client.get(url, headers=headers)  # first call pays one-time statements
    assert warm_up.status_code == 200
    assert len(warm_up.json()["items"]) == 1

    def _call(expected_rows: int):
        response = client.get(url, headers=headers)
        assert response.status_code == 200
        body = response.json()
        assert len(body["items"]) == expected_rows
        return body

    one_row = count_statements(lambda: _call(1))

    add_attempts(ROWS - 1)
    many_rows_body = {}
    many_rows = count_statements(lambda: many_rows_body.update(_call(ROWS)))

    first = many_rows_body["items"][0]
    assert first["selfie_path"].startswith("identity/selfie_")
    assert first["id_doc_path"].startswith("identity/id_")
    assert first["id_text"] == {"lines": ["ID 123"]}
    assert first["sections_finished"] == ["s1"]
    assert first["lighting_score"] == 0.8
    assert first["precheck_passed_at"] is not None

    assert many_rows == one_row, f"{ROWS} rows ran {many_rows} statements, 1 row ran {one_row}"


def test_staff_attempt_list_query_count_does_not_grow_with_rows(
    client, admin_headers, no_attempt_list_cache, add_attempts, count_statements
):
    _assert_query_count_is_flat(client, admin_headers, add_attempts, count_statements)


def test_learner_attempt_list_query_count_does_not_grow_with_rows(
    client, learner_headers, no_attempt_list_cache, add_attempts, count_statements
):
    _assert_query_count_is_flat(client, learner_headers, add_attempts, count_statements)
