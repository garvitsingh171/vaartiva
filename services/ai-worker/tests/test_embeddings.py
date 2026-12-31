import asyncio
import json

import httpx
import pytest
from pydantic import ValidationError

from app.config import Settings
from app.embeddings import (
    CONFIGURATION,
    DIMENSIONS,
    MODEL,
    EmbeddingError,
    OpenAIEmbeddingProvider,
    validate_input,
)


def result(count=1):
    return {
        "model": MODEL,
        "usage": {"prompt_tokens": 2},
        "data": [{"index": i, "embedding": [1.0] + [0.0] * (DIMENSIONS - 1)} for i in range(count)],
    }


def invoke(handler, texts=None, purpose="DOCUMENT"):
    return asyncio.run(
        OpenAIEmbeddingProvider(
            "test-only", region="global", transport=httpx.MockTransport(handler)
        ).embed(texts or ["budget"], purpose)
    )


def test_document_and_query_and_provider_payload():
    def handler(request):
        assert request.url == "https://api.openai.com/v1/embeddings"
        payload = json.loads(request.content)
        assert payload["model"] == MODEL and payload["dimensions"] == DIMENSIONS
        return httpx.Response(200, json=result(len(payload["input"])))

    assert invoke(handler).input_tokens == 2
    assert len(invoke(handler, purpose="QUERY").vectors[0]) == DIMENSIONS
    assert len(invoke(handler, ["budget", "खर्च"]).vectors) == 2


@pytest.mark.parametrize(
    "status,code,retryable",
    [
        (401, "INVALID_CREDENTIALS", False),
        (403, "INVALID_CREDENTIALS", False),
        (429, "RATE_LIMITED", True),
        (500, "PROVIDER_UNAVAILABLE", True),
        (400, "PROVIDER_REJECTED", False),
        (302, "PROVIDER_REJECTED", False),
    ],
)
def test_sanitized_errors(status, code, retryable):
    with pytest.raises(EmbeddingError) as caught:
        invoke(lambda _: httpx.Response(status, text="PRIVATE PROVIDER ERROR secret"))
    assert str(caught.value) == code and caught.value.retryable is retryable


def test_timeout_and_network_error():
    for error in [httpx.ReadTimeout("PRIVATE"), httpx.ConnectError("PRIVATE")]:

        def handler(_, error=error):
            raise error

        with pytest.raises(EmbeddingError) as caught:
            invoke(handler)
        assert caught.value.uncertain and "PRIVATE" not in str(caught.value)


@pytest.mark.parametrize("change", ["count", "dimension", "nan", "zero", "index", "usage", "model"])
def test_invalid_provider_results(change):
    data = result()
    if change == "count":
        data["data"] = []
    elif change == "dimension":
        data["data"][0]["embedding"] = [1.0]
    elif change == "nan":
        # Use explicit bytes: json= refuses NaN before exercising the adapter.
        data["data"][0]["embedding"][0] = float("nan")
    elif change == "zero":
        data["data"][0]["embedding"][0] = 0
    elif change == "index":
        data["data"][0]["index"] = 1
    elif change == "usage":
        data["usage"]["prompt_tokens"] = 100000
    else:
        data["model"] = "another-model"
    with pytest.raises(EmbeddingError, match="INVALID_RESULT"):
        invoke(lambda _: httpx.Response(200, content=json.dumps(data)))


def test_batch_limits_and_multilingual_byte_upper_bound():
    assert validate_input(["हिंदी"], "QUERY") == len("हिंदी".encode())
    for texts, purpose in [
        ([" "], "DOCUMENT"),
        (["a"] * 17, "DOCUMENT"),
        (["x" * 8001], "DOCUMENT"),
        (["x" * 8000] * 5, "DOCUMENT"),
        (["a", "b"], "QUERY"),
    ]:
        with pytest.raises(EmbeddingError):
            validate_input(texts, purpose)


def test_disabled_default_and_fail_closed_settings():
    assert not Settings(_env_file=None).embedding_enabled
    with pytest.raises(ValidationError):
        Settings(_env_file=None, embedding_enabled=True)


def test_embedding_region_must_be_reviewed_and_explicit():
    for region in ("", "in", "us", "global", "https://other.invalid"):
        with pytest.raises(ValueError):
            Settings(
                _env_file=None,
                embedding_enabled=True,
                embedding_openai_api_key="synthetic",
                embedding_approved_policy_version="APPROVED-EU-REVIEWED",
                embedding_openai_region=region,
            )
    assert Settings(
        _env_file=None,
        embedding_enabled=True,
        embedding_openai_api_key="synthetic",
        embedding_approved_policy_version="APPROVED-EU-REVIEWED",
        embedding_openai_region="eu",
    ).embedding_enabled

    def reply(request):
        assert request.url == "https://eu.api.openai.com/v1/embeddings"
        assert request.headers["Authorization"] == "Bearer test-only"
        return httpx.Response(200, json=result(1))

    provider = OpenAIEmbeddingProvider(
        "test-only", region="eu", transport=httpx.MockTransport(reply)
    )
    response = asyncio.run(provider.embed(["synthetic"], "QUERY"))
    assert response.dimensions == DIMENSIONS and response.configuration == CONFIGURATION
