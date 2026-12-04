"""Thin async wrappers around the AI providers.

- Groq (`GROQ_FAST_MODEL`, default qwen3.8-27b): fast, cheap decisions (routing, grading, rewriting, guarding).
- Gemini: embeddings and final answer generation (streamed, with model failover).

Clients are created once and reused; every call is non-blocking.
"""

import asyncio
import json
import logging
import random
import time
from collections.abc import AsyncIterator, Sequence
from functools import lru_cache

from google import genai
from google.genai import errors as genai_errors
from google.genai import types as genai_types
from groq import AsyncGroq
from groq import RateLimitError as GroqRateLimitError

from core.config import settings

logger = logging.getLogger(__name__)


class AIConfigError(RuntimeError):
    """An AI provider is not configured (missing API key)."""


class AIRateLimitError(RuntimeError):
    """The provider is rate limiting us."""


@lru_cache(maxsize=1)
def _gemini() -> genai.Client:
    if not settings.gemini_enabled:
        raise AIConfigError("GEMINI_API_KEY is not configured")
    # Hard ceiling per HTTP request (ms); streaming has its own first-token deadline below.
    return genai.Client(api_key=settings.gemini_api_key, http_options=genai_types.HttpOptions(timeout=60_000))


@lru_cache(maxsize=1)
def _groq() -> AsyncGroq:
    if not settings.groq_enabled:
        raise AIConfigError("GROQ_API_KEY is not configured")
    return AsyncGroq(api_key=settings.groq_api_key, timeout=20.0, max_retries=2)


def is_rate_limit_error(exc: BaseException) -> bool:
    if isinstance(exc, (AIRateLimitError, GroqRateLimitError)):
        return True
    if isinstance(exc, genai_errors.APIError) and exc.code == 429:
        return True
    text = str(exc).lower()
    return "429" in text or "resource_exhausted" in text or "rate limit" in text


FIRST_TOKEN_TIMEOUT = 20.0
MODEL_COOLDOWN_SECONDS = 60.0
_model_cooldown: dict[str, float] = {}  # model -> monotonic time until which it is skipped


def is_retryable_error(exc: BaseException) -> bool:
    """Rate limits, timeouts and transient provider outages (overloaded / unavailable)."""
    if isinstance(exc, asyncio.TimeoutError):
        return True
    if is_rate_limit_error(exc):
        return True
    if isinstance(exc, genai_errors.ServerError):
        return True
    return isinstance(exc, genai_errors.APIError) and exc.code in (500, 502, 503, 504)


# ---------------------------------------------------------------- Groq (fast LLM)


async def fast_complete(
    system: str,
    user: str,
    *,
    max_tokens: int = 256,
    json_mode: bool = False,
    temperature: float = 0.0,
) -> str:
    kwargs: dict = {}
    if settings.groq_reasoning_effort:
        kwargs["reasoning_effort"] = settings.groq_reasoning_effort
    if json_mode:
        kwargs["response_format"] = {"type": "json_object"}
    resp = await _groq().chat.completions.create(
        model=settings.groq_fast_model,
        messages=[{"role": "system", "content": system}, {"role": "user", "content": user}],
        temperature=temperature,
        max_tokens=max_tokens,
        **kwargs,
    )
    return (resp.choices[0].message.content or "").strip()


async def fast_json(system: str, user: str, *, max_tokens: int = 256) -> dict:
    raw = await fast_complete(system, user, max_tokens=max_tokens, json_mode=True)
    try:
        data = json.loads(raw)
        return data if isinstance(data, dict) else {}
    except json.JSONDecodeError:
        logger.warning("fast_json: model returned non-JSON: %r", raw[:200])
        return {}


# ---------------------------------------------------------------- Gemini embeddings


