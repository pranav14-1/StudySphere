from collections.abc import Callable
from typing import Any, TypeVar

from fastapi.concurrency import run_in_threadpool
from sqlalchemy import create_engine
from sqlalchemy.orm import Session, declarative_base, sessionmaker

from core.config import settings

engine = create_engine(
    settings.database_url,
    pool_pre_ping=True,  # survive idle disconnects (Neon / serverless Postgres)
    pool_recycle=300,
    pool_size=settings.db_pool_size,
    max_overflow=settings.db_max_overflow,
)

# expire_on_commit=False lets objects be returned from worker threads and read afterwards.
SessionLocal = sessionmaker(bind=engine, autocommit=False, autoflush=False, expire_on_commit=False)

Base = declarative_base()

T = TypeVar("T")


def get_db():
    """FastAPI dependency: one session per request."""
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()


async def run_db(fn: Callable[..., T], *args: Any, **kwargs: Any) -> T:
    """Run blocking DB work in a worker thread with its own session.

    Use this from `async def` code so database calls never block the event loop.
    """

    def _work() -> T:
        with SessionLocal() as db:
            return fn(db, *args, **kwargs)

    return await run_in_threadpool(_work)


__all__ = ["Base", "SessionLocal", "Session", "engine", "get_db", "run_db"]
