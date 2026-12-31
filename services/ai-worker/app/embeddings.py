"""Bounded provider boundary. Text and provider error payloads must never be logged."""

import math
from dataclasses import dataclass
from typing import Literal, Protocol

import httpx

MODEL = "text-embedding-3-small"
DIMENSIONS = 1536
CONFIGURATION = "openai-small-1536-v1"
MAX_INPUT_BYTES = 8000
MAX_BATCH_BYTES = 32000
MAX_BATCH_ITEMS = 16
Purpose = Literal["DOCUMENT", "QUERY"]
EmbeddingRegion = Literal["us", "eu", "global"]
ORIGINS = {
    "us": "https://us.api.openai.com",
    "eu": "https://eu.api.openai.com",
    "global": "https://api.openai.com",
}


class EmbeddingError(Exception):
    def __init__(self, code: str, *, retryable: bool = False, uncertain: bool = False):
        super().__init__(code)
        self.code = code
        self.retryable = retryable
        self.uncertain = uncertain


@dataclass(frozen=True)
class EmbeddingResult:
    vectors: list[list[float]]
    input_tokens: int
    provider: str = "openai"
    model: str = MODEL
    dimensions: int = DIMENSIONS
    configuration: str = CONFIGURATION


class EmbeddingProvider(Protocol):
    async def embed(self, texts: list[str], purpose: Purpose) -> EmbeddingResult: ...


def validate_input(texts: list[str], purpose: Purpose) -> int:
    if purpose not in ("DOCUMENT", "QUERY") or not 1 <= len(texts) <= MAX_BATCH_ITEMS:
        raise EmbeddingError("INVALID_INPUT")
    if purpose == "QUERY" and len(texts) != 1:
        raise EmbeddingError("INVALID_INPUT")
    sizes = [len(text.encode("utf-8")) for text in texts]
    # UTF-8 bytes are a conservative upper bound for byte-BPE tokens. No truncation.
    if any(
        not text.strip() or size > MAX_INPUT_BYTES for text, size in zip(texts, sizes, strict=True)
    ):
        raise EmbeddingError("INPUT_LIMIT")
    if sum(sizes) > MAX_BATCH_BYTES:
        raise EmbeddingError("INPUT_LIMIT")
    return sum(sizes)


class OpenAIEmbeddingProvider:
    def __init__(
        self,
        api_key: str,
        timeout: float = 20,
        *,
        region: EmbeddingRegion,
        project_id: str = "",
        transport: httpx.AsyncBaseTransport | None = None,
    ):
        if not api_key or not 1 <= timeout <= 30 or region not in ORIGINS:
            raise EmbeddingError("INVALID_CONFIGURATION")
        self.api_key = api_key
        self.url = ORIGINS[region] + "/v1/embeddings"
        self.timeout = timeout
        self.transport = transport
        self.project_id = project_id

    async def embed(self, texts: list[str], purpose: Purpose) -> EmbeddingResult:
        upper_tokens = validate_input(texts, purpose)
        try:
            async with httpx.AsyncClient(
                timeout=self.timeout,
                follow_redirects=False,
                transport=self.transport,
                trust_env=False,
            ) as client:
                async with client.stream(
                    "POST",
                    self.url,
                    headers={
                        "Authorization": f"Bearer {self.api_key}",
                        **({"OpenAI-Project": self.project_id} if self.project_id else {}),
                    },
                    json={
                        "model": MODEL,
                        "dimensions": DIMENSIONS,
                        "encoding_format": "float",
                        "input": texts,
                    },
                ) as response:
                    status = response.status_code
                    if status in (401, 403):
                        raise EmbeddingError("INVALID_CREDENTIALS")
                    if status == 429:
                        raise EmbeddingError("RATE_LIMITED", retryable=True)
                    if status >= 500:
                        raise EmbeddingError("PROVIDER_UNAVAILABLE", retryable=True, uncertain=True)
                    if status != 200:
                        raise EmbeddingError("PROVIDER_REJECTED")
                    body = bytearray()
                    async for part in response.aiter_bytes():
                        if len(body) + len(part) > 2_000_000:
                            raise EmbeddingError("INVALID_RESULT", uncertain=True)
                        body.extend(part)
        except httpx.TimeoutException:
            raise EmbeddingError("PROVIDER_TIMEOUT", retryable=True, uncertain=True) from None
        except httpx.HTTPError:
            raise EmbeddingError("PROVIDER_UNAVAILABLE", retryable=True, uncertain=True) from None
        try:
            import json

            result = json.loads(body)
            data = result["data"]
            tokens = result["usage"]["prompt_tokens"]
            if (
                result["model"] != MODEL
                or not isinstance(data, list)
                or len(data) != len(texts)
                or type(tokens) is not int
                or not 0 < tokens <= upper_tokens
            ):
                raise ValueError
            indexed = {}
            for item in data:
                index, vector = item["index"], item["embedding"]
                if (
                    type(index) is not int
                    or not 0 <= index < len(texts)
                    or index in indexed
                    or not isinstance(vector, list)
                    or len(vector) != DIMENSIONS
                    or any(type(v) not in (float, int) or not math.isfinite(v) for v in vector)
                    or not any(v != 0 for v in vector)
                ):
                    raise ValueError
                indexed[index] = vector
            return EmbeddingResult([indexed[i] for i in range(len(texts))], tokens)
        except (ValueError, KeyError, TypeError, OverflowError):
            raise EmbeddingError("INVALID_RESULT", uncertain=True) from None
