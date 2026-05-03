import os
import shutil
from fastapi import APIRouter, Depends, HTTPException, status, UploadFile, File, BackgroundTasks
from sqlalchemy.orm import Session
from typing import List

from db.database import get_db
from models.user import User
from models.workspace import Workspace, WorkspaceMember
from models.resource import Resource
from schemas.workspace import WorkspaceCreate, WorkspaceResponse
from schemas.resource import ResourceResponse
from api.dependencies import get_current_user
from services.document_processor import process_and_embed_document, get_file_hash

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
    workspaces = db.query(Workspace).join(WorkspaceMember).filter(WorkspaceMember.user_id == current_user.id).all()
    return workspaces

@router.post("/{workspace_id}/upload", response_model=ResourceResponse, status_code=status.HTTP_202_ACCEPTED)
async def upload_document(
    workspace_id: int,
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
    
    existing_resource = db.query(Resource).filter(Resource.file_hash == file_hash).first()
    if existing_resource:
        raise HTTPException(status_code=400, detail="This exact file has already been uploaded to the database.")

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
    background_tasks.add_task(process_and_embed_document, db, new_resource.id, file_path)
    
    return new_resource
