import logging
import shutil
from pathlib import Path

from fastapi import APIRouter, Depends, HTTPException, Request, status
from sqlalchemy import delete, func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from api.dependencies import get_current_user, get_membership, require_admin
from api.websockets import manager
from core.config import settings
from core.rate_limit import limiter
from core.security import generate_invite_code, normalize_invite_code
from db.database import get_db, run_db
from models.resource import Resource
from models.user import User
from models.workspace import ROLE_ADMIN, ROLE_MEMBER, Workspace, WorkspaceMember
from schemas.workspace import (
    InviteResponse,
    JoinRequest,
    JoinResponse,
    MemberResponse,
    WorkspaceCreate,
    WorkspaceResponse,
    WorkspaceUpdate,
)

logger = logging.getLogger(__name__)
router = APIRouter()


def _format_code(code: str) -> str:
    return f"{code[:4]}-{code[4:]}" if len(code) == 8 else code


def _workspace_rows(db: Session, user_id: int, workspace_id: int | None = None) -> list[WorkspaceResponse]:
    member_count = (
        select(func.count(WorkspaceMember.id))
        .where(WorkspaceMember.workspace_id == Workspace.id)
        .correlate(Workspace)
        .scalar_subquery()
    )
    doc_count = (
        select(func.count(Resource.id))
        .where(Resource.workspace_id == Workspace.id)
        .correlate(Workspace)
        .scalar_subquery()
    )
    stmt = (
        select(Workspace, WorkspaceMember.role, member_count, doc_count)
        .join(WorkspaceMember, WorkspaceMember.workspace_id == Workspace.id)
        .where(WorkspaceMember.user_id == user_id)
        .order_by(Workspace.id.desc())
    )
    if workspace_id is not None:
        stmt = stmt.where(Workspace.id == workspace_id)
    return [
        WorkspaceResponse(
            id=ws.id,
            title=ws.title,
            description=ws.description,
            created_at=ws.created_at,
            role=role or ROLE_MEMBER,
            member_count=mc or 0,
            document_count=dc or 0,
        )
        for ws, role, mc, dc in db.execute(stmt).all()
    ]


@router.get("/", response_model=list[WorkspaceResponse])
def list_workspaces(db: Session = Depends(get_db), current_user: User = Depends(get_current_user)):
    return _workspace_rows(db, current_user.id)


@router.post("/", response_model=WorkspaceResponse, status_code=status.HTTP_201_CREATED)
def create_workspace(
    workspace_in: WorkspaceCreate, db: Session = Depends(get_db), current_user: User = Depends(get_current_user)
):
    ws = Workspace(title=workspace_in.title.strip(), description=workspace_in.description, owner_id=current_user.id)
    db.add(ws)
    db.flush()
    db.add(WorkspaceMember(workspace_id=ws.id, user_id=current_user.id, role=ROLE_ADMIN))
    db.commit()
    return _workspace_rows(db, current_user.id, ws.id)[0]


@router.get("/{workspace_id}", response_model=WorkspaceResponse)
def get_workspace(member: WorkspaceMember = Depends(get_membership), db: Session = Depends(get_db)):
    return _workspace_rows(db, member.user_id, member.workspace_id)[0]


@router.patch("/{workspace_id}", response_model=WorkspaceResponse)
def update_workspace(
    workspace_in: WorkspaceUpdate, member: WorkspaceMember = Depends(require_admin), db: Session = Depends(get_db)
):
    ws = db.get(Workspace, member.workspace_id)
    if workspace_in.title is not None:
        ws.title = workspace_in.title.strip()
    if workspace_in.description is not None:
        ws.description = workspace_in.description.strip() or None
    db.commit()
    return _workspace_rows(db, member.user_id, ws.id)[0]


