import os
import shutil
from fastapi import APIRouter, Depends, HTTPException, status, UploadFile, File, BackgroundTasks, Request
from sqlalchemy.orm import Session
from typing import List
from datetime import timedelta
from jose import jwt, JWTError

from core.config import settings
from core.security import create_access_token
from core.rate_limit import limiter

from db.database import get_db
from models.user import User
from models.workspace import Workspace, WorkspaceMember
from models.resource import Resource
from schemas.workspace import WorkspaceCreate, WorkspaceResponse, WorkspaceUpdate
from schemas.resource import ResourceResponse
from api.dependencies import get_current_user
from services.document_processor import process_and_embed_document, get_file_hash
from api.websockets import manager

router = APIRouter()

UPLOAD_DIR = "uploads"
os.makedirs(UPLOAD_DIR, exist_ok=True)

@router.post("/", response_model=WorkspaceResponse, status_code=status.HTTP_201_CREATED)
def create_workspace(
    workspace_in: WorkspaceCreate, 
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user)
):
    """Creates a new workspace and automatically assigns the creator as an ADMIN member."""
    # Create workspace
    new_workspace = Workspace(
        title=workspace_in.title,
        description=workspace_in.description
    )
    db.add(new_workspace)
    db.commit()
    db.refresh(new_workspace)
    
    # Add creator as ADMIN
    member = WorkspaceMember(
        user_id=current_user.id,
        workspace_id=new_workspace.id,
        role="ADMIN"
    )
    db.add(member)
    db.commit()
    
    return new_workspace

@router.get("/", response_model=List[WorkspaceResponse])
def get_workspaces(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user)
):
    """Returns all workspaces the current user is a member of."""
    workspaces = db.query(Workspace).join(WorkspaceMember).filter(WorkspaceMember.user_id == current_user.id).order_by(Workspace.id.desc()).all()
    return workspaces

@router.put("/{workspace_id}", response_model=WorkspaceResponse)
def update_workspace(
    workspace_id: int,
    workspace_in: WorkspaceUpdate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user)
):
    """Renames a workspace."""
    member = db.query(WorkspaceMember).filter(
        WorkspaceMember.workspace_id == workspace_id,
        WorkspaceMember.user_id == current_user.id
    ).first()
    if not member:
        raise HTTPException(status_code=403, detail="Not authorized")
        
    workspace = db.query(Workspace).filter(Workspace.id == workspace_id).first()
    if not workspace:
        raise HTTPException(status_code=404, detail="Workspace not found")
        
    workspace.title = workspace_in.title
    db.commit()
    db.refresh(workspace)
    return workspace

@router.delete("/{workspace_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_workspace(
    workspace_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user)
):
    """Deletes a workspace. Must be an admin."""
    member = db.query(WorkspaceMember).filter(
        WorkspaceMember.workspace_id == workspace_id,
        WorkspaceMember.user_id == current_user.id
    ).first()
    
    if not member or member.role != "ADMIN":
        raise HTTPException(status_code=403, detail="Only workspace admins can delete a workspace.")
        
    workspace = db.query(Workspace).filter(Workspace.id == workspace_id).first()
    if not workspace:
        raise HTTPException(status_code=404, detail="Workspace not found")
        
    db.delete(workspace)
    db.commit()
    return None

@router.get("/{workspace_id}/documents", response_model=List[ResourceResponse])
def get_documents(
    workspace_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user)
):
    """Returns all documents uploaded to a workspace."""
    # Verify access
    member = db.query(WorkspaceMember).filter(
        WorkspaceMember.workspace_id == workspace_id,
        WorkspaceMember.user_id == current_user.id
    ).first()
    if not member:
        raise HTTPException(status_code=403, detail="Not authorized")
    return db.query(Resource).filter(Resource.workspace_id == workspace_id).order_by(Resource.uploaded_at.desc()).all()

