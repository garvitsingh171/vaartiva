"""Invoke one fixed local API test program, never manifest-supplied commands."""

import asyncio
import json
import os
import signal
from pathlib import Path
from urllib.parse import urlparse

ROOT = Path(__file__).resolve().parents[4]


# The expanded confidentiality dataset includes separately migrated action/provider fixtures.
# The 14-suite dataset now includes separately migrated synchronization/artifact fixtures.
# Keep database-backed API suites serial to avoid concurrent fixture migrations competing for
# the CI PostgreSQL service; the whole harness remains bounded to twelve minutes.
async def observe(targets: list[str], *, cancelled: asyncio.Event, timeout: float = 720):
    database = os.environ.get("TEST_DATABASE_URL", "")
    parsed = urlparse(database)
    if (
        parsed.scheme not in {"postgresql", "postgres"}
        or parsed.hostname not in {"127.0.0.1", "localhost", "::1"}
        or not parsed.path.endswith("_test")
    ):
        raise ValueError("Integration requires an explicit isolated loopback _test database")
    env = {
        k: v for k, v in os.environ.items() if k in {"PATH", "UV_CACHE_DIR", "TMPDIR", "SYSTEMROOT"}
    }
    env.update({"TEST_DATABASE_URL": database, "NODE_ENV": "test"})
    # Import acceptance tests use the CI Moto service. Keep its explicit local
    # endpoint while continuing to exclude provider credentials and activation flags.
    storage_endpoint = os.environ.get("OBJECT_STORAGE_ENDPOINT")
    if storage_endpoint:
        storage = urlparse(storage_endpoint)
        if (
            storage.scheme != "http"
            or storage.hostname not in {"127.0.0.1", "localhost", "::1"}
            or storage.username is not None
            or storage.password is not None
            or storage.path not in {"", "/"}
            or storage.query
            or storage.fragment
        ):
            raise ValueError("Integration object storage requires a loopback HTTP endpoint")
        env.update(
            {
                "OBJECT_STORAGE_PROVIDER": "moto",
                "OBJECT_STORAGE_ENDPOINT": storage_endpoint,
                "OBJECT_STORAGE_REGION": "us-east-1",
                "OBJECT_STORAGE_BUCKET": "vaartiva-ci",
                "OBJECT_STORAGE_ACCESS_KEY_ID": "test",
                "OBJECT_STORAGE_SECRET_ACCESS_KEY": "test",
                "OBJECT_STORAGE_FORCE_PATH_STYLE": "true",
            }
        )
    process = await asyncio.create_subprocess_exec(
        "node",
        "apps/api/scripts/evaluate-confidentiality.mjs",
        "--targets",
        ",".join(sorted(set(targets))),
        cwd=ROOT,
        env=env,
        stdout=asyncio.subprocess.PIPE,
        stderr=asyncio.subprocess.PIPE,
        start_new_session=True,
    )
    comm = asyncio.create_task(process.communicate())
    watch = asyncio.create_task(cancelled.wait())
    try:
        done, _ = await asyncio.wait(
            (comm, watch), timeout=timeout, return_when=asyncio.FIRST_COMPLETED
        )
        if comm not in done:
            os.killpg(process.pid, signal.SIGKILL)
            await process.wait()
            raise ValueError("Integration cancelled or timed out")
        stdout, stderr = await comm
        if len(stdout) > 128000 or len(stderr) > 32000:
            raise ValueError("Integration output exceeded bounds")
        # Do not echo child diagnostics: a failing assertion may contain synthetic canaries.
        lines = stdout.decode().splitlines()
        records = [
            line[len("VAARTIVA_EVALUATION=") :]
            for line in lines
            if line.startswith("VAARTIVA_EVALUATION=")
        ]
        if len(records) != 1:
            raise ValueError("Missing actual boundary observations")
        result = json.loads(records[0])
        if not isinstance(result, dict) or set(result) != set(targets):
            raise ValueError("Incomplete integration observations")
        if process.returncode not in {0, 1}:
            raise ValueError("Integration infrastructure error")
        return result
    finally:
        watch.cancel()
        if process.returncode is None:
            os.killpg(process.pid, signal.SIGKILL)
            await process.wait()
        await asyncio.gather(watch, return_exceptions=True)
