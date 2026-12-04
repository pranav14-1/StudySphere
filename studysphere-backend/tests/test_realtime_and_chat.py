import pytest
from starlette.websockets import WebSocketDisconnect


def _ws_close_code(client, wid, first_message):
    with pytest.raises(WebSocketDisconnect) as exc:
        with client.websocket_connect(f"/ws/{wid}") as ws:
            if first_message is not None:
                ws.send_json(first_message)
            ws.receive_json()
    return exc.value.code


def test_websocket_requires_auth_and_membership(client, alice, bob, workspace):
    wid = workspace["id"]
    assert _ws_close_code(client, wid, {"type": "auth", "token": "garbage"}) == 4401
    assert _ws_close_code(client, wid, {"hello": "world"}) == 4401
    assert _ws_close_code(client, wid, {"type": "auth", "token": bob["token"]}) == 4403

    with client.websocket_connect(f"/ws/{wid}") as ws:
        ws.send_json({"type": "auth", "token": alice["token"]})
        assert ws.receive_json()["event"] == "ready"
        ws.send_json({"type": "ping"})
        assert ws.receive_json()["event"] == "pong"


def test_chat_accepts_and_broadcasts(client, alice, workspace, monkeypatch):
    calls = []

    async def fake_run_agent(workspace_id, run_id, question, user_message_id):
        calls.append((workspace_id, question, user_message_id))

    monkeypatch.setattr("services.agent_service.run_agent", fake_run_agent)
    wid = workspace["id"]

    with client.websocket_connect(f"/ws/{wid}") as ws:
        ws.send_json({"type": "auth", "token": alice["token"]})
        ws.receive_json()
        r = client.post(
            f"/workspaces/{wid}/chat",
            json={"message": "  What is entropy?  ", "client_id": "c1"},
            headers=alice["headers"],
        )
        assert r.status_code == 202, r.text
        body = r.json()
        event = ws.receive_json()
        assert event["event"] == "new_message"
        assert event["client_id"] == "c1"
        assert event["run_id"] == body["run_id"]
        assert event["message"]["message"] == "What is entropy?"

    history = client.get(f"/workspaces/{wid}/messages", headers=alice["headers"]).json()
    assert history["has_more"] is False
    assert [m["message"] for m in history["messages"]] == ["What is entropy?"]
    assert calls == [(wid, "What is entropy?", body["user_message_id"])]


def test_chat_validation(client, alice, workspace):
    wid = workspace["id"]
    assert client.post(f"/workspaces/{wid}/chat", json={"message": ""}, headers=alice["headers"]).status_code == 422
    assert (
        client.post(f"/workspaces/{wid}/chat", json={"message": "x" * 4001}, headers=alice["headers"]).status_code
        == 422
    )


def test_message_pagination(client, alice, workspace):
    from db.database import SessionLocal
    from models.chat_message import ChatMessage

    wid = workspace["id"]
    with SessionLocal() as db:
        for i in range(5):
            db.add(
                ChatMessage(workspace_id=wid, user_id=alice["id"], sender_name="alice", role="user", message=f"m{i}")
            )
        db.commit()
    page = client.get(f"/workspaces/{wid}/messages?limit=2", headers=alice["headers"]).json()
    assert [m["message"] for m in page["messages"]] == ["m3", "m4"] and page["has_more"]
    older = client.get(
        f"/workspaces/{wid}/messages?limit=10&before_id={page['messages'][0]['id']}", headers=alice["headers"]
    ).json()
    assert [m["message"] for m in older["messages"]] == ["m0", "m1", "m2"] and not older["has_more"]


def test_removed_member_is_disconnected(client, alice, bob, workspace):
    wid = workspace["id"]
    code = client.get(f"/workspaces/{wid}/invite", headers=alice["headers"]).json()["code"]
    client.post("/workspaces/join", json={"code": code}, headers=bob["headers"])

    with client.websocket_connect(f"/ws/{wid}") as ws:
        ws.send_json({"type": "auth", "token": bob["token"]})
        assert ws.receive_json()["event"] == "ready"
        assert client.delete(f"/workspaces/{wid}/members/{bob['id']}", headers=alice["headers"]).status_code == 204
        with pytest.raises(WebSocketDisconnect) as exc:
            ws.receive_json()
        assert exc.value.code == 4403
