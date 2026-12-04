"""Document ingestion: PDF -> text chunks -> embeddings -> pgvector.

Runs on a small pool of background workers inside the API process. Jobs that were in flight
when the process stopped are re-queued on startup. For multi-instance deployments, swap the
asyncio.Queue for a Redis-backed queue (e.g. arq) - the `process_document` function stays the same.
"""

import asyncio
import hashlib
import logging
import os
import re

from langchain_text_splitters import RecursiveCharacterTextSplitter
from sqlalchemy import delete, insert, select, update

from api.websockets import manager
from core.config import settings
from db.database import run_db
from models.document import DocumentChunk
from models.resource import (
    ACTIVE_STATUSES,
    STATUS_FAILED,
    STATUS_PENDING,
    STATUS_PROCESSING,
    STATUS_READY,
    Resource,
)
from schemas.resource import ResourceResponse
from services import llm

logger = logging.getLogger(__name__)

_CONTROL_CHARS = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f]")


class IngestionError(Exception):
    """An error whose message is safe to show to users."""


def sha256_file(path: str) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for block in iter(lambda: f.read(1 << 20), b""):
            h.update(block)
    return h.hexdigest()


def extract_pages(path: str) -> list[tuple[int, str]]:
    """Fast text extraction with PDFium. Returns [(page_number, text)] for pages with text."""
    import pypdfium2 as pdfium

    pages: list[tuple[int, str]] = []
    try:
        pdf = pdfium.PdfDocument(path)
    except pdfium.PdfiumError as exc:
        raise IngestionError("This PDF could not be opened. It may be corrupted or password-protected.") from exc
    try:
        for index in range(len(pdf)):
            page = pdf[index]
            textpage = page.get_textpage()
            try:
                text = textpage.get_text_range()
            finally:
                textpage.close()
                page.close()
            text = _CONTROL_CHARS.sub(" ", text.replace("\r\n", "\n").replace("\r", "\n"))
            text = re.sub(r"[ \t]+", " ", text).strip()
            if text:
                pages.append((index + 1, text))
    finally:
        pdf.close()
    return pages


def split_pages(pages: list[tuple[int, str]]) -> list[dict]:
    splitter = RecursiveCharacterTextSplitter(
        chunk_size=settings.chunk_size,
        chunk_overlap=settings.chunk_overlap,
        separators=["\n\n", "\n", ". ", " ", ""],
    )
    chunks = []
    for page_number, text in pages:
        for piece in splitter.split_text(text):
            if len(piece.strip()) >= 20:  # drop page numbers / headers-only fragments
                chunks.append({"page_number": page_number, "content": piece})
    return chunks


# ---------------------------------------------------------------- DB helpers (worker threads)


def _get(db, resource_id: int) -> Resource | None:
    return db.get(Resource, resource_id)


def _set_status(db, resource_id: int, status: str, error: str | None = None) -> Resource | None:
    res = db.get(Resource, resource_id)
    if res is None:
        return None
    res.status = status
    res.error = error
    db.commit()
    db.refresh(res)
    return res


def _save_chunks(db, resource_id: int, chunks: list[dict], vectors: list[list[float]]) -> Resource | None:
    from services.agent_service import clear_semantic_cache

    res = db.get(Resource, resource_id)
    if res is None:  # deleted while we were embedding
        return None
    db.execute(delete(DocumentChunk).where(DocumentChunk.resource_id == resource_id))  # idempotent retries
    rows = [
        {"resource_id": resource_id, "page_number": c["page_number"], "content": c["content"], "embedding": v}
        for c, v in zip(chunks, vectors, strict=True)
    ]
    for start in range(0, len(rows), 500):
        db.execute(insert(DocumentChunk), rows[start : start + 500])
    res.status = STATUS_READY
    res.chunk_count = len(rows)
    res.error = None
    db.commit()
    db.refresh(res)
    clear_semantic_cache(db, res.workspace_id)  # answers may change with new material
    return res


def _pending_ids(db) -> list[int]:
    db.execute(update(Resource).where(Resource.status.in_(ACTIVE_STATUSES)).values(status=STATUS_PENDING))
    db.commit()
    return list(db.scalars(select(Resource.id).where(Resource.status == STATUS_PENDING).order_by(Resource.id)))


# ---------------------------------------------------------------- processing


async def _broadcast(res: Resource, step: str | None = None, progress: float | None = None) -> None:
    await manager.broadcast(
        res.workspace_id,
        {
            "event": "document_status",
            "document": ResourceResponse.model_validate(res).model_dump(mode="json"),
            "step": step,
            "progress": progress,
        },
    )


async def process_document(resource_id: int) -> None:
    res = await run_db(_get, resource_id)
    if res is None or res.status == STATUS_READY:
        return
    res = await run_db(_set_status, resource_id, STATUS_PROCESSING)
    await _broadcast(res, "Extracting text", 0.05)

    try:
        if not os.path.exists(res.file_path):
            raise IngestionError("The uploaded file is missing on the server. Please upload it again.")
        pages = await asyncio.to_thread(extract_pages, res.file_path)
        chunks = await asyncio.to_thread(split_pages, pages)
        if not chunks:
            raise IngestionError("No selectable text found. Scanned/image-only PDFs aren't supported yet.")

        await _broadcast(res, f"Embedding {len(chunks)} passages", 0.15)

        async def on_progress(done: int, total: int) -> None:
            await _broadcast(res, f"Embedding passages ({done}/{total})", 0.15 + 0.75 * done / total)

        vectors = await llm.embed_texts([c["content"] for c in chunks], on_progress=on_progress)
        saved = await run_db(_save_chunks, resource_id, chunks, vectors)
        if saved is None:
            return
        await _broadcast(saved, "Ready", 1.0)
        logger.info("Indexed resource %s: %d chunks from %d pages", resource_id, len(chunks), len(pages))
    except Exception as exc:
        if isinstance(exc, IngestionError):
            message = str(exc)
        elif isinstance(exc, llm.AIConfigError):
            message = "The AI service isn't configured on the server."
        elif llm.is_rate_limit_error(exc):
            message = "The AI provider is rate limiting us. Use Retry in a minute."
        else:
            message = "Processing failed. Please retry."
        logger.exception("Failed to index resource %s", resource_id)
        failed = await run_db(_set_status, resource_id, STATUS_FAILED, message)
        if failed is not None:
            await _broadcast(failed, message, None)


class IngestionQueue:
    def __init__(self) -> None:
        self._queue: asyncio.Queue[int] = asyncio.Queue()
        self._workers: list[asyncio.Task] = []
        self._queued: set[int] = set()

    async def start(self, workers: int) -> None:
        if workers <= 0:
            return
        for i in range(workers):
            self._workers.append(asyncio.create_task(self._worker(), name=f"ingestion-{i}"))
        try:
            for rid in await run_db(_pending_ids):
                self.enqueue(rid)
        except Exception:
            logger.exception("Could not re-queue pending documents")

    async def stop(self) -> None:
        for w in self._workers:
            w.cancel()
        await asyncio.gather(*self._workers, return_exceptions=True)
        self._workers.clear()

    @property
    def running(self) -> bool:
        return bool(self._workers)

    def enqueue(self, resource_id: int) -> None:
        if resource_id in self._queued:
            return
        self._queued.add(resource_id)
        self._queue.put_nowait(resource_id)

    async def _worker(self) -> None:
        while True:
            rid = await self._queue.get()
            try:
                await process_document(rid)
            except Exception:
                logger.exception("Unexpected ingestion error for %s", rid)
            finally:
                self._queued.discard(rid)
                self._queue.task_done()


ingestion_queue = IngestionQueue()
