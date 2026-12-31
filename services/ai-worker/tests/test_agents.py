"""Synthetic providers and authority doubles; no external services or real data."""

import asyncio
import json
from dataclasses import replace
from uuid import uuid4

import httpx
import pytest
from pydantic import ValidationError

from app.agent_contracts import (
    AgentInput,
    DecisionAnalysis,
    ExecutionRequest,
    Source,
    SummaryDraft,
)
from app.agent_orchestrator import Orchestrator
from app.agent_registry import AgentError, Registry, default_registry
from app.assistant_openai import OpenAILanguageModel
from app.assistant_providers import TextDelta, Usage
from app.assistant_runtime import Citation, Evidence


def request(agent="knowledge-specialist", purpose="knowledge"):
    return ExecutionRequest(
        execution_id=uuid4(),
        correlation_id=uuid4(),
        agent_id=agent,
        version="1.0.0",
        workspace_id=uuid4(),
        audience="private",
        purpose=purpose,
        payload=AgentInput(question="What is supported?"),
    )


def source():
    return Source(
        reference="source-0",
        text="A proposal remains disputed.",
        evidence=Evidence(
            type="DOCUMENT_VERSION",
            documentId=uuid4(),
            citation=Citation(
                versionId=uuid4(),
                runId=uuid4(),
                block=0,
                start=0,
                end=28,
            ),
        ),
    )


ANSWER = {
    "status": "answered",
    "claims": [{"text": "The proposal is disputed.", "evidence": ["source-0"]}],
    "limitations": [],
}


class SyntheticAuthority:
    def __init__(self, *, denied=False, empty=False, revoke=False):
        self.denied, self.empty, self.revoke = denied, empty, revoke
        self.checks = 0
        self.items = (source(),)

    async def check(self, req, definition, sources):
        self.checks += 1
        if self.denied or self.revoke and self.checks == 3:
            raise AgentError("EXECUTION_DENIED")

    async def sources(self, req):
        return () if self.empty else self.items


class SyntheticProvider:
    provider_id = "synthetic-test"

    def __init__(self, output=ANSWER, *, pause=False, cancellation=None):
        self.output, self.pause, self.cancellation = output, pause, cancellation
        self.calls = 0
        self.closed = False

    async def stream(self, req):
        self.calls += 1
        if self.cancellation:
            self.cancellation.set()
        if self.pause:
            await asyncio.Event().wait()
        yield TextDelta(0, json.dumps(self.output))

    async def aclose(self):
        self.closed = True


def execute(authority=None, provider=None, req=None, timeout=1, cancel=None):
    async def run():
        p = provider or SyntheticProvider()
        engine = Orchestrator(default_registry(), authority or SyntheticAuthority(), lambda: p)
        result = await engine.execute(
            req or request(),
            deadline=asyncio.get_running_loop().time() + timeout,
            cancelled=cancel or asyncio.Event(),
        )
        assert engine.metrics["succeeded"] == 1
        return result

    return asyncio.run(run())


def test_registry_pin_duplicate_disabled_unknown_and_listing():
    registry = default_registry()
    d = registry.resolve("knowledge-specialist", "1.0.0")
    assert d.prompt_version == "1"
    assert not registry.available(frozenset())
    assert registry.available(frozenset({(d.identifier, d.version)})) == (d,)
    with pytest.raises(AgentError, match="DUPLICATE"):
        Registry((d, d))
    with pytest.raises(AgentError, match="DISABLED"):
        Registry((replace(d, status="disabled"),)).resolve(d.identifier, d.version)
    with pytest.raises(AgentError, match="UNSUPPORTED"):
        registry.resolve(d.identifier, "2.0.0")


@pytest.mark.parametrize(
    "change",
    [
        {"capabilities": frozenset({"shell"})},
        {"scopes": frozenset({"admin"})},
        {"max_calls": 2},
        {"timeout_seconds": 0},
        {"max_input_bytes": 0},
    ],
)
def test_invalid_definitions(change):
    d = default_registry().resolve("knowledge-specialist", "1.0.0")
    with pytest.raises(AgentError, match="INVALID_DEFINITION"):
        Registry((replace(d, **change),))


def test_success_evidence_mapping_unknown_usage_and_close():
    p = SyntheticProvider()
    result = execute(provider=p)
    assert result.output.claims[0].evidence == ("source-0",)
    assert result.sources[0].evidence.type == "DOCUMENT_VERSION"
    assert result.usage.input_tokens is None
    assert p.closed and p.calls == 1


@pytest.mark.parametrize("reference", ["source-0", "source-3"])
def test_openai_structured_reply_uses_existing_evidence_validation(reference):
    output = {**ANSWER, "claims": [{"text": "The proposal is disputed.", "evidence": [reference]}]}

    def reply(request):
        assert request.url == "https://in.api.openai.com/v1/responses"
        payload = json.loads(request.content)
        assert payload["text"]["format"]["strict"] is True
        documents = json.loads(payload["input"][0]["content"])["context"]
        assert len(documents) == 1 and "A proposal remains disputed." in documents[0]
        events = [
            {"type": "response.output_text.delta", "delta": json.dumps(output)},
            {
                "type": "response.completed",
                "response": {
                    "status": "completed",
                    "usage": {"input_tokens": 20, "output_tokens": 8},
                },
            },
        ]
        return httpx.Response(
            200,
            headers={"content-type": "text/event-stream"},
            content="".join(f"data: {json.dumps(event)}\n\n" for event in events),
        )

    def run():
        return execute(
            provider=OpenAILanguageModel(
                "synthetic-key",
                "synthetic-model",
                max_tokens=128,
                transport=httpx.MockTransport(reply),
            )
        )

    if reference == "source-0":
        result = run()
        assert result.output.claims[0].evidence == ("source-0",)
        assert result.usage == Usage(20, 8)
    else:
        with pytest.raises(AgentError, match="INVALID_EVIDENCE"):
            run()


