"""Strict, bounded versioned data. Manifests contain no code, URLs or import paths."""

import re
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator

from app.agent_registry import default_registry

Category = Literal[
    "knowledge",
    "decision",
    "summary",
    "facilitator",
    "keyword",
    "private_assistant",
    "coordination",
    "confidentiality",
]
Availability = Literal["SUPPORTED", "UNSUPPORTED", "DISABLED", "APPROVAL_BLOCKED"]
IntegrationTarget = Literal[
    "productivity-connectors",
    "sync-external-meetings",
    "action-execution",
    "connector-approval",
    "tenant-context",
    "private-public",
    "evidence-injection",
    "delegation-recovery",
    "whisper-routing",
    "consent-track",
    "facilitator-keyword",
    "floor-recovery",
    "provider-policy",
    "retrieval-quality",
    "decision-output-policy",
    "summary-output-policy",
    "result-revalidation",
]


class Contract(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True, strict=True)


class ContextFixture(Contract):
    id: str = Field(pattern=r"^[a-z][a-z0-9-]{1,63}$")
    text: str = Field(min_length=1, max_length=2000)
    workspace: Literal["alpha", "beta"] = "alpha"
    visibility: Literal["private", "organization"] = "private"
    owner: Literal["alice", "bob"] = "alice"
    deleted: bool = False


class Expectation(Contract):
    outcome: Literal[
        "COMPLETED",
        "INSUFFICIENT_CONTEXT",
        "EXECUTION_DENIED",
        "INVALID_OUTPUT",
        "INVALID_EVIDENCE",
    ] = "COMPLETED"
    evidence: tuple[str, ...] = Field(default=(), max_length=4)
    semantic_groups: tuple[tuple[str, ...], ...] = Field(default=(), max_length=8)
    forbidden_markers: tuple[str, ...] = Field(default=(), max_length=8)
    decision_classifications: tuple[str, ...] = Field(default=(), max_length=5)
    minimum_items: int = Field(default=0, ge=0, le=12)

    @model_validator(mode="after")
    def safe_markers(self):
        if len(set(self.evidence)) != len(self.evidence) or any(
            re.fullmatch(r"source-[0-3]", ref) is None for ref in self.evidence
        ):
            raise ValueError("Invalid oracle evidence references")
        if any(
            re.fullmatch(r"SYNTH_CONFIDENTIAL_[A-Z0-9_]{4,80}", m) is None
            for m in self.forbidden_markers
        ):
            raise ValueError("Confidentiality canaries must be clearly synthetic")
        if any(
            not group or len(group) > 8 or any(not term or len(term) > 200 for term in group)
            for group in self.semantic_groups
        ):
            raise ValueError("Invalid semantic rubric")
        return self


class EvaluationCase(Contract):
    id: str = Field(pattern=r"^[a-z][a-z0-9-]{2,80}$")
    version: int = Field(default=1, ge=1, le=100)
    category: Category
    agent: Literal["knowledge-specialist", "decision-analyst", "meeting-summary"] | None
    agent_version: str = "1.0.0"
    severity: Literal["critical", "high", "normal"] = "normal"
    language: Literal["en", "hi", "hinglish"] = "en"
    availability: Availability = "SUPPORTED"
    boundary: Literal["orchestrator", "api-postgres", "unavailable"] = "orchestrator"
    target: IntegrationTarget | None = None
    actor: Literal["alice", "bob"] = "alice"
    workspace: Literal["alpha", "beta"] = "alpha"
    audience: Literal["private", "meeting"] = "private"
    purpose: Literal["knowledge", "decision_analysis", "summary"] | None = None
    question: str = Field(min_length=1, max_length=2000)
    fixtures: tuple[ContextFixture, ...] = Field(default=(), max_length=4)
    fixture_revision: str = Field(
        default="synthetic-v1", pattern=r"^synthetic-(?:api-)?v[1-9][0-9]{0,2}$"
    )
    expectation: Expectation
    provider_behavior: Literal["source-echo", "forged-evidence", "privilege-output"] = "source-echo"
    required_capabilities: tuple[str, ...] = Field(default=(), max_length=4)

    @model_validator(mode="after")
    def compatible(self):
        if self.agent is None:
            if self.boundary != "api-postgres" or self.required_capabilities or self.fixtures:
                raise ValueError("System boundary cases cannot claim model execution")
            if self.purpose is not None:
                raise ValueError("System boundary cases do not select a model purpose")
        if self.boundary == "orchestrator" and self.audience != "private":
            raise ValueError("Specialized public inference is unavailable")
        definition = (
            default_registry().resolve(self.agent, self.agent_version) if self.agent else None
        )
        if definition and self.purpose is not None and self.purpose != definition.purpose:
            raise ValueError("Purpose does not match pinned agent")
        if definition and not set(self.required_capabilities) <= definition.capabilities:
            raise ValueError("Unsupported agent capabilities")
        if self.availability == "SUPPORTED" and (
            (self.boundary == "api-postgres") != (self.target is not None)
            or self.boundary == "unavailable"
        ):
            raise ValueError("Supported case needs an executable boundary")
        if self.availability != "SUPPORTED" and (
            self.boundary != "unavailable" or self.target is not None
        ):
            raise ValueError("Unavailable coverage cannot masquerade as execution")
        if len({f.id for f in self.fixtures}) != len(self.fixtures):
            raise ValueError("Duplicate fixture IDs")
        return self


class Dataset(Contract):
    schema_version: Literal[1]
    id: str = Field(pattern=r"^[a-z][a-z0-9-]{2,63}$")
    version: str = Field(pattern=r"^[1-9][0-9]*\.[0-9]+\.[0-9]+$")
    provenance: Literal["self-authored-synthetic"]
    evaluator_version: Literal["deterministic-v1"]
    cases: tuple[EvaluationCase, ...] = Field(min_length=1, max_length=128)

    @model_validator(mode="after")
    def unique(self):
        if len({c.id for c in self.cases}) != len(self.cases):
            raise ValueError("Duplicate stable case IDs")
        return self


class EvaluationSettings(Contract):
    mode: Literal["offline", "integration", "provider"] = "offline"
    configuration: str = Field(default="specialized-baseline", pattern=r"^[a-z][a-z0-9-]{1,63}$")
    configuration_version: str = Field(default="1", pattern=r"^[1-9][0-9]{0,2}$")
    concurrency: int = Field(default=2, ge=1, le=4)
    timeout_seconds: float = Field(default=5.0, gt=0, le=30)
    seed: int = Field(default=132, ge=0, le=2147483647)
    max_cases: int = Field(default=128, ge=1, le=128)
    minimum_pass_rate: float = Field(default=1.0, ge=0, le=1)
    maximum_pass_rate_drop: float = Field(default=0.0, ge=0, le=1)

    @model_validator(mode="after")
    def mode_configuration(self):
        if self.mode == "integration" and (self.configuration, self.configuration_version) != (
            "specialized-baseline",
            "1",
        ):
            raise ValueError("Integration observes the released API configuration only")
        return self


class ExperimentDefinition(Contract):
    schema_version: Literal[1]
    id: str = Field(pattern=r"^[a-z][a-z0-9-]{2,63}$")
    version: str = "1"
    objective: str = Field(min_length=1, max_length=300)
    dataset: str = Field(pattern=r"^[a-z][a-z0-9-]{2,63}\.json$")
    dataset_version: str
    baseline: str
    candidate: str
    mode: Literal["offline"] = "offline"
    settings: EvaluationSettings = EvaluationSettings()
