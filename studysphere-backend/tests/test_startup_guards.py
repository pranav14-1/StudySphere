"""Guards for running the API locally: schema drift, error responses and dev CORS."""

import time

from fastapi import APIRouter

from db.migrations import SchemaStatus


def test_outdated_schema_returns_clear_503(client, alice):
    from main import app

    app.state.schema = SchemaStatus(current="fbd588a49095", head="b7e4c1d2a9f0", checked_at=time.monotonic())
    try:
        r = client.get("/workspaces/", headers=alice["headers"])
        assert r.status_code == 503
        assert "alembic upgrade head" in r.json()["detail"]
        assert client.get("/health").status_code == 200  # health stays open
    finally:
        app.state.schema = SchemaStatus(current="head", head="head", checked_at=time.monotonic())


def test_schema_check_sees_migrated_database():
    from db.migrations import check_schema

    status = check_schema()
    assert status.error is None
    assert not status.outdated


def test_unhandled_error_keeps_cors_headers(client):
    from main import app

    router = APIRouter()

    @router.get("/_boom")
    def boom():
        raise RuntimeError("boom")

    app.include_router(router)
    try:
        r = client.get("/_boom", headers={"Origin": "http://testserver"})
        assert r.status_code == 500
        assert r.json()["detail"] == "Something went wrong on our side."
        assert r.headers.get("access-control-allow-origin") == "http://testserver"
    finally:
        app.router.routes = [rt for rt in app.router.routes if getattr(rt, "path", "") != "/_boom"]


def test_dev_cors_allows_any_localhost_port(client):
    r = client.options(
        "/auth/register",
        headers={"Origin": "http://localhost:5174", "Access-Control-Request-Method": "POST"},
    )
    assert r.status_code == 200
    assert r.headers.get("access-control-allow-origin") == "http://localhost:5174"


def test_short_password_message(client):
    r = client.post("/auth/register", json={"username": "shorty", "email": "s@example.com", "password": "ab1"})
    assert r.status_code == 422
    assert "at least 8 characters" in r.text
