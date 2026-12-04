from functools import cached_property

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    """All runtime configuration. Values come from environment variables or `.env`."""

    model_config = SettingsConfigDict(env_file=".env", env_file_encoding="utf-8", extra="ignore")

    # --- App ---
    environment: str = "development"
    log_level: str = "INFO"
    # Comma-separated list of allowed frontend origins, e.g. "https://studysphere.app,http://localhost:5173"
    cors_origins: str = "http://localhost:5173,http://127.0.0.1:5173"
    # Optional regex for preview deployments, e.g. "https://.*\\.vercel\\.app"
    cors_origin_regex: str | None = None

    # --- Security ---
    secret_key: str
    algorithm: str = "HS256"
    access_token_expire_minutes: int = 60 * 24

    # --- Database ---
    database_url: str = "postgresql://postgres:password@localhost:5433/studysphere"
    db_pool_size: int = 5
    db_max_overflow: int = 10

    # --- Rate limiting (uses Redis when set, otherwise in-memory) ---
    redis_url: str | None = None

    # --- AI providers ---
    gemini_api_key: str = ""
    groq_api_key: str = ""
    gemini_chat_model: str = "gemini-flash-latest"
    # Tried in order when the main model is overloaded (429/5xx) before any text was streamed.
    gemini_fallback_models: str = "gemini-flash-lite-latest,gemini-2.5-flash"
    gemini_embedding_model: str = "gemini-embedding-2"
    groq_fast_model: str = "qwen/qwen3.8-27b"
    # Disable "thinking" for the fast model: routing/grading need ~1 token answers, not reasoning traces.
    groq_reasoning_effort: str | None = "none"
    embedding_dim: int = 768

    # --- RAG tuning ---
    chunk_size: int = 2000
    chunk_overlap: int = 200
    retrieval_top_k: int = 5
    task_top_k: int = 10
    retrieval_max_distance: float = 0.65
    semantic_cache_max_distance: float = 0.03
    history_turns: int = 6
    web_search_enabled: bool = True
    max_concurrent_agent_runs: int = 8

    # --- Ingestion ---
    upload_dir: str = "uploads"
    upload_max_mb: int = 25
    ingestion_workers: int = 2
    embed_batch_size: int = 50

    @cached_property
    def cors_origin_list(self) -> list[str]:
        return [o.strip().rstrip("/") for o in self.cors_origins.split(",") if o.strip()]

    @cached_property
    def cors_regex(self) -> str | None:
        """CORS_ORIGIN_REGEX, or in development any localhost port (Vite moves to 5174+ when 5173 is busy)."""
        if self.cors_origin_regex:
            return self.cors_origin_regex
        if self.environment == "development":
            return r"^https?://(localhost|127\.0\.0\.1)(:\d+)?$"
        return None

    @cached_property
    def gemini_chat_models(self) -> list[str]:
        fallbacks = [m.strip() for m in self.gemini_fallback_models.split(",") if m.strip()]
        return [self.gemini_chat_model, *[m for m in fallbacks if m != self.gemini_chat_model]]

    @property
    def gemini_enabled(self) -> bool:
        return bool(self.gemini_api_key) and self.gemini_api_key != "dummy_key"

    @property
    def groq_enabled(self) -> bool:
        return bool(self.groq_api_key) and self.groq_api_key != "dummy_key"


settings = Settings()