@router.post("/{workspace_id}/upload", response_model=ResourceResponse, status_code=status.HTTP_202_ACCEPTED)
@limiter.limit("5/minute")
async def upload_document(
    workspace_id: int,
    request: Request,
    background_tasks: BackgroundTasks,
    file: UploadFile = File(...),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user)
):
    """
    Uploads a PDF to a workspace.
    Saves the file locally and triggers a background task to embed it into the vector database.
    """
    # 1. Verify user has access to this workspace
    member = db.query(WorkspaceMember).filter(
        WorkspaceMember.workspace_id == workspace_id,
        WorkspaceMember.user_id == current_user.id
    ).first()
    
    if not member:
        raise HTTPException(status_code=403, detail="Not authorized to access this workspace")
        
    if not file.filename.endswith(".pdf"):
        raise HTTPException(status_code=400, detail="Only PDF files are supported currently")

    # 2. Read and hash file to check for duplicates
    file_content = await file.read()
    file_hash = get_file_hash(file_content)
    # 2. Check for duplicates
    existing = db.query(Resource).filter(
        Resource.workspace_id == workspace_id,
        Resource.file_hash == file_hash
    ).first()
    
    if existing:
        if existing.status == "FAILED":
            # If the previous attempt failed, delete the corrupt record and allow retry
            db.delete(existing)
            db.commit()
        else:
            raise HTTPException(status_code=400, detail="This file has already been uploaded to this workspace.")
            
    # 3. Save file locally
    file_path = os.path.join(UPLOAD_DIR, f"{file_hash}_{file.filename}")
    with open(file_path, "wb") as f:
        f.write(file_content)
        
    # 4. Create database record
    new_resource = Resource(
        filename=file.filename,
        file_path=file_path,
        file_hash=file_hash,
        content_type=file.content_type,
        workspace_id=workspace_id,
        uploaded_by=current_user.id
    )
    db.add(new_resource)
    db.commit()
    db.refresh(new_resource)
    
    # 5. Dispatch background task to chunk and embed the PDF
    # This prevents the user's browser from freezing while the ML models run!
    background_tasks.add_task(process_and_embed_document, new_resource.id, file_path)
    
    # Broadcast to all active users
    await manager.broadcast_to_workspace(workspace_id, {
        "event": "new_document", 
        "filename": new_resource.filename,
        "uploader": current_user.username
    })
    
    return new_resource

@router.post("/{workspace_id}/invite", response_model=dict)
@limiter.limit("5/minute")
def generate_invite_link(
    workspace_id: int,
    request: Request,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user)
):
    """Generates a secure invite hash for a workspace (REQ-1.2). Must be an ADMIN."""
    member = db.query(WorkspaceMember).filter(
        WorkspaceMember.workspace_id == workspace_id,
        WorkspaceMember.user_id == current_user.id
    ).first()
    
    if not member or member.role != "ADMIN":
        raise HTTPException(status_code=403, detail="Only workspace admins can generate invites.")
        
    # Create a long-lived JWT token specifically for invites
    invite_hash = create_access_token(
        data={"sub": str(workspace_id), "type": "invite"}, 
        expires_delta=timedelta(days=7)
    )
    return {"invite_hash": invite_hash}

@router.post("/join/{invite_hash}", response_model=dict)
def join_workspace(
    invite_hash: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user)
):
    """Joins a workspace using a secure invite hash (REQ-1.2)."""
    try:
        payload = jwt.decode(invite_hash, settings.secret_key, algorithms=[settings.algorithm])
        if payload.get("type") != "invite":
            raise HTTPException(status_code=400, detail="Invalid invite token type")
        workspace_id_str = payload.get("sub")
        if not workspace_id_str:
            raise HTTPException(status_code=400, detail="Invalid invite token payload")
        workspace_id = int(workspace_id_str)
    except JWTError:
        raise HTTPException(status_code=401, detail="Invalid or expired invite link")
        
    workspace = db.query(Workspace).filter(Workspace.id == workspace_id).first()
    if not workspace:
        raise HTTPException(status_code=404, detail="Workspace not found")
        
    # Check if already a member
    existing_member = db.query(WorkspaceMember).filter(
        WorkspaceMember.workspace_id == workspace_id,
        WorkspaceMember.user_id == current_user.id
    ).first()
    
    if existing_member:
        return {"message": "You are already a member of this workspace", "workspace_id": workspace_id}
        
    # Add to workspace
    new_member = WorkspaceMember(
        workspace_id=workspace_id,
        user_id=current_user.id,
        role="member"
    )
    db.add(new_member)
    db.commit()
    
    return {"message": "Successfully joined workspace", "workspace_id": workspace_id}
