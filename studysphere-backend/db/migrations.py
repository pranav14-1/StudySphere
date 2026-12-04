"""Detects a database that is behind the code's Alembic migrations.

Running new code against an un-migrated database fails on missing columns with confusing 500s, so the
API checks this at startup and answers with a clear 503 until `alembic upgrade head` has been run.
"""

import logging
import os
import time
from dataclasses import dataclass

from alembic.config import Config
from alembic.runtime.migration import MigrationContext
from alembic.script import ScriptDirectory

from db.database import engine

logger = logging.getLogger(__name__)

BACKEND_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
RECHECK_SECONDS = 10.0


@dataclass
class SchemaStatus:
    current: str | None = None
    head: str | None = None
    error: str | None = None  # database unreachable, etc.
    checked_at: float = 0.0

    @property
    def outdated(self) -> bool:
        """True only when the database is reachable and known to be behind the code."""
        return self.error is None and self.head is not None and self.current != self.head


def _head_revision() -> str | None:
    cfg = Config(os.path.join(BACKEND_DIR, "alembic.ini"))
    cfg.set_main_option("script_location", os.path.join(BACKEND_DIR, "alembic"))
    return ScriptDirectory.from_config(cfg).get_current_head()


def check_schema() -> SchemaStatus:
    status = SchemaStatus(head=_head_revision(), checked_at=time.monotonic())
    try:
        with engine.connect() as conn:
            status.current = MigrationContext.configure(conn).get_current_revision()
    except Exception as exc:  # noqa: BLE001 - reported, not fatal: the API can still start
        status.error = exc.__class__.__name__
    return status


def outdated_message(status: SchemaStatus) -> str:
    return (
        f"The database schema is out of date (database: {status.current or 'empty'}, code: {status.head}). "
        "Run `alembic upgrade head` in studysphere-backend."
    )
