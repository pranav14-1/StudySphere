from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session
from pydantic import BaseModel
from api.dependencies import get_db, get_current_user
from models.user import User
from models.workspace import Workspace
from services.agent_service import run_study_agent

router = APIRouter()

class ChatRequest(BaseModel):
    message: str

class ChatResponse(BaseModel):
    reply: str

@router.post("/{workspace_id}/chat", response_model=ChatResponse)
def chat_with_agent(
    workspace_id: int,
    request: ChatRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user)
):
    # 1. Verify the workspace exists and the user has access to it
    # We will simply check if the workspace exists for now, 
    # but in a production setting you should check the workspace_members table.
    workspace = db.query(Workspace).filter(Workspace.id == workspace_id).first()
    if not workspace:
        raise HTTPException(status_code=404, detail="Workspace not found")
        
    # 2. Trigger the LangGraph Agentic Workflow
    try:
        ai_reply = run_study_agent(db, workspace_id, request.message)
        return ChatResponse(reply=ai_reply)
    except Exception as e:
        print(f"Agent Error: {e}")
        raise HTTPException(status_code=500, detail="The AI Agent encountered an error while processing your request.")
