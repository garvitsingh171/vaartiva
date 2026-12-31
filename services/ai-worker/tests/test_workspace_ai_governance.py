import pytest
from fastapi.testclient import TestClient
from pydantic import ValidationError

from app.config import Settings
from app.main import create_app

pytest_plugins = ["test_transcription_service"]


@pytest.mark.parametrize("environment", ["production", "test"])
def test_local_self_service_cannot_be_authorized_in_other_environments(environment):
    with pytest.raises(ValidationError):
        Settings(
            _env_file=None,
            ai_worker_env=environment,
            assistant_provider="mock",
            ai_local_synthetic_authorization="local-synthetic-only",
        )


@pytest.mark.parametrize("provider", ["openai", "google", "disabled"])
def test_local_authorization_never_grants_external_or_unspecified_provider(provider):
    with pytest.raises(ValidationError):
        Settings(
            _env_file=None,
            ai_worker_env="development",
            assistant_provider=provider,
            ai_local_synthetic_authorization="local-synthetic-only",
        )


def test_mock_capability_reports_separate_configuration_runtime_and_authorization(service):
    prior, token = service
    for authorization in ("disabled", "local-synthetic-only"):
        settings = Settings(
            _env_file=None,
            ai_worker_env="development",
            assistant_provider="mock",
            ai_local_synthetic_authorization=authorization,
            service_auth_public_keys=prior.state.settings.service_auth_public_keys,
        )
        app = create_app(settings)
        with TestClient(app) as client:
            response = client.get(
                "/internal/assistant/capabilities",
                headers={"authorization": "Bearer " + token("assistant:manage")},
            )
            assert response.status_code == 200
            body = response.json()
            assert body["configured"] is True
            assert body["providerId"] == "mock-local"
            assert body["available"] is False
            assert body["runtimeEnabled"] is False
            assert body["localSyntheticAuthorized"] is (authorization == "local-synthetic-only")
            assert "credential" not in response.text.lower()


def test_optional_legacy_google_selection_does_not_block_independent_settings(service):
    prior, token = service
    settings = Settings(
        _env_file=None,
        assistant_provider="google",
        service_auth_public_keys=prior.state.settings.service_auth_public_keys,
    )
    with TestClient(create_app(settings)) as client:
        assert client.get("/health").status_code == 200
        body = client.get(
            "/internal/transcription/capabilities",
            headers={"authorization": "Bearer " + token()},
        ).json()
        assert body["available"] is False
        assert body["configured"] is False
        assert body["runtimeEnabled"] is False
        assert body["regionalValidation"] is False
        assert body["modelImprovementOptOut"] is False
