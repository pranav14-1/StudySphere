from slowapi import Limiter
from slowapi.util import get_remote_address
from starlette.requests import Request

from core.config import settings
from core.security import decode_access_token


def _rate_limit_key(request: Request) -> str:
    """Limit per authenticated user; fall back to client IP for anonymous calls."""
    auth = request.headers.get("authorization", "")
    if auth.lower().startswith("bearer "):
        user_id = decode_access_token(auth[7:])
        if user_id:
            return f"user:{user_id}"
    return f"ip:{get_remote_address(request)}"


limiter = Limiter(
    key_func=_rate_limit_key,
    storage_uri=settings.redis_url or "memory://",
    headers_enabled=False,
)
