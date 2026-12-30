import json
from pathlib import Path

import pytest
from jsonschema import Draft202012Validator, FormatChecker
from pydantic import ValidationError

from app.transcription import Lease, TrackAuthority

CONTRACTS = Path(__file__).resolve().parents[3] / "packages" / "contracts"
SCHEMA = json.loads((CONTRACTS / "events/transcription.v1.schema.json").read_text())


def test_python_wire_models_round_trip_the_shared_lease_without_bigint_loss():
    value = json.loads((CONTRACTS / "fixtures/valid/transcription-lease.json").read_text())
    validator = Draft202012Validator(SCHEMA["$defs"]["Lease"], format_checker=FormatChecker())
    validator.validate(value)
    model = Lease.model_validate(value)
    assert model.model_dump(mode="json", by_alias=True) == value
    assert model.consent_revision == "9007199254740993"
    managed = value | {"audioBudgetMs": 45000}
    validator.validate(managed)
    assert Lease.model_validate(managed).model_dump(mode="json", by_alias=True) == managed
    authority = {
        k: v for k, v in value.items() if k in SCHEMA["$defs"]["TrackAuthority"]["properties"]
    }
    assert (
        TrackAuthority.model_validate(authority).model_dump(mode="json", by_alias=True) == authority
    )
    for changed in [
        {"extra": "untrusted"},
        {"consentRevision": "01"},
        {"eligible": False},
        {"validForMs": 1001},
        {"audioBudgetMs": 999},
        {"audioBudgetMs": None},
        {"consentState": "JOINED"},
        {"leaseToken": "forged"},
    ]:
        assert not validator.is_valid(value | changed)
        with pytest.raises(ValidationError):
            Lease.model_validate(value | changed)


@pytest.mark.parametrize("name", ["final", "gap"])
def test_final_and_gap_shared_fixtures_are_strict_content_boundaries(name):
    value = json.loads((CONTRACTS / f"fixtures/valid/transcription-{name}.json").read_text())
    validator = Draft202012Validator(SCHEMA["$defs"]["Event"], format_checker=FormatChecker())
    validator.validate(value)
    assert not validator.is_valid(value | {"providerDebug": "not permitted"})
    assert not validator.is_valid(value | {"final": False})
