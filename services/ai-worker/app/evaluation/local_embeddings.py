"""Bounded multilingual retrieval comparison against a loopback TEI service."""

import argparse
import asyncio
import json
import math
import re
import statistics
import time
from dataclasses import dataclass

import httpx

from app.embeddings import EmbeddingError, Purpose, validate_input


@dataclass(frozen=True)
class LocalModel:
    identifier: str
    dimensions: int
    prefix: bool


MODELS = {
    "e5-base": LocalModel("intfloat/multilingual-e5-base", 768, True),
    "bge-m3": LocalModel("BAAI/bge-m3", 1024, False),
}
DOCUMENTS = (
    "Synthetic Orchid: the vendor can deliver the stand on Tuesday, subject to approval.",
    "Synthetic Orchid: the finance committee rejected the venue deposit on Friday.",
    "काल्पनिक सूरज परियोजना में दस्तावेज़ अपलोड की अंतिम तारीख 18 जनवरी है।",
    "काल्पनिक सूरज परियोजना की प्रस्तुति 21 जनवरी को है, और कैमरा परीक्षण 17 जनवरी को है।",
    "Imaginary Kite project: Leena owns the Hindi accessibility review.",
    "Imaginary Kite project: Dev owns the browser coverage checklist.",
    "Synthetic warehouse logistics: the transport bottleneck is a broken east gate.",
    "Synthetic warehouse finance: the monthly inventory budget is pending.",
)
QUERIES = (
    ("en", "Who leads the language accessibility check for Kite?", 4),
    ("en", "When could Orchid receive the display stand?", 0),
    ("en", "What is blocking transport in the warehouse?", 6),
    ("hi", "सूरज परियोजना में फ़ाइल जमा करने की आख़िरी तारीख क्या है?", 2),
    ("hi", "सूरज परियोजना की प्रस्तुति कब होगी?", 3),
    ("hi", "पतंग परियोजना में ब्राउज़र परीक्षण की ज़िम्मेदारी किसकी है?", 5),
    ("hinglish", "Suraj project mein document upload ki last date kya hai?", 2),
    ("hinglish", "Orchid ka venue deposit finance committee ne accept kiya kya?", 1),
    ("hinglish", "Kite mein Hindi accessibility review ka owner kaun hai?", 4),
)


class LocalEmbeddingEvaluation:
    def __init__(
        self,
        model: LocalModel,
        revision: str,
        port: int,
        transport: httpx.AsyncBaseTransport | None = None,
    ):
        if not re.fullmatch(r"[a-f0-9]{40}", revision) or not 1 <= port <= 65535:
            raise EmbeddingError("INVALID_CONFIGURATION")
        self.model, self.revision = model, revision
        self.client = httpx.AsyncClient(
            base_url=f"http://127.0.0.1:{port}",
            trust_env=False,
            follow_redirects=False,
            timeout=10,
            transport=transport,
        )

    async def request(self, method: str, path: str, **kwargs):
        body = bytearray()
        async with asyncio.timeout(12), self.client.stream(method, path, **kwargs) as response:
            if (
                response.status_code != 200
                or response.headers.get("content-type", "").split(";")[0] != "application/json"
            ):
                raise EmbeddingError("PROVIDER_UNAVAILABLE")
            async for block in response.aiter_bytes():
                if len(body) + len(block) > 512000:
                    raise EmbeddingError("INVALID_RESULT")
                body.extend(block)
        try:
            return json.loads(body)
        except (UnicodeError, ValueError, RecursionError):
            raise EmbeddingError("INVALID_RESULT") from None

    async def verify(self):
        info = await self.request("GET", "/info")
        if (
            not isinstance(info, dict)
            or info.get("model_id") != self.model.identifier
            or info.get("model_sha") != self.revision
            or info.get("auto_truncate") is not False
        ):
            raise EmbeddingError("INVALID_CONFIGURATION")

    async def embed(self, texts: list[str], purpose: Purpose) -> list[list[float]]:
        validate_input(texts, purpose)
        prefix = ("query: " if purpose == "QUERY" else "passage: ") if self.model.prefix else ""
        vectors = await self.request(
            "POST",
            "/embed",
            json={
                "inputs": [prefix + text for text in texts],
                "truncate": False,
                "normalize": True,
            },
        )
        if not isinstance(vectors, list) or len(vectors) != len(texts):
            raise EmbeddingError("INVALID_RESULT")
        for vector in vectors:
            if (
                not isinstance(vector, list)
                or len(vector) != self.model.dimensions
                or any(type(value) not in (float, int) or not -1 <= value <= 1 for value in vector)
                or not math.isclose(math.hypot(*vector), 1, rel_tol=0.005)
            ):
                raise EmbeddingError("INVALID_RESULT")
        return vectors

    async def aclose(self):
        await self.client.aclose()


async def evaluate(provider: LocalEmbeddingEvaluation, repeats: int) -> dict:
    if not 1 <= repeats <= 10:
        raise EmbeddingError("INVALID_CONFIGURATION")
    await provider.verify()
    started = time.perf_counter()
    documents = await provider.embed(list(DOCUMENTS), "DOCUMENT")
    document_ms = (time.perf_counter() - started) * 1000
    ranks: dict[str, list[int]] = {name: [] for name in ("en", "hi", "hinglish")}
    durations: list[float] = []
    for _ in range(repeats):
        for language, query, target in QUERIES:
            started = time.perf_counter()
            [vector] = await provider.embed([query], "QUERY")
            durations.append((time.perf_counter() - started) * 1000)
            ordered = sorted(
                range(len(documents)),
                key=lambda index: (
                    -math.fsum(x * y for x, y in zip(vector, documents[index], strict=True)),
                    index,
                ),
            )
            ranks[language].append(ordered.index(target) + 1)
    return {
        "model": provider.model.identifier,
        "revision": provider.revision,
        "dimensions": provider.model.dimensions,
        "fixture": "multilingual-knowledge-v1",
        "documents": len(DOCUMENTS),
        "queries": len(durations),
        "documentBatchMs": round(document_ms, 2),
        "queryMedianMs": round(statistics.median(durations), 2),
        "queryP95Ms": round(sorted(durations)[math.ceil(len(durations) * 0.95) - 1], 2),
        "retrieval": {
            language: {
                "top1": sum(rank == 1 for rank in values) / len(values),
                "mrr": round(statistics.mean(1 / rank for rank in values), 4),
            }
            for language, values in ranks.items()
        },
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--model", choices=MODELS, required=True)
    parser.add_argument("--revision", required=True)
    parser.add_argument("--port", type=int, default=8080)
    parser.add_argument("--repeats", type=int, default=3)
    args = parser.parse_args()

    async def run():
        provider = LocalEmbeddingEvaluation(MODELS[args.model], args.revision, args.port)
        try:
            result = await evaluate(provider, args.repeats)
            print(json.dumps(result, indent=2))
        finally:
            await provider.aclose()

    try:
        asyncio.run(run())
    except (EmbeddingError, httpx.HTTPError, TimeoutError) as error:
        parser.exit(1, f"Isolated local embedding evaluation failed ({type(error).__name__}).\n")


if __name__ == "__main__":
    main()
