import hashlib
import os
import re
import uuid
from pathlib import Path

from fastapi import APIRouter, Depends, File, HTTPException, Request, UploadFile, status
from fastapi.concurrency import run_in_threadpool
from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from api.dependencies import get_current_user, get_membership
from api.websockets import manager
from core.config import settings
from core.rate_limit import limiter
from db.database import get_db, run_db
from models.resource import STATUS_FAILED, STATUS_PENDING, Resource
from models.user import User
from models.workspace import ROLE_ADMIN, WorkspaceMember
from schemas.resource import ResourceResponse
from services.ingestion import ingestion_queue

router = APIRouter()

_BAD_NAME_CHARS = re.compile(r"[\x00-\x1f\\/:*?\"<>|]+")


def _clean_filename(name: str | None) -> str:
    base = os.path.basename((name or "document.pdf").replace("\\", "/"))
    base = _BAD_NAME_CHARS.sub("_", base).strip(" .") or "document.pdf"
    stem, ext = os.path.splitext(base)
    return f"{stem[:150]}{ext.lower()}"


def _save_upload(src, dest_dir: Path) -> tuple[Path, str, int]:
    """Streams the upload to disk while hashing and enforcing limits. Runs in a worker thread."""
    dest_dir.mkdir(parents=True, exist_ok=True)
    tmp = dest_dir / f".{uuid.uuid4().hex}.part"
    limit = settings.upload_max_mb * 1024 * 1024
    digest, size, head = hashlib.sha256(), 0, b""
    try:
        with open(tmp, "wb") as out:
            while block := src.read(1 << 20):
                if not head:
                    head = block[:5]
                size += len(block)
                if size > limit:
                    raise HTTPException(
                        status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
                        detail=f"File is larger than {settings.upload_max_mb} MB",
                    )
                digest.update(block)
                out.write(block)
        if head != b"%PDF-":
            raise HTTPException(status.HTTP_400_BAD_REQUEST, detail="That file isn't a valid PDF")
    except BaseException:
        tmp.unlink(missing_ok=True)
        raise
    return tmp, digest.hexdigest(), size


def _serialize(res: Resource) -> dict:
    return ResourceResponse.model_validate(res).model_dump(mode="json")


@router.get("/{workspace_id}/documents", response_model=list[ResourceResponse])
def list_documents(member: WorkspaceMember = Depends(get_membership), db: Session = Depends(get_db)):
    return db.scalars(
        select(Resource).where(Resource.workspace_id == member.workspace_id).order_by(Resource.id.desc())
    ).all()


@router.post("/{workspace_id}/documents", response_model=ResourceResponse, status_code=status.HTTP_202_ACCEPTED)
@limiter.limit("20/minute")
async def upload_document(
    request: Request,
    file: UploadFile = File(...),
    member: WorkspaceMember = Depends(get_membership),
    current_user: User = Depends(get_current_user),
):
    filename = _clean_filename(file.filename)
    if not filename.lower().endswith(".pdf"):
        raise HTTPException(status.HTTP_400_BAD_REQUEST, detail="Only PDF files are supported")

    workspace_id = member.workspace_id
    ws_dir = Path(settings.upload_dir) / str(workspace_id)
    tmp, file_hash, size = await run_in_threadpool(_save_upload, file.file, ws_dir)
    final_path = ws_dir / f"{file_hash[:16]}-{uuid.uuid4().hex[:8]}.pdf"

    def _create(db: Session) -> tuple[Resource | None, list[str], str | None]:
        stale: list[str] = []
        dupes = db.scalars(
            select(Resource).where(Resource.workspace_id == workspace_id, Resource.file_hash == file_hash)
        ).all()
        for d in dupes:
            if d.status != STATUS_FAILED:
                return None, [], d.filename
            stale.append(d.file_path)
            db.delete(d)
        res = Resource(
            filename=filename,
            file_path=str(final_path),
            file_hash=file_hash,
            content_type="application/pdf",
            status=STATUS_PENDING,
            size_bytes=size,
            workspace_id=workspace_id,
            uploaded_by=current_user.id,
        )
        db.add(res)
        db.commit()
        db.refresh(res)
        return res, stale, None

    os.replace(tmp, final_path)
    try:
        res, stale, dupe_name = await run_db(_create)
    except BaseException:
        final_path.unlink(missing_ok=True)
        raise
    if res is None:
        final_path.unlink(missing_ok=True)
        raise HTTPException(status.HTTP_409_CONFLICT, detail=f"This file is already in the workspace as “{dupe_name}”")
    for p in stale:
        if p != str(final_path):
            Path(p).unlink(missing_ok=True)

    ingestion_queue.enqueue(res.id)
    await manager.broadcast(
        workspace_id,
        {
            "event": "document_status",
            "document": _serialize(res),
            "step": "Queued",
            "progress": 0.0,
            "uploader": current_user.username,
        },
    )
    return res


@router.post("/{workspace_id}/documents/{document_id}/retry", response_model=ResourceResponse)
async def retry_document(document_id: int, member: WorkspaceMember = Depends(get_membership)):
    def _reset(db: Session) -> Resource | None:
        res = db.get(Resource, document_id)
        if res is None or res.workspace_id != member.workspace_id:
            return None
        if res.status != STATUS_FAILED:
            raise HTTPException(status.HTTP_409_CONFLICT, detail="Only failed documents can be retried")
        res.status, res.error = STATUS_PENDING, None
        db.commit()
        db.refresh(res)
        return res

    res = await run_db(_reset)
    if res is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, detail="Document not found")
    ingestion_queue.enqueue(res.id)
    await manager.broadcast(
        member.workspace_id,
        {"event": "document_status", "document": _serialize(res), "step": "Queued", "progress": 0.0},
    )
    return res


@router.delete("/{workspace_id}/documents/{document_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_document(document_id: int, member: WorkspaceMember = Depends(get_membership)):
    from services.agent_service import clear_semantic_cache

    def _delete(db: Session) -> str | None:
        res = db.get(Resource, document_id)
        if res is None or res.workspace_id != member.workspace_id:
            return None
        if member.role != ROLE_ADMIN and res.uploaded_by != member.user_id:
            raise HTTPException(status.HTTP_403_FORBIDDEN, detail="Only admins or the uploader can delete this")
        path = res.file_path
        db.execute(delete(Resource).where(Resource.id == document_id))  # chunks cascade in Postgres
        db.commit()
        clear_semantic_cache(db, member.workspace_id)
        return path

    path = await run_db(_delete)
    if path is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, detail="Document not found")
    Path(path).unlink(missing_ok=True)
    await manager.broadcast(member.workspace_id, {"event": "document_deleted", "document_id": document_id})
