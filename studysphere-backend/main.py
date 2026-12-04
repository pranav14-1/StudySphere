import asyncio
import logging
import time
import uuid
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.responses import JSONResponse
from slowapi import _rate_limit_exceeded_handler
from slowapi.errors import RateLimitExceeded
from sqlalchemy import text

from api.endpoints import auth, chat, documents, realtime, workspace
from core.config import settings
from core.logging import request_id_ctx, setup_logging
from core.rate_limit import limiter
from db.database import run_db
from db.migrations import RECHECK_SECONDS, check_schema, outdated_message
from services.ingestion import ingestion_queue

setup_logging(settings.log_level)
logger = logging.getLogger("studysphere")


@asynccontextmanager
async def lifespan(app: FastAPI):
    app.state.schema = await asyncio.to_thread(check_schema)
    if app.state.schema.outdated:
        logger.error("%s Requests will get 503 until then.", outdated_message(app.state.schema))
    elif app.state.schema.error:
        logger.error("Database unreachable at startup (%s). Check DATABASE_URL.", app.state.schema.error)
    await ingestion_queue.start(settings.ingestion_workers)
    logger.info("StudySphere API started (env=%s)", settings.environment)
    yield
    await ingestion_queue.stop()


app = FastAPI(
    title="StudySphere API",
    description="Agentic collaborative study platform",
    version="2.0.0",
    lifespan=lifespan,
)

app.state.limiter = limiter
app.add_exception_handler(RateLimitExceeded, _rate_limit_exceeded_handler)


@app.exception_handler(Exception)
async def unhandled_exception(request: Request, exc: Exception):
    logger.exception("Unhandled error on %s %s", request.method, request.url.path)
    return JSONResponse(
        status_code=500,
        content={"detail": "Something went wrong on our side.", "request_id": request_id_ctx.get()},
    )


UPLOAD_LIMIT_BYTES = (settings.upload_max_mb + 1) * 1024 * 1024
OPEN_PATHS = ("/health", "/docs", "/openapi.json", "/redoc")


async def _schema_outdated(app: FastAPI) -> bool:
    status = getattr(app.state, "schema", None)
    if status is None:
        return False
    # Re-check now and then, so running `alembic upgrade head` takes effect without a restart.
    if (status.outdated or status.error) and time.monotonic() - status.checked_at > RECHECK_SECONDS:
        status = app.state.schema = await asyncio.to_thread(check_schema)
    return status.outdated


@app.middleware("http")
async def request_context(request: Request, call_next):
    rid = request.headers.get("x-request-id") or uuid.uuid4().hex[:12]
    token = request_id_ctx.set(rid)
    try:
        # Reject oversized uploads before the multipart body is read.
        length = request.headers.get("content-length")
        if request.method == "POST" and length and length.isdigit() and int(length) > UPLOAD_LIMIT_BYTES:
            return JSONResponse(status_code=413, content={"detail": f"File is larger than {settings.upload_max_mb} MB"})
        if not request.url.path.startswith(OPEN_PATHS) and await _schema_outdated(request.app):
            return JSONResponse(status_code=503, content={"detail": outdated_message(request.app.state.schema)})
        start = time.perf_counter()
        try:
            response = await call_next(request)
        except Exception:
            # Answer here (inside CORS) rather than in Starlette's outermost error handler, whose
            # response has no CORS headers: browsers would report a misleading "CORS error".
            logger.exception("Unhandled error on %s %s", request.method, request.url.path)
            response = JSONResponse(
                status_code=500, content={"detail": "Something went wrong on our side.", "request_id": rid}
            )
        elapsed_ms = (time.perf_counter() - start) * 1000
        response.headers["X-Request-ID"] = rid
        if request.url.path not in ("/health", "/health/ready"):
            logger.info("%s %s -> %s (%.0f ms)", request.method, request.url.path, response.status_code, elapsed_ms)
        return response
    finally:
        request_id_ctx.reset(token)


app.add_middleware(GZipMiddleware, minimum_size=1024)
app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origin_list,
    allow_origin_regex=settings.cors_regex,
    allow_credentials=False,  # auth uses bearer tokens, not cookies
    allow_methods=["GET", "POST", "PATCH", "PUT", "DELETE", "OPTIONS"],
    allow_headers=["Authorization", "Content-Type", "X-Request-ID"],
    expose_headers=["X-Request-ID"],
)

app.include_router(auth.router, prefix="/auth", tags=["Authentication"])
app.include_router(workspace.router, prefix="/workspaces", tags=["Workspaces"])
app.include_router(documents.router, prefix="/workspaces", tags=["Documents"])
app.include_router(chat.router, prefix="/workspaces", tags=["Chat"])
app.include_router(realtime.router, tags=["Realtime"])


@app.get("/", include_in_schema=False)
def root():
    return {"name": "StudySphere API", "docs": "/docs"}


@app.get("/health", tags=["Health"])
def health():
    """Liveness: the process is up."""
    return {"status": "ok"}


@app.get("/health/ready", tags=["Health"])
async def ready():
    """Readiness: the database is reachable and fully migrated."""
    try:
        await run_db(lambda db: db.execute(text("SELECT 1")))
    except Exception:
        logger.exception("Readiness check failed")
        return JSONResponse(status_code=503, content={"status": "unavailable", "database": "down"})
    status = app.state.schema = await asyncio.to_thread(check_schema)
    if status.outdated:
        return JSONResponse(
            status_code=503,
            content={"status": "unavailable", "database": "up", "schema": outdated_message(status)},
        )
    return {
        "status": "ok",
        "database": "up",
        "ingestion_workers": ingestion_queue.running,
        "ai": {"gemini": settings.gemini_enabled, "groq": settings.groq_enabled},
    }
