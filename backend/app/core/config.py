"""All settings come from environment variables (or a local .env file). Nothing secret is hard-coded."""
from functools import lru_cache

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    database_url: str = ""
    supabase_url: str = ""
    supabase_jwt_secret: str = ""          # legacy HS256 projects only
    cors_origins: str = "http://localhost:5173"

    ai_provider: str = "none"              # none | gemini | openai
    ai_api_key: str = ""
    ai_model: str = ""
    ai_base_url: str = ""

    geo_provider: str = "ipwhois"          # ipwhois | none
    track_rate_limit_per_minute: int = 120  # per site key + client IP
    insights_cache_hours: int = 6

    @property
    def sqlalchemy_url(self) -> str:
        """Accepts the plain postgresql:// string Supabase shows and selects the psycopg 3 driver."""
        url = self.database_url.strip()
        for prefix in ("postgresql://", "postgres://"):
            if url.startswith(prefix):
                return "postgresql+psycopg://" + url[len(prefix):]
        return url

    @property
    def cors_origin_list(self) -> list[str]:
        return [o.strip().rstrip("/") for o in self.cors_origins.split(",") if o.strip()]


@lru_cache
def get_settings() -> Settings:
    return Settings()
