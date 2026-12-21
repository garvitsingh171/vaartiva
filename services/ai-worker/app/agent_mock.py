"""Clearly labeled local simulation. Never selected for production or real inference."""

import json
from collections.abc import AsyncIterator

from app.assistant_providers import InferenceInput, TextDelta, Usage


class MockAgentModel:
    provider_id = "mock-local"

    async def stream(self, request: InferenceInput) -> AsyncIterator[TextDelta]:
        source = json.loads(request.context[0])
        claim = {"text": source["text"][:1500], "evidence": [source["reference"]]}
        limitation = ["Development simulation: source excerpt only; no model analysis performed."]
        if "Agent knowledge-specialist/" in request.instructions:
            output = {"status": "answered", "claims": [claim], "limitations": limitation}
        elif "Agent decision-analyst/" in request.instructions:
            output = {"candidates": [], "limitations": limitation}
        else:
            output = {
                "title": "Development summary simulation",
                "overview": claim,
                "discussion": [claim],
                "proposed_decisions": [],
                "suggested_actions": [],
                "unresolved_questions": [],
                "limitations": limitation,
                "confirmed_decisions": [],
                "existing_actions": [],
            }
        yield TextDelta(0, json.dumps(output), Usage())

    async def aclose(self) -> None:
        return None
