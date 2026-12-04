import asyncio
import json
import logging
from collections import defaultdict

from fastapi import WebSocket

logger = logging.getLogger(__name__)

SEND_TIMEOUT_SECONDS = 5


class ConnectionManager:
    """Tracks live sockets per workspace and fans events out concurrently.

    Single-process only: to run several API workers, back this with Redis pub/sub.
    """

    def __init__(self) -> None:
        self._connections: dict[int, set[WebSocket]] = defaultdict(set)
        self._users: dict[WebSocket, int] = {}

    def register(self, websocket: WebSocket, workspace_id: int, user_id: int | None = None) -> None:
        self._connections[workspace_id].add(websocket)
        if user_id is not None:
            self._users[websocket] = user_id

    def disconnect(self, websocket: WebSocket, workspace_id: int) -> None:
        conns = self._connections.get(workspace_id)
        if conns is None:
            return
        conns.discard(websocket)
        self._users.pop(websocket, None)
        if not conns:
            self._connections.pop(workspace_id, None)

    def connection_count(self, workspace_id: int) -> int:
        return len(self._connections.get(workspace_id, ()))

    async def broadcast(self, workspace_id: int, message: dict) -> None:
        conns = list(self._connections.get(workspace_id, ()))
        if not conns:
            return
        payload = json.dumps(message, default=str)

        async def _send(ws: WebSocket) -> None:
            try:
                await asyncio.wait_for(ws.send_text(payload), timeout=SEND_TIMEOUT_SECONDS)
            except Exception:  # slow or dead client: drop it rather than stall everyone
                self.disconnect(ws, workspace_id)

        await asyncio.gather(*(_send(ws) for ws in conns))

    # Backwards-compatible name used across services.
    broadcast_to_workspace = broadcast

    async def close_user(self, workspace_id: int, user_id: int, code: int = 4403) -> None:
        """Disconnects a user who lost access (removed or left)."""
        for ws in [w for w in self._connections.get(workspace_id, ()) if self._users.get(w) == user_id]:
            self.disconnect(ws, workspace_id)
            try:
                await ws.close(code=code)
            except Exception:
                logger.debug("socket already closed")

    async def close_workspace(self, workspace_id: int, code: int = 4404) -> None:
        for ws in list(self._connections.pop(workspace_id, ())):
            self._users.pop(ws, None)
            try:
                await ws.close(code=code)
            except Exception:
                logger.debug("socket already closed")


manager = ConnectionManager()
