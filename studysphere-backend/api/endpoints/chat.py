from fastapi import APIRouter, Depends, Query, Request, status
from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from api.dependencies import get_current_user, get_membership, require_admin
from api.websockets import manager
from core.rate_limit import limiter
from db.database import get_db, run_db
from models.chat_message import ChatMessage
from models.user import User
from models.workspace import WorkspaceMember
from schemas.chat import ChatAccepted, ChatHistoryResponse, ChatMessageResponse, ChatRequest
from services.agent_service import clear_semantic_cache, start_agent_run

router = APIRouter()


@router.post("/{workspace_id}/chat", response_model=ChatAccepted, status_code=status.HTTP_202_ACCEPTED)
@limiter.limit("20/minute")
async def send_message(
    request: Request,
    body: ChatRequest,
    member: WorkspaceMember = Depends(get_membership),
    current_user: User = Depends(get_current_user),
):
    """Stores the question and starts the agent in the background.

    Returns immediately; progress, streamed tokens and the final answer arrive over the
    workspace WebSocket tagged with the returned `run_id`.
    """
    text = body.message.strip()

    def _save(db: Session) -> ChatMessage:
        msg = ChatMessage(
            workspace_id=member.workspace_id,
            user_id=current_user.id,
            sender_name=current_user.username,
            role="user",
            message=text,
        )
        db.add(msg)
        db.commit()
        db.refresh(msg)
        return msg

    msg = await run_db(_save)
    run_id = start_agent_run(member.workspace_id, text, msg.id)
    await manager.broadcast(
        member.workspace_id,
        {
            "event": "new_message",
            "message": ChatMessageResponse.model_validate(msg).model_dump(mode="json"),
            "client_id": body.client_id,
            "run_id": run_id,
        },
    )
    return ChatAccepted(run_id=run_id, user_message_id=msg.id)


@router.get("/{workspace_id}/messages", response_model=ChatHistoryResponse)
def get_messages(
    before_id: int | None = Query(default=None, ge=1),
    limit: int = Query(default=40, ge=1, le=100),
    member: WorkspaceMember = Depends(get_membership),
    db: Session = Depends(get_db),
):
    stmt = select(ChatMessage).where(ChatMessage.workspace_id == member.workspace_id)
    if before_id:
        stmt = stmt.where(ChatMessage.id < before_id)
    rows = db.scalars(stmt.order_by(ChatMessage.id.desc()).limit(limit + 1)).all()
    has_more = len(rows) > limit
    rows = list(reversed(rows[:limit]))
    return ChatHistoryResponse(messages=[ChatMessageResponse.model_validate(r) for r in rows], has_more=has_more)


@router.delete("/{workspace_id}/messages", status_code=status.HTTP_204_NO_CONTENT)
async def clear_messages(member: WorkspaceMember = Depends(require_admin)):
    def _clear(db: Session) -> None:
        db.execute(delete(ChatMessage).where(ChatMessage.workspace_id == member.workspace_id))
        db.commit()
        clear_semantic_cache(db, member.workspace_id)

    await run_db(_clear)
    await manager.broadcast(member.workspace_id, {"event": "chat_cleared"})
