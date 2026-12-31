"""Worker-local bounded inference; no live-media or business persistence changes."""

import asyncio
import json
from collections import Counter
from collections.abc import Callable
from dataclasses import dataclass
from typing import Protocol, TypedDict

from langgraph.graph import END, START, StateGraph
from pydantic import BaseModel, ValidationError

from app.agent_configuration import configuration_provenance, configuration_registry
from app.agent_contracts import ExecutionRequest, KnowledgeAnswer, Source
from app.agent_registry import AgentError, Definition, Registry
from app.assistant_providers import InferenceInput, LanguageModel, ProviderFailure, Usage, generate


class Authority(Protocol):
    """Trusted server adapter, never constructed from caller scope/role claims.

    check must revalidate principal, tenant, purpose, audience, capabilities,
    budget and current source revision/ACL/deletion. sources must use API-owned
    retrieval and evidence resolution. This is not a service JWT replacement.
    """

    async def check(
        self, request: ExecutionRequest, definition: Definition, sources: tuple[Source, ...]
    ) -> None: ...

    async def sources(self, request: ExecutionRequest) -> tuple[Source, ...]: ...


@dataclass(frozen=True)
class ExecutionResult:
    request: ExecutionRequest
    output: BaseModel
    sources: tuple[Source, ...]
    usage: Usage
    provenance: dict


def validate_evidence(output: BaseModel, sources: tuple[Source, ...]) -> None:
    allowed = {s.reference for s in sources}

    def visit(value):
        if isinstance(value, dict):
            for key, child in value.items():
                if key == "evidence" and (not child or not set(child) <= allowed):
                    raise AgentError("INVALID_EVIDENCE")
                visit(child)
        elif isinstance(value, (list, tuple)):
            for child in value:
                visit(child)

    visit(output.model_dump())
    if isinstance(output, KnowledgeAnswer):
        if (output.status == "answered") != bool(output.claims):
            raise AgentError("INVALID_OUTPUT")


class DraftState(TypedDict, total=False):
    sources: tuple[Source, ...]
    instructions: str
    output: BaseModel
    usage: Usage


