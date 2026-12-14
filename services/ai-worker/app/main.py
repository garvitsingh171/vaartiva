from contextlib import asynccontextmanager

from fastapi import FastAPI

from app.config import Settings
from app.routes.embeddings import router as embeddings_router
from app.routes.health import router as health_router
from app.routes.internal import router as internal_router
from app.routes.knowledge import router as knowledge_router
from app.routes.transcription import router as transcription_router
from app.security.service_auth import load_keys
from app.transcription import SpeechProvider
from app.transcription_deepgram import DeepgramProvider
from app.transcription_media import LiveKitMedia, MediaFactory
from app.transcription_runtime import TranscriptionRuntime


def create_app(
    settings: Settings | None = None,
    *,
    speech_provider: SpeechProvider | None = None,
    media_factory: MediaFactory | None = None,
) -> FastAPI:
    application_settings = settings if settings is not None else Settings()
    if (
        application_settings.ai_worker_env == "production"
        and not application_settings.service_auth_public_keys
    ):
        raise ValueError("Production requires service authentication public keys")
    documentation_enabled = application_settings.ai_worker_env != "production"
    if (
        speech_provider is None
        and application_settings.transcription_deepgram_api_key.get_secret_value()
    ):
        speech_provider = DeepgramProvider(
            application_settings.transcription_deepgram_api_key.get_secret_value(),
            endpoint=application_settings.transcription_deepgram_endpoint,
            timeout=application_settings.transcription_provider_timeout_seconds,
        )
    runtime = TranscriptionRuntime(
        application_settings, speech_provider, media_factory or LiveKitMedia()
    )
    if application_settings.transcription_enabled and not runtime.available:
        raise ValueError(
            "Transcription requires an approved provider adapter and installed media SDK"
        )

    @asynccontextmanager
    async def lifespan(_app: FastAPI):
        try:
            yield
        finally:
            await runtime.aclose()

    app = FastAPI(
        title="Vaartiva AI Worker",
        version="0.1.0",
        debug=False,
        lifespan=lifespan,
        servers=[
            {"url": "http://127.0.0.1:8000", "description": "Local FastAPI development server"}
        ],
        docs_url="/docs" if documentation_enabled else None,
        redoc_url="/redoc" if documentation_enabled else None,
        openapi_url="/openapi.json" if documentation_enabled else None,
    )
    app.state.settings = application_settings
    app.state.service_keys = load_keys(application_settings.service_auth_public_keys)
    app.state.transcription = runtime
    app.include_router(health_router)
    app.include_router(internal_router)
    app.include_router(knowledge_router)
    app.include_router(embeddings_router)
    app.include_router(transcription_router)
    return app