@router.delete("/{workspace_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_workspace(member: WorkspaceMember = Depends(require_admin)):
    workspace_id = member.workspace_id

    def _delete(db: Session) -> list[str]:
        paths = list(db.scalars(select(Resource.file_path).where(Resource.workspace_id == workspace_id)))
        db.execute(delete(Workspace).where(Workspace.id == workspace_id))  # DB cascades do the rest
        db.commit()
        return paths

    paths = await run_db(_delete)
    for p in paths:
        Path(p).unlink(missing_ok=True)
    shutil.rmtree(Path(settings.upload_dir) / str(workspace_id), ignore_errors=True)
    await manager.broadcast(workspace_id, {"event": "workspace_deleted", "workspace_id": workspace_id})
    await manager.close_workspace(workspace_id)


# ---------------------------------------------------------------- members


@router.get("/{workspace_id}/members", response_model=list[MemberResponse])
def list_members(member: WorkspaceMember = Depends(get_membership), db: Session = Depends(get_db)):
    rows = db.execute(
        select(WorkspaceMember.user_id, User.username, WorkspaceMember.role, WorkspaceMember.joined_at)
        .join(User, User.id == WorkspaceMember.user_id)
        .where(WorkspaceMember.workspace_id == member.workspace_id)
        .order_by(WorkspaceMember.role, User.username)
    ).all()
    return [MemberResponse(user_id=r[0], username=r[1], role=r[2] or ROLE_MEMBER, joined_at=r[3]) for r in rows]


@router.delete("/{workspace_id}/members/{user_id}", status_code=status.HTTP_204_NO_CONTENT)
async def remove_member(user_id: int, member: WorkspaceMember = Depends(get_membership)):
    """Admins can remove anyone else; members can remove themselves (leave)."""
    leaving_self = user_id == member.user_id
    if not leaving_self and member.role != ROLE_ADMIN:
        raise HTTPException(status.HTTP_403_FORBIDDEN, detail="Only workspace admins can remove members")

    def _remove(db: Session) -> None:
        if leaving_self and member.role == ROLE_ADMIN:
            admins = db.scalar(
                select(func.count(WorkspaceMember.id)).where(
                    WorkspaceMember.workspace_id == member.workspace_id, WorkspaceMember.role == ROLE_ADMIN
                )
            )
            if admins <= 1:
                raise HTTPException(
                    status.HTTP_400_BAD_REQUEST,
                    detail="You're the only admin. Delete the workspace instead of leaving.",
                )
        result = db.execute(
            delete(WorkspaceMember).where(
                WorkspaceMember.workspace_id == member.workspace_id, WorkspaceMember.user_id == user_id
            )
        )
        if result.rowcount == 0:
            raise HTTPException(status.HTTP_404_NOT_FOUND, detail="Member not found")
        db.commit()

    await run_db(_remove)
    # Cut off live updates immediately; they'd otherwise continue until the socket reconnects.
    await manager.close_user(member.workspace_id, user_id)


# ---------------------------------------------------------------- invites


def _ensure_code(db: Session, ws: Workspace, rotate: bool) -> str:
    if ws.invite_code and not rotate:
        return ws.invite_code
    for _ in range(5):
        ws.invite_code = generate_invite_code()
        try:
            db.commit()
            return ws.invite_code
        except IntegrityError:  # astronomically unlikely collision
            db.rollback()
    raise HTTPException(status.HTTP_500_INTERNAL_SERVER_ERROR, detail="Could not generate an invite code")


@router.get("/{workspace_id}/invite", response_model=InviteResponse)
def get_invite(member: WorkspaceMember = Depends(require_admin), db: Session = Depends(get_db)):
    ws = db.get(Workspace, member.workspace_id)
    return InviteResponse(code=_format_code(_ensure_code(db, ws, rotate=False)))


@router.post("/{workspace_id}/invite/rotate", response_model=InviteResponse)
def rotate_invite(member: WorkspaceMember = Depends(require_admin), db: Session = Depends(get_db)):
    """Issues a new code; the old one stops working immediately."""
    ws = db.get(Workspace, member.workspace_id)
    return InviteResponse(code=_format_code(_ensure_code(db, ws, rotate=True)))


@router.post("/join", response_model=JoinResponse)
@limiter.limit("10/minute")
def join_workspace(
    request: Request,
    body: JoinRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    code = normalize_invite_code(body.code)
    ws = db.scalar(select(Workspace).where(Workspace.invite_code == code)) if code else None
    if ws is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, detail="That invite code is invalid or has been reset")
    existing = db.scalar(
        select(WorkspaceMember.id).where(
            WorkspaceMember.workspace_id == ws.id, WorkspaceMember.user_id == current_user.id
        )
    )
    if existing:
        return JoinResponse(workspace_id=ws.id, already_member=True)
    db.add(WorkspaceMember(workspace_id=ws.id, user_id=current_user.id, role=ROLE_MEMBER))
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        return JoinResponse(workspace_id=ws.id, already_member=True)
    return JoinResponse(workspace_id=ws.id, already_member=False)
