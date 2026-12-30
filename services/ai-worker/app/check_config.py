"""Offline deployment preflight. Never print settings, paths, keys, or exception text."""

import json

from pydantic import ValidationError
from pydantic_settings import SettingsError

from app.config import Settings
from app.main import create_app


def configuration_issues() -> list[str]:
    try:
        settings = Settings()
    except ValidationError as error:
        return sorted(
            {
                str(item["loc"][0]).upper()
                if item["loc"] and item["loc"][0] in Settings.model_fields
                else "provider or feature settings"
                for item in error.errors(include_input=False, include_context=False)
            }
        )
    except SettingsError:
        return ["environment or SERVICE_AUTH_PUBLIC_KEYS JSON"]
    try:
        # Use startup's actual key, SDK and activation checks. No lifespan or provider I/O.
        create_app(settings)
    except (OSError, TypeError, ValueError, ImportError):
        return ["SERVICE_AUTH_PUBLIC_KEYS or enabled runtime dependencies"]
    if (
        settings.knowledge_processing_enabled
        or settings.transcription_enabled
        or settings.embedding_enabled
        or settings.assistant_enabled
        or settings.agents_enabled
    ) and not settings.service_auth_public_keys:
        return ["SERVICE_AUTH_PUBLIC_KEYS"]
    return []


def main() -> int:
    try:
        issues = configuration_issues()
    except Exception:
        issues = ["worker configuration"]
    print(json.dumps({"event": "worker.configuration", "valid": not issues, "issues": issues}))
    return int(bool(issues))


if __name__ == "__main__":
    raise SystemExit(main())