async def _with_backoff(fn, *, attempts: int = 6, base: float = 2.0):
    for attempt in range(attempts):
        try:
            return await fn()
        except Exception as exc:  # noqa: BLE001 - re-raised below
            if not is_retryable_error(exc) or attempt == attempts - 1:
                raise
            delay = min(60.0, base * 2**attempt) + random.uniform(0, 1)
            logger.info("Provider busy (%s); retrying in %.1fs", type(exc).__name__, delay)
            await asyncio.sleep(delay)


async def embed_texts(
    texts: Sequence[str],
    *,
    task_type: str = "RETRIEVAL_DOCUMENT",
    batch_size: int | None = None,
    on_progress=None,
) -> list[list[float]]:
    """Embeds many texts using batched requests (one API call per batch, not per chunk)."""
    client = _gemini()
    size = batch_size or settings.embed_batch_size
    config = genai_types.EmbedContentConfig(task_type=task_type, output_dimensionality=settings.embedding_dim)
    vectors: list[list[float]] = []
    for start in range(0, len(texts), size):
        # One Content per text: gemini-embedding-2 merges a plain list of strings into ONE embedding.
        batch = [genai_types.Content(parts=[genai_types.Part(text=t)]) for t in texts[start : start + size]]

        async def _call(batch=batch):
            return await client.aio.models.embed_content(
                model=settings.gemini_embedding_model, contents=batch, config=config
            )

        resp = await _with_backoff(_call)
        if len(resp.embeddings) != len(batch):
            raise RuntimeError(f"Embedding API returned {len(resp.embeddings)} vectors for {len(batch)} inputs")
        vectors.extend(list(e.values) for e in resp.embeddings)
        if on_progress:
            await on_progress(min(start + size, len(texts)), len(texts))
    return vectors


async def embed_query(text: str) -> list[float]:
    vectors = await embed_texts([text], task_type="RETRIEVAL_QUERY")
    return vectors[0]


# ---------------------------------------------------------------- Gemini generation


async def stream_generate(
    system: str,
    contents: list[dict],
    *,
    temperature: float = 0.2,
) -> AsyncIterator[str]:
    """Streams text from Gemini. `contents` is a list of {"role": "user"|"model", "text": str}.

    If the model is overloaded before the first token arrives, retries briefly and then falls back
    to the next configured model, so users rarely see provider outages.
    """
    client = _gemini()
    payload = [genai_types.Content(role=c["role"], parts=[genai_types.Part(text=c["text"])]) for c in contents]
    config = genai_types.GenerateContentConfig(system_instruction=system, temperature=temperature)
    now = time.monotonic()
    healthy = [m for m in settings.gemini_chat_models if _model_cooldown.get(m, 0) <= now]
    models = healthy or settings.gemini_chat_models  # everything cooling down: try anyway
    last_exc: BaseException | None = None

    for model in models:
        for attempt in range(2):
            started = False
            try:
                stream = await asyncio.wait_for(
                    client.aio.models.generate_content_stream(model=model, contents=payload, config=config),
                    timeout=FIRST_TOKEN_TIMEOUT,
                )
                iterator = stream.__aiter__()
                while True:
                    try:
                        # Fail over quickly if the model stalls before saying anything.
                        timeout = None if started else FIRST_TOKEN_TIMEOUT
                        chunk = await asyncio.wait_for(iterator.__anext__(), timeout=timeout)
                    except StopAsyncIteration:
                        return
                    text = getattr(chunk, "text", None)
                    if text:
                        started = True
                        yield text
            except Exception as exc:
                if started or not is_retryable_error(exc):
                    raise
                last_exc = exc
                logger.warning("Gemini model %s unavailable (%s)", model, exc.__class__.__name__)
                if attempt == 0 and isinstance(exc, genai_errors.APIError) and exc.code == 429:
                    await asyncio.sleep(0.8 + random.uniform(0, 0.4))  # brief retry for per-minute limits
                    continue
                # Overloaded / timed out / out of quota: skip this model for a while so later
                # requests go straight to a healthy one instead of paying the failure delay again.
                _model_cooldown[model] = time.monotonic() + MODEL_COOLDOWN_SECONDS
                break
    assert last_exc is not None
    raise last_exc
