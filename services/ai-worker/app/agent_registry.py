"""Explicit, immutable definitions. Registration conveys no runtime authority."""

import re
from dataclasses import dataclass
from types import MappingProxyType
from typing import Literal

from pydantic import BaseModel

from app.agent_contracts import AgentInput, DecisionAnalysis, KnowledgeAnswer, SummaryDraft

Capability = Literal[
    "knowledge_retrieval", "evidence_resolution", "structured_analysis", "draft_summary"
]
ALLOWED = frozenset(
    {"knowledge_retrieval", "evidence_resolution", "structured_analysis", "draft_summary"}
)


class AgentError(Exception):
    """Codes only; never contain prompts or provider output."""


@dataclass(frozen=True)
class Definition:
    identifier: str
    name: str
    description: str
    version: str
    prompt_version: str
    purpose: Literal["knowledge", "decision_analysis", "summary"]
    capabilities: frozenset[Capability]
    scopes: frozenset[str]
    output: type[BaseModel]
    mode: Literal["interactive", "background"] = "interactive"
    status: Literal["enabled", "deprecated", "disabled"] = "enabled"
    input: type[BaseModel] = AgentInput
    provider_requirement: str = "approved-language-model"
    timeout_seconds: float = 30
    max_input_bytes: int = 16000
    max_output_bytes: int = 16000
    max_calls: int = 1


class Registry:
    def __init__(self, definitions: tuple[Definition, ...]):
        entries = {}
        for d in definitions:
            if not isinstance(d, Definition):
                raise AgentError("INVALID_DEFINITION")
            if (
                any(
                    not isinstance(v, str) or not v.strip()
                    for v in (d.identifier, d.name, d.description, d.version, d.prompt_version)
                )
                or not d.identifier
                or not d.name
                or not d.description
                or re.fullmatch(r"[1-9][0-9]*\.[0-9]+\.[0-9]+", d.version) is None
                or not d.prompt_version
                or not isinstance(d.capabilities, frozenset)
                or not isinstance(d.scopes, frozenset)
                or d.purpose not in {"knowledge", "decision_analysis", "summary"}
                or not d.capabilities
                or not d.capabilities <= ALLOWED
                or not d.scopes
                or not d.scopes <= {"private", "meeting"}
                or d.status not in {"enabled", "deprecated", "disabled"}
                or d.mode not in {"interactive", "background"}
                or type(d.timeout_seconds) not in (int, float)
                or not 0 < d.timeout_seconds <= 30
                or any(
                    type(v) is not int for v in (d.max_input_bytes, d.max_output_bytes, d.max_calls)
                )
                or not 1 <= d.max_input_bytes <= 16000
                or not 1 <= d.max_output_bytes <= 16000
                or d.max_calls != 1
                or not isinstance(d.input, type)
                or not isinstance(d.output, type)
                or not issubclass(d.input, BaseModel)
                or not issubclass(d.output, BaseModel)
            ):
                raise AgentError("INVALID_DEFINITION")
            key = (d.identifier, d.version)
            if key in entries:
                raise AgentError("DUPLICATE_DEFINITION")
            entries[key] = d
        self._entries = MappingProxyType(entries)

    def resolve(self, identifier: str, version: str) -> Definition:
        d = self._entries.get((identifier, version))
        if d is None:
            raise AgentError("UNSUPPORTED_AGENT_VERSION")
        if d.status == "disabled":
            raise AgentError("AGENT_DISABLED")
        return d

    def available(self, permitted: frozenset[tuple[str, str]]) -> tuple[Definition, ...]:
        return tuple(
            d for key, d in self._entries.items() if key in permitted and d.status == "enabled"
        )


def default_registry() -> Registry:
    return Registry(
        tuple(
            Definition(
                identifier,
                name,
                description,
                "1.0.0",
                "1",
                purpose,
                frozenset(capabilities),
                frozenset({"private", "meeting"}),
                output,
                mode,
            )
            for identifier, name, description, purpose, capabilities, output, mode in (
                (
                    "knowledge-specialist",
                    "Knowledge specialist",
                    "Evidence-backed scoped answers",
                    "knowledge",
                    {"knowledge_retrieval", "evidence_resolution"},
                    KnowledgeAnswer,
                    "interactive",
                ),
                (
                    "decision-analyst",
                    "Decision analyst",
                    "Unconfirmed advisory analysis",
                    "decision_analysis",
                    {"evidence_resolution", "structured_analysis"},
                    DecisionAnalysis,
                    "interactive",
                ),
                (
                    "meeting-summary",
                    "Meeting summary",
                    "Evidence-backed summary drafts",
                    "summary",
                    {"evidence_resolution", "draft_summary"},
                    SummaryDraft,
                    "background",
                ),
            )
        )
    )
