"""Bounded worker-local draft contracts. Business authority remains API-owned."""

from typing import Annotated, Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field

from app.assistant_runtime import Evidence

Text = Annotated[str, Field(min_length=1, max_length=2000)]
Refs = Annotated[tuple[Annotated[str, Field(pattern=r"^source-[0-3]$")], ...], Field(max_length=4)]


class Contract(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True, strict=True)


class AgentInput(Contract):
    question: Annotated[str, Field(min_length=1, max_length=2000)]


class Claim(Contract):
    text: Text
    evidence: Refs = Field(min_length=1)


class KnowledgeAnswer(Contract):
    status: Literal["answered", "insufficient_context"]
    claims: tuple[Claim, ...] = Field(max_length=12)
    limitations: tuple[Text, ...] = Field(max_length=8)


class DecisionCandidate(Contract):
    title: Annotated[str, Field(min_length=1, max_length=200)]
    classification: Literal["topic", "proposal", "recommendation", "disputed", "unresolved"]
    problem: Text
    proposed_decision: Text | None
    alternatives: tuple[Text, ...] = Field(max_length=8)
    rationale: Text
    risks: tuple[Text, ...] = Field(max_length=8)
    assumptions: tuple[Text, ...] = Field(max_length=8)
    open_questions: tuple[Text, ...] = Field(max_length=8)
    evidence: Refs = Field(min_length=1)
    owner: None = None
    approval: Literal["unconfirmed"] = "unconfirmed"


class DecisionAnalysis(Contract):
    candidates: tuple[DecisionCandidate, ...] = Field(max_length=8)
    limitations: tuple[Text, ...] = Field(max_length=8)


class SummaryDraft(Contract):
    title: Annotated[str, Field(min_length=1, max_length=200)]
    overview: Claim
    discussion: tuple[Claim, ...] = Field(max_length=12)
    proposed_decisions: tuple[Claim, ...] = Field(max_length=8)
    suggested_actions: tuple[Claim, ...] = Field(max_length=8)
    unresolved_questions: tuple[Claim, ...] = Field(max_length=8)
    limitations: tuple[Text, ...] = Field(min_length=1, max_length=8)
    # Confirmed decisions and existing assignments require typed domain source
    # verification in the API; free text cannot establish their authority.
    confirmed_decisions: tuple[()] = ()
    existing_actions: tuple[()] = ()


class Source(Contract):
    reference: Annotated[str, Field(pattern=r"^source-[0-3]$")]
    text: Annotated[str, Field(min_length=1, max_length=3000)]
    evidence: Evidence


class ExecutionRequest(Contract):
    execution_id: UUID
    correlation_id: UUID
    agent_id: str = Field(min_length=1, max_length=64)
    version: str = Field(pattern=r"^[1-9][0-9]*\.[0-9]+\.[0-9]+$")
    workspace_id: UUID
    meeting_id: UUID | None = None
    occurrence_id: UUID | None = None
    audience: Literal["private", "meeting"]
    purpose: Literal["knowledge", "decision_analysis", "summary"]
    payload: AgentInput
