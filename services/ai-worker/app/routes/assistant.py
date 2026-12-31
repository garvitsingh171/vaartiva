import hashlib
import hmac
from typing import Annotated, Literal
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, ValidationError

from app.assistant_runtime import (
    AgentFailure,
    AssistantRuntime,
    CancelTurnJob,
    StartAgentJob,
    StopAgentJob,
)
from app.security.service_auth import ServicePrincipal, authenticate

router = APIRouter(prefix="/internal/assistant", tags=["assistant"])


class AssistantCapabilities(BaseModel):
    available: bool
    providerId: str | None
    model: str | None = None
    deploymentId: UUID | None = None
    voiceRegion: str | None = None
    voiceModel: str | None = None
    voiceAvailable: bool = False
    voiceConfigured: bool = False
    configured: bool = False
    runtimeEnabled: bool = False
    localSyntheticAuthorized: bool = False
    facilitationAvailable: bool = False


class DispatchAccepted(BaseModel):
    status: Literal["REQUESTED"] = "REQUESTED"
    sessionId: UUID


@router.get("/capabilities", response_model=AssistantCapabilities)
def capabilities(request: Request, _principal: Annotated[ServicePrincipal, Depends(authenticate)]):
    runtime: AssistantRuntime = request.app.state.assistant
    india_voice = (
        runtime.provider_id == "openai"
        and runtime.available
        and runtime.settings.assistant_voice_enabled
        and runtime.tts_factory is not None
    )
    return AssistantCapabilities(
        available=runtime.available,
        providerId=runtime.provider_id,
        deploymentId=runtime.settings.assistant_openai_deployment_id
        if runtime.provider_id == "openai"
        else None,
        model=(runtime.settings.assistant_openai_model or None)
        if runtime.provider_id == "openai"
        else None,
        voiceRegion="in"
        if india_voice
        else (runtime.settings.assistant_openai_speech_region or None)
        if runtime.provider_id == "openai"
        else None,
        voiceModel=runtime.settings.assistant_deepgram_speech_model if india_voice else None,
        voiceAvailable=runtime.available and runtime.tts_factory is not None,
        voiceConfigured=runtime.tts_factory is not None,
        configured=runtime.factory is not None,
        runtimeEnabled=runtime.settings.assistant_enabled,
        localSyntheticAuthorized=(
            runtime.settings.ai_local_synthetic_authorization == "local-synthetic-only"
            and runtime.settings.ai_worker_env == "development"
            and runtime.settings.assistant_provider == "mock"
            and runtime.provider_id == "mock-local"
        ),
        facilitationAvailable=runtime.available and runtime.settings.facilitation_enabled,
    )


@router.post(
    "/start",
    status_code=202,
    response_model=DispatchAccepted,
    openapi_extra={
        "requestBody": {
            "required": True,
            "content": {
                "application/json": {"schema": StartAgentJob.model_json_schema(by_alias=True)}
            },
        }
    },
)
async def start(request: Request, principal: Annotated[ServicePrincipal, Depends(authenticate)]):
    raw = bytearray()
    async for chunk in request.stream():
        raw.extend(chunk)
        if len(raw) > 16384:
            raise HTTPException(413, "Agent job too large")
    if not hmac.compare_digest(hashlib.sha256(raw).hexdigest(), principal.body_sha256 or ""):
        raise HTTPException(403, "Agent job digest mismatch")
    try:
        job = StartAgentJob.model_validate_json(raw)
    except ValidationError:
        raise HTTPException(400, "Invalid agent job") from None
    runtime: AssistantRuntime = request.app.state.assistant
    try:
        await runtime.start(job)
    except (AgentFailure, OSError, TimeoutError, ValidationError):
        raise HTTPException(503, "Assistant unavailable or ownership refused") from None
    return DispatchAccepted(sessionId=job.session_id)


class StopAccepted(BaseModel):
    status: Literal["STOPPED"] = "STOPPED"
    sessionId: UUID


class CancelAccepted(BaseModel):
    status: Literal["CANCELLED"] = "CANCELLED"
    requestId: UUID


@router.post(
    "/cancel",
    response_model=CancelAccepted,
    openapi_extra={
        "requestBody": {
            "required": True,
            "content": {
                "application/json": {"schema": CancelTurnJob.model_json_schema(by_alias=True)}
            },
        }
    },
)
async def cancel(request: Request, principal: Annotated[ServicePrincipal, Depends(authenticate)]):
    raw = bytearray()
    async for chunk in request.stream():
        raw.extend(chunk)
        if len(raw) > 1024:
            raise HTTPException(413, "Cancel job too large")
    if not hmac.compare_digest(hashlib.sha256(raw).hexdigest(), principal.body_sha256 or ""):
        raise HTTPException(403, "Cancel job digest mismatch")
    try:
        job = CancelTurnJob.model_validate_json(raw)
    except ValidationError:
        raise HTTPException(400, "Invalid cancel job") from None
    runtime: AssistantRuntime = request.app.state.assistant
    try:
        await runtime.cancel_turn(job)
    except (OSError, TimeoutError):
        raise HTTPException(503, "Turn cleanup unconfirmed") from None
    return CancelAccepted(requestId=job.request_id)


@router.post(
    "/stop",
    response_model=StopAccepted,
    openapi_extra={
        "requestBody": {
            "required": True,
            "content": {
                "application/json": {"schema": StopAgentJob.model_json_schema(by_alias=True)}
            },
        }
    },
)
async def stop(request: Request, principal: Annotated[ServicePrincipal, Depends(authenticate)]):
    raw = bytearray()
    async for chunk in request.stream():
        raw.extend(chunk)
        if len(raw) > 1024:
            raise HTTPException(413, "Stop job too large")
    if not hmac.compare_digest(hashlib.sha256(raw).hexdigest(), principal.body_sha256 or ""):
        raise HTTPException(403, "Stop job digest mismatch")
    try:
        job = StopAgentJob.model_validate_json(raw)
    except ValidationError:
        raise HTTPException(400, "Invalid stop job") from None
    runtime: AssistantRuntime = request.app.state.assistant
    try:
        await runtime.stop(job)
    except (OSError, TimeoutError):
        raise HTTPException(503, "Media cleanup unconfirmed") from None
    return StopAccepted(sessionId=job.session_id)
