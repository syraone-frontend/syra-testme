"""Course nodes scoped to their owner.

A test always lives on a node of a course its author owns. A test created without a node goes to the
author's own default course ("General" / "Module 1", DRAFT so learners never see it as a course), and a
test may only be moved onto a node of a course the author created.
"""
from __future__ import annotations

import uuid
from datetime import datetime, timezone

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..models import Course, CourseStatus, Node

DEFAULT_COURSE_TITLE = "General"
DEFAULT_COURSE_DESCRIPTION = "Auto-created course"  # same marker as the old single auto-created course
DEFAULT_NODE_TITLE = "Module 1"


def node_owner_id(db: Session, node: Node) -> uuid.UUID | None:
    course = node.course if node.course is not None else db.get(Course, node.course_id)
    return course.created_by_id if course is not None else None


def node_is_owned_by(db: Session, node: Node, owner_id: uuid.UUID | None) -> bool:
    return owner_id is not None and node_owner_id(db, node) == owner_id


def find_owner_default_course(db: Session, owner_id: uuid.UUID) -> Course | None:
    # Two concurrent first-time creates can both add a default course; the oldest one wins here.
    return db.scalars(
        select(Course)
        .where(
            Course.created_by_id == owner_id,
            Course.title == DEFAULT_COURSE_TITLE,
            Course.description == DEFAULT_COURSE_DESCRIPTION,
        )
        .order_by(Course.created_at.asc(), Course.id.asc())
        .limit(1)
    ).first()


def ensure_owner_default_node(db: Session, owner_id: uuid.UUID, *, now: datetime | None = None) -> Node:
    """Return the first node of the owner's default course, creating either as needed. Flushes, never commits."""
    now = now or datetime.now(timezone.utc)
    course = find_owner_default_course(db, owner_id)
    if course is None:
        course = Course(
            title=DEFAULT_COURSE_TITLE,
            description=DEFAULT_COURSE_DESCRIPTION,
            status=CourseStatus.DRAFT,
            created_by_id=owner_id,
            created_at=now,
            updated_at=now,
        )
        db.add(course)
        db.flush()
    node = db.scalars(
        select(Node)
        .where(Node.course_id == course.id)
        .order_by(Node.order.asc(), Node.created_at.asc(), Node.id.asc())
        .limit(1)
    ).first()
    if node is None:
        node = Node(course_id=course.id, title=DEFAULT_NODE_TITLE, order=0, created_at=now, updated_at=now)
        db.add(node)
        db.flush()
    return node


def resolve_owned_node(
    db: Session,
    *,
    owner_id: uuid.UUID,
    node_id: uuid.UUID | None,
    current_node_id: uuid.UUID | None = None,
) -> Node:
    """Resolve the node a test of ``owner_id`` goes on.

    - ``node_id`` None: the owner's default node.
    - ``node_id`` equal to ``current_node_id``: the test keeps its node, even one owned by someone else
      (tests already on such nodes are re-saved with their node id on every edit).
    - otherwise the node must belong to a course created by ``owner_id``. A foreign node gets the same
      404 as a missing one, so node ids of other owners cannot be probed.
    """
    if node_id is None:
        return ensure_owner_default_node(db, owner_id)
    node = db.get(Node, node_id)
    if node is not None and current_node_id is not None and node.id == current_node_id:
        return node
    if node is None or not node_is_owned_by(db, node, owner_id):
        # Imported here: modules.tests.service imports the tests repository, which imports this module.
        from ..modules.tests.service import TestServiceError

        raise TestServiceError(code="NOT_FOUND", message="Node not found", status_code=404)
    return node
