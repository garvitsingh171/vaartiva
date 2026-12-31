import asyncio
import json

import httpx
import pytest

from app.embeddings import EmbeddingError
from app.evaluation.local_embeddings import (
    DOCUMENTS,
    MODELS,
    QUERIES,
    LocalEmbeddingEvaluation,
    evaluate,
)


@pytest.mark.parametrize("profile", ["e5-base", "bge-m3"])
def test_local_retrieval_fixture_pins_model_prefix_and_vector_shape(profile):
    model = MODELS[profile]
    sha = "a" * 40

    def reply(request):
        assert request.url.host == "127.0.0.1"
        if request.url.path == "/info":
            return httpx.Response(
                200, json={"model_id": model.identifier, "model_sha": sha, "auto_truncate": False}
            )
        payload = json.loads(request.content)
        assert payload["truncate"] is False and payload["normalize"] is True
        assert request.url.path == "/embed"
        inputs = payload["inputs"]
        if len(inputs) == len(DOCUMENTS):
            assert inputs == [("passage: " if model.prefix else "") + s for s in DOCUMENTS]
            positions = range(len(DOCUMENTS))
        else:
            [query] = inputs
            positions = [
                next(
                    index
                    for _, text, index in QUERIES
                    if query == ("query: " if model.prefix else "") + text
                )
            ]
        vectors = []
        for position in positions:
            vector = [0.0] * model.dimensions
            vector[position] = 1.0
            vectors.append(vector)
        return httpx.Response(200, json=vectors)

    async def run():
        client = LocalEmbeddingEvaluation(model, sha, 8090, httpx.MockTransport(reply))
        try:
            result = await evaluate(client, 2)
            assert result["queries"] == 18 and result["dimensions"] == model.dimensions
            assert all(
                scores == {"top1": 1.0, "mrr": 1.0} for scores in result["retrieval"].values()
            )
        finally:
            await client.aclose()

    asyncio.run(run())


def test_local_model_mismatch_cannot_receive_documents():
    def reply(request):
        assert request.url.path == "/info"
        return httpx.Response(200, json={"model_id": "different-model"})

    async def run():
        client = LocalEmbeddingEvaluation(
            MODELS["e5-base"], "a" * 40, 8090, httpx.MockTransport(reply)
        )
        try:
            with pytest.raises(EmbeddingError, match="INVALID_CONFIGURATION"):
                await evaluate(client, 1)
        finally:
            await client.aclose()

    asyncio.run(run())
