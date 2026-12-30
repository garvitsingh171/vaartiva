import hashlib
import hmac
from typing import Annotated, Literal
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, ValidationError

from app.security.service_auth import ServicePrincipal, authenticate
from app.transcription import SessionFailure
from app.transcription_runtime import CaptureActivity, StartCaptureJob, TranscriptionRuntime

router = APIRouter(prefix="/internal/transcription", tags=["transcription"])


class TranscriptionCapabilities(BaseModel):
    available: bool
    providerId: str | None
    transportAvailable: bool
    activeStreams: int
    submittedAudioMs: int
    confirmedAudioMs: int
    estimatedCostMicroUsd: int | None
    configured: bool
    runtimeEnabled: bool
    regionalValidation: bool
    modelImprovementOptOut: bool
    managedRuntimeEnabled: bool
    activeMeetings: int
    firstCaptionLatencySamples: int
    firstCaptionLatencyTotalMs: int
    providerFailures: int
    providerBillingErrors: int
    providerRateLimits: int
    usageBudgetExhaustions: int
    captureActivity: CaptureActivity | None = None


class CaptureAccepted(BaseModel):
    status: Literal["REQUESTED"] = "REQUESTED"
    sessionId: UUID


@router.get("/capabilities", response_model=TranscriptionCapabilities)
async def capabilities(
    request: Request,
    _principal: Annotated[ServicePrincipal, Depends(authenticate)],
) -> TranscriptionCapabilities:
    runtime: TranscriptionRuntime = request.app.state.transcription
    return TranscriptionCapabilities(
        captureActivity=runtime.activity(*_principal.capture) if _principal.capture else None,
        available=runtime.available,
        providerId=runtime.provider.provider_id if runtime.provider is not None else None,
        transportAvailable=runtime.media.available,
        configured=runtime.provider is not None,
        runtimeEnabled=runtime.settings.transcription_enabled,
        managedRuntimeEnabled=runtime.settings.transcription_managed_enabled,
        regionalValidation=(
            runtime.provider is not None
            and runtime.provider.provider_id == "deepgram"
            and runtime.settings.transcription_deepgram_endpoint
            == "wss://api.in.deepgram.com/v1/listen"
        ),
        modelImprovementOptOut=runtime.provider is not None
        and runtime.provider.provider_id == "deepgram",
        activeStreams=runtime.metrics["active_sessions"],
        activeMeetings=sum(not task.done() for task in runtime.jobs.values()),
        firstCaptionLatencySamples=runtime.metrics["first_caption_latency_samples"],
        firstCaptionLatencyTotalMs=runtime.metrics["first_caption_latency_total_ms"],
        providerFailures=runtime.metrics["provider_failures"],
        providerBillingErrors=runtime.metrics["provider_billing"],
        providerRateLimits=runtime.metrics["provider_rate_limit"],
        usageBudgetExhaustions=runtime.metrics["usage_budget_exhausted"],
        submittedAudioMs=runtime.metrics["provider_audio_submitted_ms"],
        confirmedAudioMs=runtime.metrics["provider_audio_confirmed_ms"],
        estimatedCostMicroUsd=(
            runtime.metrics["estimated_cost_micro_usd"]
            if runtime.settings.transcription_cost_per_minute_micro_usd is not None
            else None
        ),
    )


@router.post(
    "/start",
    status_code=202,
    response_model=CaptureAccepted,
    openapi_extra={
        "requestBody": {
            "required": True,
            "content": {
                "application/json": {"schema": StartCaptureJob.model_json_schema(by_alias=True)}
            },
        }
    },
)
async def start(
    request: Request,
    principal: Annotated[ServicePrincipal, Depends(authenticate)],
) -> CaptureAccepted:
    raw = bytearray()
    async for part in request.stream():
        raw.extend(part)
        if len(raw) > 16384:
            raise HTTPException(413, "Transcription job exceeds the configured limit")
    if not hmac.compare_digest(hashlib.sha256(raw).hexdigest(), principal.body_sha256 or ""):
        raise HTTPException(403, "Transcription job digest mismatch")
    try:
        job = StartCaptureJob.model_validate_json(raw)
    except ValidationError:
        # Never echo capability tokens in framework validation responses.
        raise HTTPException(400, "Invalid transcription job") from None
    runtime: TranscriptionRuntime = request.app.state.transcription
    try:
        await runtime.start(job)
    except SessionFailure:
        raise HTTPException(
            503, "Transcription provider, transport or capacity unavailable"
        ) from None
    return CaptureAccepted(sessionId=job.session_id)
