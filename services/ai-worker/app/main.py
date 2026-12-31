import asyncio
from collections.abc import Callable
from contextlib import asynccontextmanager

from fastapi import FastAPI

from app.agent_mock import MockAgentModel
from app.assistant_media import AgentMedia, LiveKitAgentMedia
from app.assistant_mock import MockLanguageModel, MockTextToSpeech
from app.assistant_openai import OpenAILanguageModel, OpenAITextToSpeech, ProviderCooldown
from app.assistant_providers import LanguageModel, TextToSpeech
from app.assistant_runtime import AssistantRuntime
from app.config import Settings
from app.routes.agents import router as agents_router
from app.routes.assistant import router as assistant_router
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
    llm_factory: Callable[[], LanguageModel] | None = None,
    assistant_media: AgentMedia | None = None,
    assistant_provider_id: str | None = None,
    tts_factory: Callable[[], TextToSpeech] | None = None,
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
    if (
        application_settings.ai_worker_env == "production"
        and application_settings.transcription_enabled
        and not application_settings.transcription_managed_enabled
        and speech_provider is not None
        and speech_provider.provider_id == DeepgramProvider.provider_id
    ):
        raise ValueError("Deepgram capture is approved for local development only")
    runtime = TranscriptionRuntime(
        application_settings, speech_provider, media_factory or LiveKitMedia()
    )
    if application_settings.transcription_enabled and not runtime.available:
        raise ValueError(
            "Transcription requires an approved provider adapter and installed media SDK"
        )

    if (
        llm_factory is not None or tts_factory is not None
    ) and application_settings.ai_worker_env != "test":
        raise ValueError("Injected conversational providers are test-only")
    if application_settings.assistant_provider == "mock":
        if llm_factory is not None or tts_factory is not None:
            raise ValueError("Choose configured or injected providers, not both")
        llm_factory, assistant_provider_id = MockLanguageModel, MockLanguageModel.provider_id
        if application_settings.assistant_voice_enabled:
            tts_factory = MockTextToSpeech
    elif application_settings.assistant_provider == "openai":
        if (
            application_settings.ai_worker_env == "test"
            and application_settings.assistant_enabled
            and (
                llm_factory is None
                or application_settings.assistant_voice_enabled
                and tts_factory is None
            )
        ):
            raise ValueError("Enabled OpenAI tests require an injected transport")
        assistant_provider_id = OpenAILanguageModel.provider_id
        key = application_settings.assistant_openai_api_key.get_secret_value()
        model = application_settings.assistant_openai_model
        if key and model and llm_factory is None:
            text_cooldown = ProviderCooldown()

            def openai_model() -> LanguageModel:
                return OpenAILanguageModel(
                    key,
                    model,
                    max_tokens=application_settings.assistant_max_output_tokens,
                    max_input_bytes=application_settings.assistant_openai_max_input_bytes,
                    project_id=application_settings.assistant_openai_project_id,
                    cooldown=text_cooldown,
                )

            llm_factory = openai_model
        speech_key = application_settings.assistant_openai_speech_api_key.get_secret_value()
        speech_model = application_settings.assistant_openai_speech_model
        voice = application_settings.assistant_openai_voice
        region = application_settings.assistant_openai_speech_region
        if application_settings.assistant_enabled and application_settings.assistant_voice_enabled:
            from app.assistant_deepgram import DeepgramTextToSpeech

            def india_voice() -> TextToSpeech:
                return DeepgramTextToSpeech(
                    application_settings.assistant_deepgram_speech_api_key.get_secret_value(),
                    application_settings.assistant_deepgram_speech_model,
                )

            if tts_factory is None:
                tts_factory = india_voice
        elif (
            speech_key
            and application_settings.assistant_voice_enabled
            and speech_model
            and voice
            and region
        ):
            speech_cooldown = ProviderCooldown()

            def openai_voice() -> TextToSpeech:
                return OpenAITextToSpeech(
                    speech_key,
                    speech_model,
                    voice,
                    region,
                    cooldown=speech_cooldown,
                )

            tts_factory = openai_voice
    assistant = AssistantRuntime(
        application_settings,
        assistant_media or LiveKitAgentMedia(),
        llm_factory,
        tts_factory=tts_factory,
    )
    assistant.provider_id = assistant_provider_id
    if application_settings.assistant_enabled and (
        not assistant.available or not assistant_provider_id
    ):
        raise ValueError("Assistant requires a configured provider and installed media transport")

    @asynccontextmanager
    async def lifespan(_app: FastAPI):
        try:
            yield
        finally:
            try:
                await assistant.aclose()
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
    app.state.agent_factory = (
        MockAgentModel
        if application_settings.assistant_provider == "mock"
        else llm_factory
        if application_settings.ai_worker_env == "test"
        and application_settings.assistant_provider == "disabled"
        else None
    )
    app.state.agent_slots = asyncio.Semaphore(2)
    app.state.agent_cancellations = {}
    app.state.agent_runs = {}
    app.include_router(agents_router)
    app.state.settings = application_settings
    app.state.service_keys = load_keys(application_settings.service_auth_public_keys)
    app.state.transcription = runtime
    app.state.assistant = assistant
    app.include_router(health_router)
    app.include_router(internal_router)
    app.include_router(knowledge_router)
    app.include_router(embeddings_router)
    app.include_router(transcription_router)
    app.include_router(assistant_router)
    return app
