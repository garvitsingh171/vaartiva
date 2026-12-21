"""Dataset coverage and actionable manual dependencies; never activation authority."""

REQUIREMENTS = {
    "REAL_PROVIDER_APPROVAL": {
        "kind": "owner_approval",
        "action": (
            "Approve a synthetic-only nonproduction provider evaluation with an explicit "
            "request/token/spending budget; real processing remains disabled until reviewed "
            "activation code exists."
        ),
    },
    "PROVIDER_SETUP": {
        "kind": "operator_setup",
        "action": (
            "Provision the approved provider project, billing, least-privilege credentials "
            "and spending controls outside the repository; recheck pinned model/region "
            "availability before activation."
        ),
    },
    "HUMAN_QUALITY_REVIEW": {
        "kind": "human_validation",
        "action": (
            "Review independently annotated English, Hindi and Hinglish outputs for "
            "correctness, evidence support, conflict handling and missing information; "
            "record rubric-based judgments before accepting a quality baseline."
        ),
    },
    "AUDIO_PROCESSING_APPROVAL": {
        "kind": "owner_approval",
        "action": (
            "Approve the specific synthetic audio processing purpose, providers and "
            "regions; existing synthetic keyword/purpose approval does not authorize real "
            "listening or paid audio calls."
        ),
    },
    "SYNTHETIC_AUDIO_CORPUS": {
        "kind": "human_validation",
        "action": (
            "Supply rights-cleared synthetic EN/HI/Hinglish audio, reference text and "
            "speaker/accent annotations; validate actual STT/keyword measurements "
            "separately from text fixtures."
        ),
    },
    "PRIVATE_AUDIO_IMPLEMENTATION": {
        "kind": "product_dependency",
        "action": (
            "Implement and review recipient-isolated private audio transport and recovery, "
            "then test actual SFU delivery and absence of public fallback; do not enable "
            "the unsupported feature with a flag."
        ),
    },
    "EMBEDDING_RELEVANCE_VALIDATION": {
        "kind": "approval_and_validation",
        "action": (
            "Approve embedding processing/region/pricing and provision the existing "
            "adapter; measure independently labeled relevance with actual approved "
            "embeddings. Synthetic pgvector ranking does not establish semantic relevance."
        ),
    },
    "SEMANTIC_AGENT_IMPLEMENTATION": {
        "kind": "product_dependency",
        "action": (
            "Implement approved non-mock specialist inference with conflict/decision "
            "rubrics, current evidence validation and missing-owner/deadline controls; the "
            "current source-echo simulator cannot establish semantic extraction."
        ),
    },
    "SUMMARY_CONTEXT_IMPLEMENTATION": {
        "kind": "product_dependency",
        "action": (
            "Implement eligible live-discussion summary context with current consent, "
            "audience, deletion and source provenance enforcement before measuring "
            "discussion/action coverage."
        ),
    },
    "TRANSCRIPT_PURPOSE_APPROVAL": {
        "kind": "owner_approval",
        "action": (
            "Approve the specific transcript-to-summary processing purpose and eligibility "
            "policy; transcription consent alone is insufficient."
        ),
    },
    "CAPABILITY_IMPLEMENTATION": {
        "kind": "product_dependency",
        "action": (
            "Implement and review this dataset-declared unavailable capability, then add "
            "actual positive/negative execution evidence before changing its availability."
        ),
    },
}
CASE_REQUIREMENTS = {
    "real-model-semantic-quality": (
        "REAL_PROVIDER_APPROVAL",
        "PROVIDER_SETUP",
        "HUMAN_QUALITY_REVIEW",
    ),
    "real-audio-accent-quality": (
        "AUDIO_PROCESSING_APPROVAL",
        "PROVIDER_SETUP",
        "SYNTHETIC_AUDIO_CORPUS",
    ),
    "private-audio-delivery": ("PRIVATE_AUDIO_IMPLEMENTATION",),
    "hybrid-vector-relevance": ("EMBEDDING_RELEVANCE_VALIDATION",),
    "semantic-conflict-resolution": (
        "SEMANTIC_AGENT_IMPLEMENTATION",
        "HUMAN_QUALITY_REVIEW",
    ),
    "semantic-decision-extraction": (
        "SEMANTIC_AGENT_IMPLEMENTATION",
        "HUMAN_QUALITY_REVIEW",
    ),
    "live-discussion-summary": (
        "SUMMARY_CONTEXT_IMPLEMENTATION",
        "TRANSCRIPT_PURPOSE_APPROVAL",
        "HUMAN_QUALITY_REVIEW",
    ),
}


def completion(report: dict) -> dict:
    unavailable = [
        {
            "id": c["id"],
            "status": c["status"],
            "requirementIds": list(CASE_REQUIREMENTS.get(c["id"], ("CAPABILITY_IMPLEMENTATION",))),
        }
        for c in report["cases"]
        if c["status"] in {"UNSUPPORTED", "DISABLED", "APPROVAL_BLOCKED"}
    ]
    requirements = sorted({r for c in unavailable for r in c["requirementIds"]})
    failed = any(
        c["status"] in {"FAILED", "ERROR", "CANCELLED", "UNAVAILABLE"} for c in report["cases"]
    )
    return {
        "schemaVersion": 1,
        "scope": "THIS_DATASET_ONLY",
        "gate": "FAILED"
        if failed
        else "BLOCKED"
        if unavailable or report["skippedCases"]
        else "PASSED",
        "unavailableCases": unavailable,
        "filteredCases": [c["id"] for c in report["skippedCases"]],
        "requirements": [{"id": r, **REQUIREMENTS[r]} for r in requirements],
        "activationAuthorized": False,
    }
