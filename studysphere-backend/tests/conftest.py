"""Test setup: a real Postgres + pgvector database (TEST_DATABASE_URL), migrated with Alembic.

AI providers are never called; ingestion workers are disabled.
"""

import os
import pathlib
import tempfile

TEST_DB = os.environ.get("TEST_DATABASE_URL", "postgresql://postgres:password@localhost:5433/studysphere_test")
os.environ.update(
    DATABASE_URL=TEST_DB,
    SECRET_KEY="test-secret-key-not-for-production",
    GEMINI_API_KEY="",
    GROQ_API_KEY="",
    INGESTION_WORKERS="0",
    UPLOAD_DIR=tempfile.mkdtemp(prefix="ss-uploads-"),
    UPLOAD_MAX_MB="1",
    CORS_ORIGINS="http://testserver",
)

import pytest  # noqa: E402
from alembic import command  # noqa: E402
from alembic.config import Config  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402
from sqlalchemy import text  # noqa: E402

BACKEND = pathlib.Path(__file__).resolve().parents[1]


@pytest.fixture(scope="session", autouse=True)
def _migrate():
    cfg = Config(str(BACKEND / "alembic.ini"))
    cfg.set_main_option("script_location", str(BACKEND / "alembic"))
    command.upgrade(cfg, "head")
    yield


@pytest.fixture(autouse=True)
def _clean_db():
    from db.database import engine

    yield
    with engine.begin() as conn:
        conn.execute(
            text(
                "TRUNCATE users, workspaces, workspace_members, resources, document_chunks, "
                "chat_messages, semantic_cache, tasks RESTART IDENTITY CASCADE"
            )
        )


@pytest.fixture()
def client():
    from core.rate_limit import limiter
    from main import app

    limiter.reset()
    with TestClient(app) as c:
        yield c


def register(client, username="alice", password="Passw0rd!"):
    r = client.post(
        "/auth/register", json={"username": username, "email": f"{username}@example.com", "password": password}
    )
    assert r.status_code == 201, r.text
    return r.json()


def auth_headers(token: str) -> dict:
    return {"Authorization": f"Bearer {token}"}


@pytest.fixture()
def alice(client):
    data = register(client, "alice")
    return {"token": data["access_token"], "id": data["user"]["id"], "headers": auth_headers(data["access_token"])}


@pytest.fixture()
def bob(client):
    data = register(client, "bob")
    return {"token": data["access_token"], "id": data["user"]["id"], "headers": auth_headers(data["access_token"])}


@pytest.fixture()
def workspace(client, alice):
    r = client.post("/workspaces/", json={"title": "Physics"}, headers=alice["headers"])
    assert r.status_code == 201, r.text
    return r.json()
