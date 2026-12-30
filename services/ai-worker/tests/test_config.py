from pathlib import Path

import pytest
from pydantic import ValidationError

from app.config import Settings


def test_default_settings_are_development(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv("AI_WORKER_ENV", raising=False)

    settings = Settings(_env_file=None)

    assert settings.ai_worker_env == "development"


def test_explicit_environment_is_respected() -> None:
    settings = Settings(_env_file=None, ai_worker_env="test")

    assert settings.ai_worker_env == "test"


def test_environment_variable_takes_precedence_over_dotenv(
    monkeypatch: pytest.MonkeyPatch,
    tmp_path: Path,
) -> None:
    dotenv_file = tmp_path / ".env"
    dotenv_file.write_text("AI_WORKER_ENV=test\n", encoding="utf-8")
    monkeypatch.setenv("AI_WORKER_ENV", "production")

    settings = Settings(_env_file=dotenv_file)

    assert settings.ai_worker_env == "production"


def test_invalid_environment_is_rejected() -> None:
    with pytest.raises(ValidationError):
        Settings(_env_file=None, ai_worker_env="staging")


def test_settings_errors_do_not_print_supplied_secrets():
    with pytest.raises(ValidationError) as error:
        Settings(
            _env_file=None,
            embedding_enabled=True,
            embedding_openai_api_key="synthetic-sensitive-value",
        )
    assert "synthetic-sensitive-value" not in str(error.value)


def test_offline_preflight_requires_service_keys_and_redacts_errors(monkeypatch, capsys, tmp_path):
    from app.check_config import main

    monkeypatch.chdir(tmp_path)
    monkeypatch.setenv("AI_WORKER_ENV", "development")
    monkeypatch.setenv("KNOWLEDGE_PROCESSING_ENABLED", "true")
    monkeypatch.setenv("SERVICE_AUTH_PUBLIC_KEYS", "{}")
    assert main() == 1
    assert "SERVICE_AUTH_PUBLIC_KEYS" in capsys.readouterr().out
    for key in ("AI_WORKER_ENV", "SERVICE_AUTH_PUBLIC_KEYS"):
        with monkeypatch.context() as invalid:
            invalid.setenv(key, "synthetic-sensitive-value")
            assert main() == 1
            output = capsys.readouterr().out
            assert key in output and "synthetic-sensitive-value" not in output
    monkeypatch.setenv("KNOWLEDGE_PROCESSING_ENABLED", "false")
    assert main() == 0
