from datetime import timedelta

from jose import jwt

from core.config import settings
from core.security import create_access_token, decode_access_token


def test_register_login_me(client):
    r = client.post("/auth/register", json={"username": "carol", "email": "Carol@Example.com", "password": "s3cret-pw"})
    assert r.status_code == 201
    assert r.json()["user"]["email"] == "carol@example.com"

    r = client.post("/auth/login", data={"username": "CAROL", "password": "s3cret-pw"})
    assert r.status_code == 200
    token = r.json()["access_token"]

    r = client.get("/auth/me", headers={"Authorization": f"Bearer {token}"})
    assert r.status_code == 200
    assert r.json()["username"] == "carol"


def test_login_by_email_and_wrong_password(client, alice):
    assert (
        client.post("/auth/login", data={"username": "alice@example.com", "password": "Passw0rd!"}).status_code == 200
    )
    assert client.post("/auth/login", data={"username": "alice", "password": "nope-nope1"}).status_code == 401
    assert client.post("/auth/login", data={"username": "ghost", "password": "nope-nope1"}).status_code == 401


def test_duplicate_and_weak_passwords_rejected(client, alice):
    r = client.post("/auth/register", json={"username": "ALICE", "email": "x@example.com", "password": "Passw0rd!"})
    assert r.status_code == 409
    r = client.post("/auth/register", json={"username": "dave", "email": "d@example.com", "password": "short"})
    assert r.status_code == 422
    r = client.post("/auth/register", json={"username": "dave", "email": "d@example.com", "password": "onlyletters"})
    assert r.status_code == 422
    r = client.post("/auth/register", json={"username": "bad name!", "email": "d@example.com", "password": "Passw0rd!"})
    assert r.status_code == 422


def test_non_access_tokens_are_rejected(client, alice):
    # A token signed with our key but of another type must not authenticate (old invite tokens).
    forged = jwt.encode({"sub": str(alice["id"]), "type": "invite"}, settings.secret_key, algorithm=settings.algorithm)
    assert decode_access_token(forged) is None
    assert client.get("/auth/me", headers={"Authorization": f"Bearer {forged}"}).status_code == 401

    expired = create_access_token(alice["id"], expires_delta=timedelta(seconds=-1))
    assert client.get("/auth/me", headers={"Authorization": f"Bearer {expired}"}).status_code == 401
    assert client.get("/auth/me").status_code == 401
