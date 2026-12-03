from typing import Literal

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    """Validated settings that control the AI service's application behavior."""

    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
    )

    ai_worker_env: Literal["development", "test", "production"] = "development"
    service_auth_public_keys: dict[str, str] = {}
