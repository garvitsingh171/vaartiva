"""Explicit development-only adapters. Never a production fallback."""

from collections.abc import AsyncIterator

from app.assistant_providers import AudioChunk, InferenceInput, TextDelta, Usage


class MockLanguageModel:
    provider_id = "mock-local"

    async def stream(self, request: InferenceInput) -> AsyncIterator[TextDelta]:
        yield TextDelta(
            0,
            "Local test response. "
            + (
                request.context[0]
                if request.context
                else "The requested information is unavailable in the public meeting context."
            ),
            Usage(),
        )

    async def aclose(self) -> None:
        pass


class MockTextToSpeech:
    provider_id = "mock-local-tts"

    async def stream(self, text: str) -> AsyncIterator[AudioChunk]:
        # Silence exercises media delivery without pretending to synthesize speech.
        yield AudioChunk(bytes(960))

    async def aclose(self) -> None:
        pass