class Orchestrator:
    def __init__(
        self,
        registry: Registry,
        authority: Authority,
        factory: Callable[[], LanguageModel],
        *,
        concurrency: int = 2,
        configuration: tuple[str, str] = ("specialized-baseline", "1"),
        offline: bool = False,
    ):
        if not 1 <= concurrency <= 8:
            raise ValueError("Invalid concurrency")
        self.registry, self.authority, self.factory = registry, authority, factory
        self.configuration, self.offline = configuration, offline
        self._slots = asyncio.Semaphore(concurrency)
        self.metrics: Counter[str] = Counter()

    async def execute(
        self, request: ExecutionRequest, *, deadline: float, cancelled: asyncio.Event
    ) -> ExecutionResult:
        """One attempt; retries need durable API budget reservations.

        Deadline uses loop.time and includes semaphore wait and authorization.
        Cancellation fences results even when provider cancellation is delayed.
        """
        definition = self.registry.resolve(request.agent_id, request.version)
        if request.purpose != definition.purpose or request.audience not in definition.scopes:
            raise AgentError("EXECUTION_DENIED")
        _, model, _ = configuration_registry().resolve(
            *self.configuration, definition, offline=self.offline
        )
        definition.input.model_validate(request.payload.model_dump())
        end = min(
            deadline,
            asyncio.get_running_loop().time()
            + min(definition.timeout_seconds, model.timeout_seconds),
        )
        if cancelled.is_set():
            raise AgentError("CANCELLED")
        if asyncio.get_running_loop().time() >= end:
            raise AgentError("TIMED_OUT")
        task = asyncio.create_task(self._run(request, definition, end, cancelled))
        watcher = asyncio.create_task(cancelled.wait())
        try:
            async with asyncio.timeout_at(end):
                done, _ = await asyncio.wait((task, watcher), return_when=asyncio.FIRST_COMPLETED)
                if watcher in done or cancelled.is_set():
                    raise AgentError("CANCELLED")
                return await task
        except TimeoutError:
            self.metrics["timed_out"] += 1
            raise AgentError("TIMED_OUT") from None
        except AgentError as error:
            self.metrics[str(error)] += 1
            raise
        finally:
            for pending in (task, watcher):
                if not pending.done():
                    pending.cancel()
            await asyncio.gather(task, watcher, return_exceptions=True)

    async def _run(
        self,
        request: ExecutionRequest,
        definition: Definition,
        deadline: float,
        cancelled: asyncio.Event,
    ) -> ExecutionResult:
        # The signed request fixes the purpose. Documents cannot switch routes or grant tools.
        _, model, prompt = configuration_registry().resolve(
            *self.configuration, definition, offline=self.offline
        )
        schema = definition.output.model_json_schema()

        async def retrieve(_state: DraftState):
            await self.authority.check(request, definition, ())
            sources = await self.authority.sources(request)
            if not sources:
                raise AgentError("INSUFFICIENT_CONTEXT")
            if len(sources) > 4 or len({s.reference for s in sources}) != len(sources):
                raise AgentError("INVALID_CONTEXT")
            await self.authority.check(request, definition, sources)
            return {"sources": sources}

        def knowledge(_state: DraftState):
            return {"instructions": "Cite passages or return insufficient_context."}

        def decision_analysis(_state: DraftState):
            return {"instructions": "Distinguish disputed and proposed decisions. Never approve."}

        def summary(_state: DraftState):
            return {"instructions": "Separate discussion, suggested actions and open questions."}

        async def infer(state: DraftState):
            instructions = prompt.render(
                {
                    "agent": definition.identifier,
                    "agent_version": definition.version,
                    "prompt_version": prompt.version,
                    "schema": json.dumps(schema, separators=(",", ":")),
                }
            )
            if model.provider == "openai":
                instructions += " " + state["instructions"]
            context = tuple(
                json.dumps({"reference": source.reference, "text": source.text}, ensure_ascii=False)
                for source in state["sources"]
            )
            size = len((instructions + request.payload.question + "".join(context)).encode())
            if any(len(item) > 3000 for item in context) or size > min(
                definition.max_input_bytes, model.max_input_bytes
            ):
                raise AgentError("CONTEXT_BUDGET_EXCEEDED")
            if cancelled.is_set():
                raise AgentError("CANCELLED")
            self.metrics["provider_calls"] += 1
            try:
                response = await generate(
                    self.factory,
                    InferenceInput(
                        request.payload.question,
                        context,
                        instructions=instructions,
                        output_schema=schema,
                    ),
                    deadline - asyncio.get_running_loop().time(),
                )
            except ProviderFailure as error:
                raise AgentError(error.code) from None
            if len(response.text.encode()) > min(
                definition.max_output_bytes, model.max_output_bytes
            ):
                raise AgentError("OUTPUT_BUDGET_EXCEEDED")
            try:
                output = definition.output.model_validate_json(response.text)
            except ValidationError:
                self.metrics["output_validation_failed"] += 1
                raise AgentError("INVALID_OUTPUT") from None
            return {"output": output, "usage": response.usage}

        async def verify(state: DraftState):
            validate_evidence(state["output"], state["sources"])
            await self.authority.check(request, definition, state["sources"])
            if cancelled.is_set():
                raise AgentError("CANCELLED")
            if asyncio.get_running_loop().time() >= deadline:
                raise AgentError("TIMED_OUT")
            return {}

        graph = StateGraph(DraftState)
        graph.add_node(retrieve)
        graph.add_edge(START, "retrieve")
        graph.add_node(infer)
        graph.add_node(verify)
        for specialist in (knowledge, decision_analysis, summary):
            graph.add_node(specialist)
            graph.add_edge(specialist.__name__, "infer")
        graph.add_conditional_edges(
            "retrieve", lambda _: definition.purpose, ["knowledge", "decision_analysis", "summary"]
        )
        graph.add_edge("infer", "verify")
        graph.add_edge("verify", END)
        async with self._slots:
            result = await graph.compile().ainvoke({})
        self.metrics["succeeded"] += 1
        return ExecutionResult(
            request,
            result["output"],
            result["sources"],
            result["usage"],
            configuration_provenance(definition, *self.configuration, offline=self.offline),
        )
