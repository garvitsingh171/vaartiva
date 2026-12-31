import asyncio
import hashlib
from datetime import UTC, datetime
from typing import Annotated, Literal
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import AwareDatetime, BaseModel, ConfigDict, Field

from app.embeddings import CONFIGURATION, DIMENSIONS, MODEL, EmbeddingError, OpenAIEmbeddingProvider
from app.security.service_auth import ServicePrincipal, authenticate

router = APIRouter()
capacity = asyncio.Semaphore(2)


class EmbeddingRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    requestId: UUID
    configuration: Literal["openai-small-1536-v1"]
    policyVersion: str = Field(min_length=10, max_length=100)
    projectId: str | None = Field(default=None, pattern=r"^proj_[A-Za-z0-9_-]{1,95}$")
    approvalExpiresAt: AwareDatetime | None = None
    purpose: Literal["DOCUMENT", "QUERY"]
    texts: list[str] = Field(min_length=1, max_length=16)


class EmbeddingResponse(BaseModel):
    requestId: UUID
    provider: Literal["openai"]
    model: Literal["text-embedding-3-small"]
    configuration: Literal["openai-small-1536-v1"]
    dimensions: Literal[1536]
    vectors: list[list[float]]
    inputTokens: int


@router.post(
    "/internal/knowledge/embed",
    response_model=EmbeddingResponse,
    openapi_extra={
        "requestBody": {
            "required": True,
            "content": {"application/json": {"schema": EmbeddingRequest.model_json_schema()}},
        }
    },
)
async def embed_knowledge(
    request: Request, principal: Annotated[ServicePrincipal, Depends(authenticate)]
) -> EmbeddingResponse:
    settings = request.app.state.settings
    region = settings.embedding_openai_region
    if not settings.embedding_enabled or not region:
        raise HTTPException(503, "PROCESSING_DISABLED")
    body = bytearray()
    async for part in request.stream():
        if len(body) + len(part) > 200_000:
            raise HTTPException(413, "INPUT_LIMIT")
        body.extend(part)
    if hashlib.sha256(body).hexdigest() != principal.body_sha256:
        raise HTTPException(401, "Job binding mismatch")
    try:
        job = EmbeddingRequest.model_validate_json(body)
    except ValueError:
        raise HTTPException(400, "INVALID_INPUT") from None
    if (
        job.policyVersion != settings.embedding_approved_policy_version
        or (job.projectId or "") != settings.embedding_openai_project_id
        or (job.approvalExpiresAt is None) != (job.projectId is None)
    ):
        raise HTTPException(403, "PROCESSING_NOT_APPROVED")
    acquired = False
    try:
        await asyncio.wait_for(capacity.acquire(), timeout=2)
        acquired = True
        if job.approvalExpiresAt and job.approvalExpiresAt <= datetime.now(UTC):
            raise HTTPException(403, "PROCESSING_NOT_APPROVED")
        provider = OpenAIEmbeddingProvider(
            settings.embedding_openai_api_key.get_secret_value(),
            settings.embedding_timeout_seconds,
            region=region,
            project_id=settings.embedding_openai_project_id,
        )
        result = await asyncio.wait_for(
            provider.embed(job.texts, job.purpose), timeout=settings.embedding_timeout_seconds
        )
        return EmbeddingResponse(
            requestId=job.requestId,
            provider="openai",
            model=MODEL,
            configuration=CONFIGURATION,
            dimensions=DIMENSIONS,
            vectors=result.vectors,
            inputTokens=result.input_tokens,
        )
    except TimeoutError:
        raise HTTPException(503, "PROVIDER_TIMEOUT" if acquired else "WORKER_CAPACITY") from None
    except EmbeddingError as error:
        raise HTTPException(503 if error.retryable else 422, error.code) from None
    finally:
        if acquired:
            capacity.release()
