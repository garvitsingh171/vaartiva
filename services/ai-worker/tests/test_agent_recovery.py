import json
import time
from uuid import uuid4

import pytest
from pydantic import ValidationError

from app.routes.agents import Dispatch


def payload():
    return {
        "request": {
            "execution_id": str(uuid4()),
            "correlation_id": str(uuid4()),
            "workspace_id": str(uuid4()),
            "meeting_id": str(uuid4()),
            "occurrence_id": None,
            "agent_id": "knowledge-specialist",
            "version": "1.0.0",
            "audience": "private",
            "purpose": "knowledge",
            "payload": {"question": "Synthetic budget"},
        },
        "sources": [
            {
                "reference": "source-0",
                "text": "Synthetic policy",
                "evidence": {
                    "type": "DOCUMENT_VERSION",
                    "documentId": str(uuid4()),
                    "citation": {
                        "versionId": str(uuid4()),
                        "runId": str(uuid4()),
                        "block": 0,
                        "start": 0,
                        "end": 16,
                    },
                },
            }
        ],
        "attempt": 2,
        "expires_at": time.time() + 20,
        "ownership_generation": 2,
        "checkpoint": {"schemaVersion": 1, "stage": "INVOKING", "generation": 2},
        "agent_instance_id": str(uuid4()),
        "destination": "PRIVATE_WHISPER_TEXT",
    }


def test_recovery_dispatch_binds_generation_attempt_private_destination_and_pinned_identity():
    data = payload()
    dispatch = Dispatch.model_validate_json(json.dumps(data))
    assert dispatch.attempt == dispatch.ownership_generation == dispatch.checkpoint.generation
    assert (dispatch.configuration_id, dispatch.configuration_version) == (
        "specialized-baseline",
        "1",
    )
    legacy = data | {
        "ownership_generation": 1,
        "checkpoint": {"schemaVersion": 1, "stage": "INVOKING", "generation": 1},
    }
    assert Dispatch.model_validate_json(json.dumps(legacy)).attempt == 2
    for patch in [
        {"ownership_generation": 1},
        {"attempt": 1},
        {"configuration_id": "clarity-candidate"},
        {"configuration_version": "latest"},
        {"configuration_version": "2"},
        {"checkpoint": None},
        {"destination": "PUBLIC_MEETING_SPEECH"},
        {"agent_instance_id": None},
        {"checkpoint": {"schemaVersion": 2, "stage": "INVOKING", "generation": 2}},
        {
            "checkpoint": {
                "schemaVersion": 1,
                "stage": "INVOKING",
                "generation": 2,
                "memory": "secret",
            }
        },
    ]:
        with pytest.raises(ValidationError):
            Dispatch.model_validate_json(json.dumps(data | patch))
