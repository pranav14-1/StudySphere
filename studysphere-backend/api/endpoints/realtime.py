import asyncio
import json
import logging

from fastapi import APIRouter, WebSocket, WebSocketDisconnect
from sqlalchemy import select

from api.websockets import manager
from core.security import decode_access_token
from db.database import run_db
from models.workspace import WorkspaceMember

logger = logging.getLogger(__name__)
router = APIRouter()

AUTH_TIMEOUT_SECONDS = 10
CLOSE_UNAUTHORIZED = 4401
CLOSE_FORBIDDEN = 4403


def _is_member(db, workspace_id: int, user_id: int) -> bool:
    return (
        db.scalar(
            select(WorkspaceMember.id).where(
                WorkspaceMember.workspace_id == workspace_id, WorkspaceMember.user_id == user_id
            )
        )
        is not None
    )


@router.websocket("/ws/{workspace_id}")
async def workspace_socket(websocket: WebSocket, workspace_id: int):
    """Realtime channel for a workspace.

    Protocol: the client's first message must be {"type": "auth", "token": "<JWT>"} (the token is
    never put in the URL, so it doesn't end up in proxy logs). Then the server sends {"event": "ready"}.
    Clients may send {"type": "ping"} and receive {"event": "pong"}.
    """
    await websocket.accept()
    try:
        raw = await asyncio.wait_for(websocket.receive_text(), timeout=AUTH_TIMEOUT_SECONDS)
        msg = json.loads(raw)
    except (asyncio.TimeoutError, WebSocketDisconnect, ValueError):
        await _safe_close(websocket, CLOSE_UNAUTHORIZED)
        return

    user_id = decode_access_token(msg.get("token")) if isinstance(msg, dict) and msg.get("type") == "auth" else None
    if not user_id:
        await _safe_close(websocket, CLOSE_UNAUTHORIZED)
        return
    if not await run_db(_is_member, workspace_id, user_id):
        await _safe_close(websocket, CLOSE_FORBIDDEN)
        return

    manager.register(websocket, workspace_id, user_id)
    try:
        await websocket.send_json({"event": "ready", "workspace_id": workspace_id})
        while True:
            text = await websocket.receive_text()
            if text == "ping" or '"ping"' in text:
                await websocket.send_json({"event": "pong"})
    except WebSocketDisconnect:
        pass
    except Exception:
        logger.debug("socket closed with error", exc_info=True)
    finally:
        manager.disconnect(websocket, workspace_id)


async def _safe_close(websocket: WebSocket, code: int) -> None:
    try:
        await websocket.close(code=code)
    except Exception:
        pass
