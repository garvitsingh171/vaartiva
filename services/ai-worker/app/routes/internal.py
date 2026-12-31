import hashlib
from typing import Annotated

from fastapi import APIRouter, Depends, Request

from app.embeddings import MODEL
from app.schemas import HealthResponse
from app.security.service_auth import ServicePrincipal, authenticate

router = APIRouter()


@router.get(
    "/internal/connectivity",
    response_model=HealthResponse,
    operation_id="getAiWorkerConnectivity",
    summary="Check authenticated service connectivity",
)
async def connectivity(
    _principal: Annotated[ServicePrincipal, Depends(authenticate)],
) -> HealthResponse:
    return HealthResponse(status="ok", service="vaartiva-ai-worker")


@router.get(
    "/internal/readiness",
    operation_id="getAiWorkerReadiness",
    summary="Inspect local configuration without provider requests",
)
async def readiness(
    request: Request, _principal: Annotated[ServicePrincipal, Depends(authenticate)]
):
    settings = request.app.state.settings
    embedding = [
        settings.embedding_openai_region,
        settings.embedding_openai_project_id,
        settings.embedding_approved_policy_version,
    ]
    return {
        "embedding": {
            "enabled": settings.embedding_enabled,
            "credentialsConfigured": bool(settings.embedding_openai_api_key.get_secret_value()),
            "region": embedding[0] or None,
            "model": MODEL,
            "policyFingerprint": hashlib.sha256("\n".join(embedding).encode()).hexdigest()
            if embedding[2]
            else None,
        },
        "transcription": {
            "enabled": settings.transcription_enabled,
            "managed": settings.transcription_managed_enabled,
            "credentialsConfigured": bool(
                settings.transcription_deepgram_api_key.get_secret_value()
            ),
            "region": "in",
            "model": "nova-3",
        },
        "assistant": {
            "enabled": settings.assistant_enabled,
            "provider": settings.assistant_provider,
            "model": settings.assistant_openai_model or None,
            "region": "global" if settings.assistant_provider == "openai" else None,
            "credentialsConfigured": bool(settings.assistant_openai_api_key.get_secret_value()),
            "voiceEnabled": settings.assistant_voice_enabled,
            "voiceModel": settings.assistant_deepgram_speech_model or None,
            "voiceCredentialsConfigured": bool(
                settings.assistant_deepgram_speech_api_key.get_secret_value()
            ),
            "facilitationEnabled": settings.facilitation_enabled,
        },
        "documentExtractionEnabled": settings.knowledge_processing_enabled,
        "specialistsEnabled": settings.agents_enabled,
        "providerAccess": "UNVERIFIED",
    }
