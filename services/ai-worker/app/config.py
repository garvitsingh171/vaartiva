from typing import Literal

from pydantic import Field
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
    knowledge_processing_enabled: bool = False
    knowledge_max_bytes: int = Field(default=10_485_760, ge=1, le=20_971_520)
    knowledge_scanner_host: str = Field(default="127.0.0.1", min_length=1, max_length=253)
    knowledge_scanner_port: int = Field(default=3310, ge=1, le=65535)
    knowledge_scan_timeout_seconds: int = Field(default=20, ge=1, le=30)
    knowledge_process_timeout_seconds: int = Field(default=60, ge=5, le=90)