@pytest.mark.parametrize(
    "authority,code",
    [
        (SyntheticAuthority(denied=True), "EXECUTION_DENIED"),
        (SyntheticAuthority(empty=True), "INSUFFICIENT_CONTEXT"),
    ],
)
def test_denial_before_provider(authority, code):
    p = SyntheticProvider()
    with pytest.raises(AgentError, match=code):
        execute(authority=authority, provider=p)
    assert p.calls == 0


def test_revocation_after_provider_discards_result():
    with pytest.raises(AgentError, match="EXECUTION_DENIED"):
        execute(authority=SyntheticAuthority(revoke=True))


@pytest.mark.parametrize(
    "output,code",
    [
        (
            {**ANSWER, "claims": [{"text": "invented", "evidence": ["source-3"]}]},
            "INVALID_EVIDENCE",
        ),
        ({**ANSWER, "status": "approved"}, "INVALID_OUTPUT"),
        ({**ANSWER, "claims": []}, "INVALID_OUTPUT"),
        ({**ANSWER, "execute": "shell"}, "INVALID_OUTPUT"),
    ],
)
def test_unsafe_output(output, code):
    with pytest.raises(AgentError, match=code):
        execute(provider=SyntheticProvider(output))


def test_timeout_closes_provider():
    p = SyntheticProvider(pause=True)
    with pytest.raises(AgentError, match="TIMED_OUT"):
        execute(provider=p, timeout=0.01)
    assert p.closed


def test_cancellation_race_rejects_result():
    cancel = asyncio.Event()
    p = SyntheticProvider(cancellation=cancel)
    with pytest.raises(AgentError, match="CANCELLED"):
        execute(provider=p, cancel=cancel)
    assert p.closed


def test_purpose_cannot_route_to_other_agent():
    p = SyntheticProvider()
    with pytest.raises(AgentError, match="EXECUTION_DENIED"):
        execute(req=request(purpose="summary"), provider=p)
    assert p.calls == 0


def test_transcript_context_is_rejected():
    data = source().model_dump(mode="json")
    data["evidence"]["type"] = "TRANSCRIPT_SEGMENT"
    with pytest.raises(ValidationError):
        Source.model_validate_json(json.dumps(data))


def test_decision_analysis_rejects_approval_owner_and_classification():
    candidate = {
        "title": "Discuss migration",
        "classification": "disputed",
        "problem": "Options conflict",
        "proposed_decision": None,
        "alternatives": [],
        "rationale": "Disagreement",
        "risks": [],
        "assumptions": [],
        "open_questions": [],
        "evidence": ["source-0"],
    }
    payload = {"candidates": [candidate], "limitations": ["No consensus established"]}
    result = execute(
        req=request("decision-analyst", "decision_analysis"), provider=SyntheticProvider(payload)
    )
    assert result.output.candidates[0].approval == "unconfirmed"
    for changes in (
        {"classification": "confirmed"},
        {"owner": "invented"},
        {"approval": "approved"},
        {"deadline": "tomorrow"},
    ):
        with pytest.raises(ValidationError):
            DecisionAnalysis.model_validate_json(
                json.dumps({**payload, "candidates": [{**candidate, **changes}]})
            )


def test_summary_is_only_a_draft_and_needs_limitations():
    claim = {"text": "A disputed proposal", "evidence": ["source-0"]}
    payload = {
        "title": "Discussion",
        "overview": claim,
        "discussion": [claim],
        "proposed_decisions": [],
        "suggested_actions": [],
        "unresolved_questions": [],
        "limitations": ["Draft from authorized documents only; transcript excluded."],
    }
    result = execute(req=request("meeting-summary", "summary"), provider=SyntheticProvider(payload))
    assert not result.output.confirmed_decisions
    with pytest.raises(ValidationError):
        SummaryDraft.model_validate_json(json.dumps({**payload, "confirmed_decisions": [claim]}))


def test_multiple_versions_are_resolved_without_retry_upgrade():
    d = default_registry().resolve("knowledge-specialist", "1.0.0")
    next_version = replace(d, version="2.0.0", prompt_version="2")
    registry = Registry((d, next_version))
    assert registry.resolve(d.identifier, "1.0.0") is d
    assert registry.resolve(d.identifier, "2.0.0") is next_version


def test_concurrency_wait_is_in_original_deadline():
    async def run():
        p = SyntheticProvider(pause=True)
        engine = Orchestrator(default_registry(), SyntheticAuthority(), lambda: p, concurrency=1)
        clock = asyncio.get_running_loop()
        results = await asyncio.gather(
            engine.execute(request(), deadline=clock.time() + 0.03, cancelled=asyncio.Event()),
            engine.execute(request(), deadline=clock.time() + 0.01, cancelled=asyncio.Event()),
            return_exceptions=True,
        )
        assert all(
            isinstance(result, AgentError) and str(result) == "TIMED_OUT" for result in results
        )
        assert p.calls == 1

    asyncio.run(run())


def test_pre_cancelled_execution_never_calls_provider():
    cancel = asyncio.Event()
    cancel.set()
    p = SyntheticProvider()
    with pytest.raises(AgentError, match="CANCELLED"):
        execute(provider=p, cancel=cancel)
    assert p.calls == 0
