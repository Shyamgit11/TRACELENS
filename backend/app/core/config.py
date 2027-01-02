"""Environment-based configuration. No other module reads environment variables."""

from functools import lru_cache
from typing import Literal

from pydantic import SecretStr, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

INSECURE_SECRET = "development-only-secret-change-me-now"  # noqa: S105


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_prefix="TRACELENS_", env_file=".env", extra="ignore", env_ignore_empty=True
    )

    app_name: str = "TraceLens"
    environment: Literal["development", "test", "staging", "production"] = "development"
    log_level: str = "INFO"

    database_url: str = "postgresql+psycopg://tracelens:tracelens@localhost:5432/tracelens"
    redis_url: str = "redis://localhost:6379/0"

    jwt_secret: SecretStr = SecretStr(INSECURE_SECRET)
    access_token_minutes: int = 15
    refresh_token_days: int = 14
    cookie_secure: bool = False
    allow_registration: bool = True
    cors_origins: list[str] = ["http://localhost:5173"]

    # Limits are "requests per minute" with an equal burst.
    rate_limit_auth_per_minute: int = 20
    rate_limit_api_per_minute: int = 600
    rate_limit_ingest_per_minute: int = 1200
    max_live_connections: int = 200  # Per project and API process.
    database_timeout_seconds: int = 30
    max_batch_items: int = 1000
    max_body_bytes: int = 2_000_000

    log_retention_days: int = 14
    metric_retention_days: int = 30

    # Detection
    detection_interval_seconds: int = 15
    baseline_minutes: int = 120
    min_baseline_minutes: int = 10
    z_threshold: float = 6.0
    # 6 runs span 75 seconds. Features cover a trailing minute, so one slow 10-second window can
    # look abnormal for a whole minute. Asking for more than that removes most false incidents.
    hits_to_open_incident: int = 6
    incident_merge_minutes: int = 15

    # Investigation
    investigation_settle_seconds: int = 45
    investigation_daily_limit: int = 50
    llm_provider: Literal["none", "anthropic", "openai_compatible"] = "none"
    llm_model: str = "claude-sonnet-5-6"
    llm_api_key: SecretStr | None = None
    llm_base_url: str | None = None
    llm_timeout_seconds: float = 90
    llm_max_output_tokens: int = 4000
    # Your provider's prices, in US dollars per million tokens. Without them no cost is shown.
    llm_input_price: float | None = None
    llm_output_price: float | None = None
    evidence_max_chars: int = 40_000

    # Incident memory
    embedding_provider: Literal["hashing", "fastembed"] = "hashing"
    memory_min_similarity: float = 0.45

    otel_enabled: bool = False

    @model_validator(mode="after")
    def refuse_insecure_production(self) -> "Settings":
        if self.environment in ("staging", "production"):
            secret = self.jwt_secret.get_secret_value()
            if secret == INSECURE_SECRET or len(secret) < 32:
                raise ValueError("Set TRACELENS_JWT_SECRET to a random value of 32+ characters")
            if not self.cookie_secure:
                raise ValueError("TRACELENS_COOKIE_SECURE must be true in production")
            if ":tracelens@" in self.database_url:
                raise ValueError("Change the default database password in production")
        return self


@lru_cache
def get_settings() -> Settings:
    return Settings()
