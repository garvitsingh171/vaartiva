"""Offline paired execution with explicit terminal state; no promotion/traffic API."""

import asyncio

from app.evaluation.comparison import compare
from app.evaluation.contracts import Dataset, EvaluationSettings, ExperimentDefinition
from app.evaluation.runner import run

TRANSITIONS = {
    "DRAFT": {"VALIDATED", "FAILED", "CANCELLED"},
    "VALIDATED": {"RUNNING", "CANCELLED", "FAILED"},
    "RUNNING": {"COMPLETED", "FAILED", "CANCELLED"},
    "COMPLETED": {"ARCHIVED"},
    "FAILED": {"ARCHIVED"},
    "CANCELLED": {"ARCHIVED"},
    "ARCHIVED": set(),
}


def transition(current: str, next_state: str):
    if next_state not in TRANSITIONS.get(current, set()):
        raise ValueError("Invalid experiment transition")
    return next_state


async def experiment(
    definition: ExperimentDefinition, dataset: Dataset, *, cancelled=None, git_commit="unknown"
):
    cancelled = cancelled or asyncio.Event()
    history = ["DRAFT"]
    if definition.dataset_version != dataset.version or definition.settings.mode != "offline":
        raise ValueError("Incompatible offline experiment")
    history.append(transition(history[-1], "VALIDATED"))
    if cancelled.is_set():
        history.append(transition(history[-1], "CANCELLED"))
        return {"state": "CANCELLED", "history": history, "promotion": "BLOCKED"}
    history.append(transition(history[-1], "RUNNING"))
    base = definition.settings.model_dump(mode="json")
    baseline = await run(
        dataset,
        EvaluationSettings(**(base | {"configuration": definition.baseline})),
        cancelled=cancelled,
        git_commit=git_commit,
    )
    candidate = await run(
        dataset,
        EvaluationSettings(**(base | {"configuration": definition.candidate})),
        cancelled=cancelled,
        git_commit=git_commit,
    )
    comparison = compare(baseline, candidate)
    state = (
        "CANCELLED"
        if cancelled.is_set()
        else "COMPLETED"
        if comparison["gate"] == "PASSED"
        else "FAILED"
    )
    history.append(transition(history[-1], state))
    return {
        "schemaVersion": 1,
        "id": definition.id,
        "version": definition.version,
        "state": state,
        "history": history,
        "baseline": baseline,
        "baselineConfiguration": baseline["configuration"],
        "candidateConfiguration": candidate["configuration"],
        "candidate": candidate,
        "comparison": comparison,
        "promotion": "BLOCKED",
        "promotionReason": (
            "Offline results require human review and independent production approval"
        ),
    }
