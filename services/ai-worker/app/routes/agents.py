"""Body-bound API dispatch of scoped drafts. No browser authorization claims."""

import asyncio
import hashlib
import json
import logging
import time
from typing import Annotated, Literal
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import Field, model_validator

from app.agent_contracts import Contract, ExecutionRequest, Source
from app.agent_orchestrator import Orchestrator
from app.agent_registry import AgentError, default_registry
from app.security.service_auth import ServicePrincipal, authenticate

logger = logging.getLogger("vaartiva.agents")
router = APIRouter()


class RecoveryCheckpoint(Contract):
    schemaVersion: Literal[1]
    stage: Literal["INVOKING"]
    generation: int = Field(ge=1, le=2)


class Dispatch(Contract):
    request: ExecutionRequest
    sources: tuple[Source, ...] = Field(min_length=1, max_length=4)
    attempt: int = Field(default=1, ge=1, le=2)
    configuration_id: str = Field(
        default="specialized-baseline", pattern=r"^specialized-(baseline|openai)$"
    )
    configuration_version: str = Field(default="1", pattern=r"^1$")
    expires_at: float
    ownership_generation: int = Field(default=0, ge=0, le=2)
    checkpoint: RecoveryCheckpoint | None = None
    agent_instance_id: UUID | None = None
    destination: Literal["PRIVATE_ASSISTANT_TEXT", "PRIVATE_WHISPER_TEXT"] = (
        "PRIVATE_ASSISTANT_TEXT"
    )

    @model_validator(mode="after")
    def recovery_binding(self):
        if self.ownership_generation:
            if (
                self.checkpoint is None
                or self.checkpoint.generation != self.ownership_generation
                or self.ownership_generation > self.attempt
            ):
                raise ValueError("Invalid recovery generation")
        elif self.checkpoint is not None:
            raise ValueError("Unbound checkpoint")
        if self.destination == "PRIVATE_WHISPER_TEXT" and self.agent_instance_id is None:
            raise ValueError("Whisper requires a scoped identity")
        return self


class DispatchAuthority:
    """Authority is the authenticated API's body-bound, short-lived dispatch.

    The API resolves and revalidates source ACLs before dispatch and transactionally
    before persistence. This adapter cannot expand sources or acquire service access.
    """

    def __init__(self, dispatch: Dispatch):
        self.dispatch = dispatch

    async def check(self, request, definition, sources):
        if (
            request != self.dispatch.request
            or time.time() >= self.dispatch.expires_at
            or request.audience != "private"
            or request.purpose != "knowledge"
            and request.meeting_id is None
        ):
            raise AgentError("EXECUTION_DENIED")
        if sources and sources != self.dispatch.sources:
            raise AgentError("INVALID_CONTEXT")

    async def sources(self, request):
        return self.dispatch.sources


def dispatch_schema():
    schema = Dispatch.model_json_schema()
    definitions = schema.pop("$defs", {})

    def expand(value):
        if isinstance(value, dict):
            if "$ref" in value:
                return expand(definitions[value["$ref"].split("/")[-1]])
            return {key: expand(child) for key, child in value.items()}
        if isinstance(value, list):
            return [expand(child) for child in value]
        return value

    return expand(schema)


