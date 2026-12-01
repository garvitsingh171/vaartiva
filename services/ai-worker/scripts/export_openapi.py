"""Export the FastAPI app's actual OpenAPI contract without starting a server."""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

AI_WORKER_DIR = Path(__file__).resolve().parents[1]
REPOSITORY_ROOT = AI_WORKER_DIR.parent.parent
SPEC_PATH = REPOSITORY_ROOT / "packages" / "contracts" / "openapi" / "ai-worker.json"

if str(AI_WORKER_DIR) not in sys.path:
    sys.path.insert(0, str(AI_WORKER_DIR))

from app.config import Settings  # noqa: E402
from app.main import create_app  # noqa: E402


def generate_openapi_document() -> dict[str, object]:
    """Build the real app schema with isolated, explicit settings."""
    app = create_app(Settings(_env_file=None, ai_worker_env="test"))
    return app.openapi()


def serialize_openapi_document(document: dict[str, object]) -> bytes:
    """Return stable UTF-8 JSON with sorted keys and one trailing newline."""
    return (json.dumps(document, ensure_ascii=False, indent=2, sort_keys=True) + "\n").encode(
        "utf-8"
    )


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--check",
        action="store_true",
        help="fail if the committed OpenAPI document differs from the generated app schema",
    )
    arguments = parser.parse_args()
    generated = serialize_openapi_document(generate_openapi_document())

    if arguments.check:
        try:
            committed = SPEC_PATH.read_bytes()
        except FileNotFoundError:
            print(f"Missing generated OpenAPI document: {SPEC_PATH}", file=sys.stderr)
            return 1
        if committed != generated:
            print(
                "The committed AI worker OpenAPI document is stale. "
                "Run `uv run --locked python scripts/export_openapi.py` from services/ai-worker.",
                file=sys.stderr,
            )
            return 1
        print("AI worker OpenAPI document is current.")
        return 0

    SPEC_PATH.parent.mkdir(parents=True, exist_ok=True)
    SPEC_PATH.write_bytes(generated)
    print(f"Wrote {SPEC_PATH.relative_to(REPOSITORY_ROOT)}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
