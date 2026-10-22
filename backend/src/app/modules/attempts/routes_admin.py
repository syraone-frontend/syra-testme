from fastapi import APIRouter, Depends
from sqlalchemy import select

from ...api.deps import get_db_dep, require_permission
from ...api.routes.testing import require_local_testing_stack
from ...models import Attempt, Exam, RoleEnum, User
from ...schemas import Message
from sqlalchemy.orm import Session

router = APIRouter()


@router.delete("/purge", response_model=Message, dependencies=[Depends(require_local_testing_stack)])
def purge_all_attempts(
    db: Session = Depends(get_db_dep),
    current: User = Depends(require_permission("View Attempt Analysis", RoleEnum.ADMIN)),
) -> Message:
    """Test-environment cleanup: delete the attempts (and cascaded proctoring/answer data) on the caller's own
    exams. Only available on local stacks with E2E seeding switched on; it never touches other admins' data."""
    own_exam_ids = select(Exam.id).where(Exam.created_by_id == current.id)
    deleted = db.query(Attempt).filter(Attempt.exam_id.in_(own_exam_ids)).delete(synchronize_session=False)
    db.commit()
    return Message(detail=f"Deleted {deleted} attempt(s)")
