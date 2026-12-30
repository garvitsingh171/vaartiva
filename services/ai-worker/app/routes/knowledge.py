import asyncio
import hashlib
import json
import sys
from typing import Annotated, Literal
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, ConfigDict, Field, model_validator

from app.knowledge import ALGORITHM
from app.security.service_auth import ServicePrincipal, authenticate

router = APIRouter()
# Bounded admission per worker process. Deployments must also bound HTTP connections.
capacity = asyncio.Semaphore(2)


class PipelineConfig(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    algorithm: Literal["vaartiva-text-v1"]
    maxChars: int = Field(ge=64, le=10000)
    overlapChars: int = Field(ge=0, le=2048)
    targetChars: int = Field(ge=64, le=8192)

    @model_validator(mode="after")
    def valid_sizes(self):
        if not self.overlapChars < self.targetChars <= self.maxChars:
            raise ValueError("Invalid chunk sizes")
        return self


class ProcessRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    versionId: UUID
    sha256: str = Field(pattern=r"^[a-f0-9]{64}$")
    contentType: Literal[
        "text/plain",
        "text/markdown",
        "application/pdf",
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    ]
    content: str = Field(min_length=4, max_length=27_962_032)
    config: PipelineConfig


class SourceBlock(BaseModel):
    index: int = Field(ge=0)
    text: str
    page: int | None
    section: str | None


class SourceSpan(BaseModel):
    block: int = Field(ge=0)
    start: int = Field(ge=0)
    end: int = Field(ge=1)


class Chunk(BaseModel):
    index: int = Field(ge=0)
    text: str
    contentHash: str
    spans: list[SourceSpan]


class ProcessResponse(BaseModel):
    versionId: UUID
    sha256: str
    algorithm: Literal["vaartiva-text-v1"]
    detectedType: str
    blocks: list[SourceBlock]
    chunks: list[Chunk]


def request_schema() -> dict:
    schema = ProcessRequest.model_json_schema()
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
    "/internal/knowledge/process",
    response_model=ProcessResponse,
    operation_id="processKnowledgeVersion",
    openapi_extra={
        "requestBody": {
            "required": True,
            "content": {"application/json": {"schema": request_schema()}},
        }
    },
)
async def process_knowledge(
    request: Request,
    principal: Annotated[ServicePrincipal, Depends(authenticate)],
) -> ProcessResponse:
    settings = request.app.state.settings
    if not settings.knowledge_processing_enabled:
        raise HTTPException(503, "Knowledge processing unavailable")
    # Read a bounded stream after authentication, including chunked HTTP requests.
    body = bytearray()
    async for part in request.stream():
        if len(body) + len(part) > 28_100_000:
            raise HTTPException(413, "Knowledge input exceeds limits")
        body.extend(part)
    if hashlib.sha256(body).hexdigest() != principal.body_sha256:
        raise HTTPException(401, "Job binding mismatch")
    try:
        payload = ProcessRequest.model_validate_json(body)
    except ValueError:
        # Pydantic's detailed errors can include private input, so never expose them.
        raise HTTPException(400, "Invalid knowledge job") from None
    if len(payload.content) > (settings.knowledge_max_bytes + 2) // 3 * 4:
        raise HTTPException(413, "Knowledge input exceeds limits")
    job = payload.model_dump(mode="json")
    job.update(
        scannerHost=settings.knowledge_scanner_host,
        scannerPort=settings.knowledge_scanner_port,
        scanTimeout=settings.knowledge_scan_timeout_seconds,
        maxBytes=settings.knowledge_max_bytes,
    )
    process = None
    acquired = False
    try:
        await asyncio.wait_for(capacity.acquire(), timeout=5)
        acquired = True
        process = await asyncio.create_subprocess_exec(
            sys.executable,
            "-m",
            "app.knowledge_process",
            stdin=asyncio.subprocess.PIPE,
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.DEVNULL,
        )
        stdout, _ = await asyncio.wait_for(
            process.communicate(json.dumps(job).encode()),
            timeout=settings.knowledge_process_timeout_seconds,
        )
        if process.returncode != 0 or len(stdout) > 16_000_000:
            raise HTTPException(422, "EXTRACTION_LIMIT")
        output = json.loads(stdout)
        if "error" in output:
            code = output["error"]
            allowed = {
                "MALWARE",
                "SCANNER_TIMEOUT",
                "SCANNER_UNAVAILABLE",
                "SCANNER_INDETERMINATE",
                "INVALID_FORMAT",
                "UNSUPPORTED_FORMAT",
                "ENCRYPTED_FILE",
                "EXTRACTION_LIMIT",
                "EMPTY_DOCUMENT",
            }
            raise HTTPException(422, code if code in allowed else "INVALID_RESULT")
        result = ProcessResponse.model_validate(output["result"])
        if result.algorithm != ALGORITHM:
            raise HTTPException(422, "INVALID_RESULT")
        return result
    except TimeoutError:
        raise HTTPException(
            503 if not acquired else 422, "WORKER_FAILURE" if not acquired else "EXTRACTION_TIMEOUT"
        ) from None
    except (ValueError, KeyError, OSError):
        raise HTTPException(503, "WORKER_FAILURE") from None
    finally:
        if process and process.returncode is None:
            process.kill()
            await process.wait()
        if acquired:
            capacity.release()


class KnowledgeReadiness(BaseModel):
    enabled: bool
    scannerReady: bool
    maxBytes: int


async def scanner_ready(host: str, port: int) -> bool:
    """Check the local ClamAV protocol without reading any user document."""
    try:
        async with asyncio.timeout(1):
            reader, writer = await asyncio.open_connection(host, port)
            try:
                writer.write(b"zPING\0")
                await writer.drain()
                return await reader.readexactly(5) == b"PONG\0"
            finally:
                writer.close()
    except (OSError, TimeoutError, asyncio.IncompleteReadError):
        return False


@router.get("/internal/knowledge/readiness", operation_id="knowledgeReadiness")
async def knowledge_readiness(
    request: Request,
    _principal: Annotated[ServicePrincipal, Depends(authenticate)],
) -> KnowledgeReadiness:
    settings = request.app.state.settings
    return KnowledgeReadiness(
        enabled=settings.knowledge_processing_enabled,
        scannerReady=settings.knowledge_processing_enabled
        and await scanner_ready(settings.knowledge_scanner_host, settings.knowledge_scanner_port),
        maxBytes=settings.knowledge_max_bytes,
    )
