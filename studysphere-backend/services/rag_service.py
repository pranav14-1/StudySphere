"""Vector retrieval over a workspace's documents (pgvector + HNSW)."""

from dataclasses import asdict, dataclass

from sqlalchemy import func, select, text
from sqlalchemy.orm import Session

from models.document import DocumentChunk
from models.resource import STATUS_READY, Resource


@dataclass
class RetrievedChunk:
    content: str
    filename: str
    page: int | None
    resource_id: int
    distance: float | None = None

    def as_dict(self) -> dict:
        return asdict(self)


def search_chunks(
    db: Session,
    workspace_id: int,
    query_vector: list[float],
    *,
    top_k: int,
    max_distance: float | None = None,
) -> list[RetrievedChunk]:
    """Top-k chunks by cosine distance, restricted to READY documents in the workspace."""
    # Filtered HNSW scans can under-return; widen the candidate list for this transaction.
    db.execute(text("SET LOCAL hnsw.ef_search = 100"))
    distance = DocumentChunk.embedding.cosine_distance(query_vector).label("distance")
    stmt = (
        select(DocumentChunk.content, DocumentChunk.page_number, Resource.filename, Resource.id, distance)
        .join(Resource, Resource.id == DocumentChunk.resource_id)
        .where(Resource.workspace_id == workspace_id, Resource.status == STATUS_READY)
        .order_by(distance)
        .limit(top_k)
    )
    rows = db.execute(stmt).all()
    chunks = [
        RetrievedChunk(content=r[0], page=r[1], filename=r[2], resource_id=r[3], distance=float(r[4])) for r in rows
    ]
    if max_distance is not None:
        chunks = [c for c in chunks if c.distance is not None and c.distance <= max_distance]
    return chunks


def overview_chunks(db: Session, workspace_id: int, *, limit: int) -> list[RetrievedChunk]:
    """An evenly spread sample across all READY documents.

    Used for whole-workspace tasks ("quiz me on my notes") where similarity search has no topic.
    """
    ids = (
        db.execute(
            select(DocumentChunk.id)
            .join(Resource, Resource.id == DocumentChunk.resource_id)
            .where(Resource.workspace_id == workspace_id, Resource.status == STATUS_READY)
            .order_by(Resource.id, DocumentChunk.page_number, DocumentChunk.id)
        )
        .scalars()
        .all()
    )
    if not ids:
        return []
    step = max(1, len(ids) // limit)
    picked = ids[::step][:limit]
    rows = db.execute(
        select(DocumentChunk.content, DocumentChunk.page_number, Resource.filename, Resource.id)
        .join(Resource, Resource.id == DocumentChunk.resource_id)
        .where(DocumentChunk.id.in_(picked))
        .order_by(Resource.id, DocumentChunk.page_number, DocumentChunk.id)
    ).all()
    return [RetrievedChunk(content=r[0], page=r[1], filename=r[2], resource_id=r[3]) for r in rows]


def ready_document_count(db: Session, workspace_id: int) -> int:
    return (
        db.scalar(
            select(func.count(Resource.id)).where(
                Resource.workspace_id == workspace_id, Resource.status == STATUS_READY
            )
        )
        or 0
    )


def format_context(chunks: list[RetrievedChunk]) -> str:
    parts = []
    for c in chunks:
        page = f"Page {c.page}" if c.page else "Unknown Page"
        parts.append(f"[Source: {c.filename}, {page}]\n{c.content}")
    return "\n\n---\n\n".join(parts)


def unique_sources(chunks: list[RetrievedChunk]) -> list[dict]:
    seen, out = set(), []
    for c in chunks:
        key = (c.filename, c.page)
        if key not in seen:
            seen.add(key)
            out.append({"filename": c.filename, "page": c.page})
    return out