@router.post(
    "/internal/agents/execute",
    operation_id="executeSpecializedAgent",
    openapi_extra={
        "requestBody": {
            "required": True,
            "content": {"application/json": {"schema": dispatch_schema()}},
        }
    },
)
async def execute_agent(
    request: Request, principal: Annotated[ServicePrincipal, Depends(authenticate)]
):
    settings = request.app.state.settings
    factory = request.app.state.agent_factory
    if not settings.agents_enabled or factory is None:
        raise HTTPException(503, "PROCESSING_DISABLED")
    body = bytearray()
    async for part in request.stream():
        if len(body) + len(part) > 64000:
            raise HTTPException(413, "INPUT_LIMIT")
        body.extend(part)
    if hashlib.sha256(body).hexdigest() != principal.body_sha256:
        raise HTTPException(401, "Job binding mismatch")
    try:
        dispatch = Dispatch.model_validate_json(body)
    except ValueError:
        raise HTTPException(400, "INVALID_INPUT") from None
    if (dispatch.configuration_id == "specialized-openai") != (
        settings.assistant_provider == "openai"
    ):
        raise HTTPException(403, "EXECUTION_DENIED")
    # A dispatch is bounded by the original durable execution deadline. Tokens are
    # valid at most 60 seconds and cannot change the signed source snapshot.
    if not 0 < dispatch.expires_at - time.time() <= 35:
        raise HTTPException(403, "EXECUTION_DENIED")
    cancellations = request.app.state.agent_cancellations
    for key, (_, expiry) in tuple(cancellations.items()):
        if expiry < time.monotonic():
            del cancellations[key]
    runs = request.app.state.agent_runs
    for run_key, expiry in tuple(runs.items()):
        if expiry < time.monotonic():
            del runs[run_key]
    run_key = (str(dispatch.request.execution_id), dispatch.attempt)
    if run_key in runs:
        raise HTTPException(409, "DUPLICATE_DISPATCH")
    if len(runs) >= 128:
        raise HTTPException(503, "WORKER_CAPACITY")
    runs[run_key] = time.monotonic() + 60
    key = str(dispatch.request.execution_id)
    if len(cancellations) >= 128 and key not in cancellations:
        raise HTTPException(503, "WORKER_CAPACITY")
    event = cancellations.setdefault(key, (asyncio.Event(), time.monotonic() + 60))[0]
    started = time.monotonic()
    outcome = "failed"
    engine = Orchestrator(
        default_registry(),
        DispatchAuthority(dispatch),
        factory,
        configuration=(dispatch.configuration_id, dispatch.configuration_version),
    )
    try:
        async with asyncio.timeout(31):
            async with request.app.state.agent_slots:
                result = await engine.execute(
                    dispatch.request,
                    deadline=asyncio.get_running_loop().time()
                    + min(30, dispatch.expires_at - time.time()),
                    cancelled=event,
                )
        outcome = "succeeded"
        return {
            "execution_id": str(dispatch.request.execution_id),
            "version": dispatch.request.version,
            "output": result.output.model_dump(mode="json"),
            "usage": {
                "input_tokens": result.usage.input_tokens,
                "output_tokens": result.usage.output_tokens,
            },
            "configuration": result.provenance,
            "simulation": settings.assistant_provider == "mock",
        }
    except (AgentError, TimeoutError) as error:
        code = str(error) if isinstance(error, AgentError) else "TIMED_OUT"
        raise HTTPException(422, code) from None

    finally:
        logger.info(
            json.dumps(
                {
                    "event": "agent.execution",
                    "executionId": str(dispatch.request.execution_id),
                    "correlationId": str(dispatch.request.correlation_id),
                    "agentId": dispatch.request.agent_id,
                    "version": dispatch.request.version,
                    "outcome": outcome,
                    "durationMs": int((time.monotonic() - started) * 1000),
                    "providerCalls": engine.metrics["provider_calls"],
                    "outputValidationFailures": engine.metrics["output_validation_failed"],
                }
            )
        )


class CancelDispatch(Contract):
    execution_id: UUID


@router.post("/internal/agents/cancel", operation_id="cancelSpecializedAgent")
async def cancel_agent(
    request: Request, principal: Annotated[ServicePrincipal, Depends(authenticate)]
):
    body = bytearray()
    async for part in request.stream():
        if len(body) + len(part) > 1024:
            raise HTTPException(413, "INPUT_LIMIT")
        body.extend(part)
    if hashlib.sha256(body).hexdigest() != principal.body_sha256:
        raise HTTPException(401, "Job binding mismatch")
    try:
        job = CancelDispatch.model_validate_json(body)
    except ValueError:
        raise HTTPException(400, "INVALID_INPUT") from None
    states = request.app.state.agent_cancellations
    for key, (_, expiry) in tuple(states.items()):
        if expiry < time.monotonic():
            del states[key]
    key = str(job.execution_id)
    if len(states) >= 128 and key not in states:
        raise HTTPException(503, "WORKER_CAPACITY")
    event = states.setdefault(key, (asyncio.Event(), time.monotonic() + 60))[0]
    event.set()
    return {"cancelled": True}
