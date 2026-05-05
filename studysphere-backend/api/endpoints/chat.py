from fastapi import APIRouter, Depends, HTTPException, Request
from sqlalchemy.orm import Session
from pydantic import BaseModel
from api.dependencies import get_db, get_current_user
from fastapi.concurrency import run_in_threadpool
from models.user import User
from models.workspace import Workspace, WorkspaceMember
from models.chat_message import ChatMessage
from services.agent_service import run_study_agent
from api.websockets import manager
from core.rate_limit import limiter

router = APIRouter()

class ChatRequest(BaseModel):
    message: str

class ChatResponse(BaseModel):
    reply: str

@router.post("/{workspace_id}/chat", response_model=ChatResponse)
@limiter.limit("10/minute")
async def chat_with_agent(
    workspace_id: int,
    request: Request,
    chat_request: ChatRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user)
):
    # 1. Verify the workspace exists and the user has access to it (RBAC)
    member = db.query(WorkspaceMember).filter(
        WorkspaceMember.workspace_id == workspace_id,
        WorkspaceMember.user_id == current_user.id
    ).first()
    
    if not member:
        raise HTTPException(status_code=403, detail="You must be a member of this workspace to chat.")

    # 2. Save user message to memory
    user_msg = ChatMessage(
        workspace_id=workspace_id,
        user_id=current_user.id,
        sender_name=current_user.username,
        role="user",
        message=chat_request.message
    )
    db.add(user_msg)
    db.commit()

    # 3. Trigger the LangGraph Agentic Workflow
    try:
        # Broadcast the user's question first
        await manager.broadcast_to_workspace(workspace_id, {
            "event": "new_message", 
            "message": chat_request.message, 
            "sender": current_user.username
        })
        
        # Run synchronous LangGraph inside a threadpool so it doesn't block the WebSocket event loop
        ai_reply = await run_in_threadpool(run_study_agent, workspace_id, chat_request.message)
        
        # Save AI reply to memory
        ai_msg = ChatMessage(
            workspace_id=workspace_id,
            user_id=None,
            sender_name="StudySphere AI",
            role="ai",
            message=ai_reply
        )
        db.add(ai_msg)
        db.commit()
        
        # Broadcast the AI's reply
        await manager.broadcast_to_workspace(workspace_id, {
            "event": "new_message", 
            "message": ai_reply, 
            "sender": "StudySphere AI"
        })
        
        return ChatResponse(reply=ai_reply)
    except Exception as e:
        print(f"Agent Error: {e}")
        error_msg = str(e)
        if "429" in error_msg or "exhausted" in error_msg.lower():
            detail = "Gemini Rate Limit Exceeded: You are sending too many requests too quickly (Free Tier Limit). Please wait a few seconds before trying again."
        else:
            detail = f"The AI Agent encountered an error while processing your request: {error_msg}"
        raise HTTPException(status_code=500, detail=detail)

@router.get("/{workspace_id}/chat/history")
def get_chat_history(
    workspace_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user)
):
    """Returns the last 50 chat messages for a workspace."""
    member = db.query(WorkspaceMember).filter(
        WorkspaceMember.workspace_id == workspace_id,
        WorkspaceMember.user_id == current_user.id
    ).first()
    
    if not member:
        raise HTTPException(status_code=403, detail="You must be a member of this workspace to view chat history.")
        
    messages = db.query(ChatMessage).filter(
        ChatMessage.workspace_id == workspace_id
    ).order_by(ChatMessage.created_at.desc()).limit(50).all()
    
    messages.reverse()
    
    # Format for frontend
    return [
        {
            "message": msg.message,
            "sender_name": msg.sender_name,
            "role": msg.role,
            "created_at": msg.created_at
        }
        for msg in messages
    ]
