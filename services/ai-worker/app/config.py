from typing import Annotated, Literal
from urllib.parse import urlsplit
from uuid import UUID

from pydantic import Field, SecretStr, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

ProviderIdentifier = Annotated[str, Field(pattern=r"^(?:[a-z0-9][a-z0-9._-]{0,99})?$")]


class Settings(BaseSettings):
    """Validated settings that control the AI service's application behavior."""

    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
        hide_input_in_errors=True,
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
    embedding_openai_project_id: str = Field(default="", pattern=r"^(?:proj_[A-Za-z0-9_-]{1,95})?$")
    embedding_openai_region: Literal["", "us", "eu", "global"] = ""
    embedding_approved_policy_version: str = ""
    embedding_timeout_seconds: int = Field(default=20, ge=1, le=30)

    facilitation_enabled: bool = False
    agents_enabled: bool = False
    assistant_enabled: bool = False
    assistant_provider: Literal["disabled", "mock", "openai", "google"] = "disabled"
    ai_local_synthetic_authorization: Literal["disabled", "local-synthetic-only"] = "disabled"
    assistant_voice_enabled: bool = False
    assistant_openai_api_key: SecretStr = SecretStr("")
    assistant_openai_model: ProviderIdentifier = ""
    assistant_openai_project_id: str = Field(default="", pattern=r"^(?:proj_[A-Za-z0-9_-]{1,95})?$")
    assistant_openai_deployment_id: UUID | None = None
    assistant_openai_max_input_bytes: int = Field(default=16000, ge=1024, le=32000)
    assistant_openai_speech_api_key: SecretStr = SecretStr("")
    assistant_openai_speech_model: ProviderIdentifier = ""
    assistant_openai_voice: ProviderIdentifier = ""
    assistant_openai_speech_region: Literal["", "us", "eu"] = ""
    assistant_deepgram_speech_api_key: SecretStr = SecretStr("")
    assistant_deepgram_speech_model: str = Field(
        default="", max_length=100, pattern=r"^(?:flux-[a-z0-9-]+-(?:en|hi))?$"
    )
    assistant_max_output_tokens: int = Field(default=2048, ge=1, le=8192)
    assistant_api_url: str = ""
    assistant_livekit_url: str = ""
    assistant_max_meetings: int = Field(default=4, ge=1, le=8)
    assistant_timeout_seconds: float = Field(default=20, gt=0, le=30)
    assistant_first_token_seconds: float = Field(default=5, gt=0, le=20)
    assistant_inactivity_seconds: float = Field(default=5, gt=0, le=20)
    assistant_first_audio_seconds: float = Field(default=5, gt=0, le=20)
    assistant_audio_inactivity_seconds: float = Field(default=3, gt=0, le=10)
    assistant_publication_seconds: float = Field(default=0.5, gt=0, le=2)
    assistant_turn_seconds: float = Field(default=60, gt=0, le=90)
    assistant_barge_in_enabled: bool = False
    assistant_barge_in_activation_seconds: float = Field(default=0.8, ge=0.3, le=3)
    assistant_barge_in_silence_seconds: float = Field(default=1.5, ge=0.5, le=5)

    @model_validator(mode="after")
    def assistant_configuration(self):
        if self.ai_local_synthetic_authorization == "local-synthetic-only" and (
            self.ai_worker_env != "development" or self.assistant_provider != "mock"
        ):
            raise ValueError("Local synthetic authorization requires development and mock provider")
        if self.facilitation_enabled and (
            not (
                self.assistant_provider == "mock"
                and self.ai_worker_env != "production"
                or self.assistant_provider == "openai"
                and self.assistant_enabled
                and self.assistant_voice_enabled
            )
        ):
            raise ValueError("Facilitation requires local mock or approved India speech")
        if self.agents_enabled and (
            self.ai_worker_env == "production"
            or self.assistant_provider
            not in ({"mock", "disabled"} if self.ai_worker_env == "test" else {"mock"})
        ):
            raise ValueError("Agent processing requires local mock or injected test provider")
        if self.ai_worker_env == "production" and self.assistant_provider == "mock":
            raise ValueError("Mock providers cannot be selected in production")
        if self.assistant_provider == "openai" and self.assistant_max_output_tokens < 16:
            raise ValueError("OpenAI Responses requires at least 16 output tokens")
        if not self.assistant_enabled:
            return self
        if self.assistant_provider == "openai":
            if (
                self.ai_worker_env == "development"
                or not self.assistant_openai_deployment_id
                or not self.assistant_openai_project_id
                or not self.assistant_openai_model
                or not self.assistant_openai_api_key.get_secret_value()
            ):
                raise ValueError(
                    "OpenAI processing requires a separate regional and activation decision"
                )
            if self.assistant_voice_enabled and (
                not self.assistant_deepgram_speech_api_key.get_secret_value()
                or not self.assistant_deepgram_speech_model
                or self.assistant_openai_speech_region
            ):
                raise ValueError("Enabled voice requires the separate India Flux configuration")
        if self.assistant_provider == "google":
            raise ValueError("Google Cloud conversational runtime was retired")
        if self.ai_worker_env == "production" and self.assistant_provider != "openai":
            raise ValueError("Production conversational processing has not been activated")
        if self.ai_worker_env == "development" and self.assistant_provider != "mock":
            raise ValueError("Development requires an explicitly selected mock provider")
        if len(self.transcript_producer_key.get_secret_value().encode()) < 32:
            raise ValueError("Assistant requires the existing producer credential")
        for value, schemes in (
            (self.assistant_api_url, ("http", "https")),
            (self.assistant_livekit_url, ("ws", "wss")),
        ):
            url = urlsplit(value)
            if (
                url.scheme not in schemes
                or not url.hostname
                or url.username
                or url.password
                or url.query
                or url.fragment
                or url.path not in ("", "/")
                or self.ai_worker_env == "production"
                and url.scheme != schemes[1]
            ):
                raise ValueError("Assistant requires explicit service origins")
        return self

    transcription_enabled: bool = False
    transcription_managed_enabled: bool = False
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
        region = self.embedding_openai_region
        policy_prefix = f"APPROVED-{region.upper()}-"
        if self.embedding_enabled and (
            not self.embedding_openai_api_key.get_secret_value()
            or not region
            or not self.embedding_approved_policy_version.startswith(policy_prefix)
            or not len(policy_prefix) < len(self.embedding_approved_policy_version) <= 100
        ):
            raise ValueError(
                "Embedding requires a credential and region-bound approved policy version"
            )
        return self
