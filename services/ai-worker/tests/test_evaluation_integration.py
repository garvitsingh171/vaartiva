"""Integration subprocesses retain local infrastructure and exclude production secrets."""

import asyncio
import json
from unittest.mock import AsyncMock

import pytest

from app.evaluation import integration


@pytest.mark.parametrize("endpoint", [None, "http://127.0.0.1:55433", "http://[::1]:55433/"])
def test_local_storage_endpoint_reaches_boundary_tests_without_provider_secrets(
    monkeypatch, endpoint
):
    monkeypatch.setenv("TEST_DATABASE_URL", "postgresql://test:test@127.0.0.1/isolated_test")
    monkeypatch.setenv("GOOGLE_API_KEY", "synthetic-secret")
    monkeypatch.setenv("ASSISTANT_PROVIDER", "google")
    monkeypatch.setenv("OBJECT_STORAGE_SECRET_ACCESS_KEY", "synthetic-storage-secret")
    if endpoint is None:
        monkeypatch.delenv("OBJECT_STORAGE_ENDPOINT", raising=False)
    else:
        monkeypatch.setenv("OBJECT_STORAGE_ENDPOINT", endpoint)
    observations = {"productivity-connectors": {"status": "PASSED"}}
    output = ("VAARTIVA_EVALUATION=" + json.dumps(observations)).encode()
    child = AsyncMock()
    child.returncode = 0
    child.communicate.return_value = (output, b"")
    spawn = AsyncMock(return_value=child)
    monkeypatch.setattr(integration.asyncio, "create_subprocess_exec", spawn)

    result = asyncio.run(integration.observe(list(observations), cancelled=asyncio.Event()))

    assert result == observations
    env = spawn.call_args.kwargs["env"]
    assert env.get("OBJECT_STORAGE_ENDPOINT") == endpoint
    assert not {"GOOGLE_API_KEY", "ASSISTANT_PROVIDER"} & env.keys()
    if endpoint:
        assert env["OBJECT_STORAGE_PROVIDER"] == "moto"
        assert env["OBJECT_STORAGE_SECRET_ACCESS_KEY"] == "test"
        assert env["OBJECT_STORAGE_ACCESS_KEY_ID"] == "test"
    else:
        assert "OBJECT_STORAGE_SECRET_ACCESS_KEY" not in env
    assert env["TEST_DATABASE_URL"].endswith("/isolated_test")


@pytest.mark.parametrize(
    "endpoint",
    [
        "https://storage.example.test",
        "http://storage.example.test",
        "http://127.0.0.1.example.test",
        "http://user:password@localhost:55433",
        "http://localhost:55433/bucket",
        "http://localhost:55433?secret=value",
        "http://localhost:55433#fragment",
    ],
)
def test_nonlocal_or_credentialed_storage_is_rejected_before_launch(monkeypatch, endpoint):
    monkeypatch.setenv("TEST_DATABASE_URL", "postgresql://test:test@127.0.0.1/isolated_test")
    monkeypatch.setenv("OBJECT_STORAGE_ENDPOINT", endpoint)
    spawn = AsyncMock()
    monkeypatch.setattr(integration.asyncio, "create_subprocess_exec", spawn)

    with pytest.raises(ValueError, match="loopback HTTP endpoint"):
        asyncio.run(integration.observe(["productivity-connectors"], cancelled=asyncio.Event()))

    spawn.assert_not_called()
