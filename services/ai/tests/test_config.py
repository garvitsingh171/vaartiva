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
