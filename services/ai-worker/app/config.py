from typing import Literal
from urllib.parse import urlsplit

from pydantic import Field, SecretStr, model_validator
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

    embedding_enabled: bool = False
    embedding_openai_api_key: SecretStr = SecretStr("")
    embedding_approved_policy_version: str = ""
    embedding_timeout_seconds: int = Field(default=20, ge=1, le=30)

    transcription_enabled: bool = False
    transcription_deepgram_api_key: SecretStr = SecretStr("")
    transcription_deepgram_endpoint: Literal["wss://api.in.deepgram.com/v1/listen"] = (
        "wss://api.in.deepgram.com/v1/listen"
    )
    transcription_cost_per_minute_micro_usd: int | None = Field(default=None, ge=0, le=100000000)
    transcription_api_url: str = ""
    transcription_livekit_url: str = ""
    transcript_producer_key: SecretStr = SecretStr("")
    transcription_max_streams: int = Field(default=12, ge=1, le=24)
    transcription_max_meetings: int = Field(default=4, ge=1, le=8)
    transcription_buffer_ms: int = Field(default=200, ge=20, le=500)
    transcription_provider_timeout_seconds: float = Field(default=1, gt=0, le=5)
    transcription_api_timeout_seconds: float = Field(default=0.4, gt=0, le=0.5)
    transcription_retry_attempts: int = Field(default=3, ge=1, le=5)

    @model_validator(mode="after")
    def transcription_configuration(self):
        if not self.transcription_enabled:
            return self
        if len(self.transcript_producer_key.get_secret_value().encode()) < 32:
            raise ValueError("Transcription requires the existing producer service credential")
        for value, protocols in (
            (self.transcription_api_url, ("http", "https")),
            (self.transcription_livekit_url, ("ws", "wss")),
        ):
            url = urlsplit(value)
            if (
                url.scheme not in protocols
                or not url.hostname
                or url.username
                or url.password
                or url.query
                or url.fragment
                or url.path not in ("", "/")
                or self.ai_worker_env == "production"
                and url.scheme != protocols[1]
            ):
                raise ValueError(
                    "Transcription requires approved service origins and production TLS"
                )
        return self

    @model_validator(mode="after")
    def embedding_configuration(self):
        if self.embedding_enabled and (
            not self.embedding_openai_api_key.get_secret_value()
            or not self.embedding_approved_policy_version.startswith("APPROVED-")
            or len(self.embedding_approved_policy_version) > 100
        ):
            raise ValueError("Embedding requires a provider credential and approved policy version")
        return self
