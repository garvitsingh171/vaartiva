"""One disposable, resource-limited process per authorized ingestion attempt."""

import base64
import json
import logging
import resource
import sys

from app.knowledge import ProcessingError, process, scan


def main() -> None:
    resource.setrlimit(resource.RLIMIT_AS, (768 * 1024 * 1024, 768 * 1024 * 1024))
    resource.setrlimit(resource.RLIMIT_CPU, (40, 40))
    resource.setrlimit(resource.RLIMIT_FSIZE, (4 * 1024 * 1024, 4 * 1024 * 1024))
    resource.setrlimit(resource.RLIMIT_NOFILE, (32, 32))
    logging.disable(logging.CRITICAL)
    try:
        payload = json.loads(sys.stdin.buffer.read(30_000_001))
        data = base64.b64decode(payload["content"], validate=True)
        if not 1 <= len(data) <= payload["maxBytes"]:
            raise ProcessingError("EXTRACTION_LIMIT")
        scan(data, payload["scannerHost"], payload["scannerPort"], payload["scanTimeout"])
        result = process(
            data, payload["versionId"], payload["sha256"], payload["contentType"], payload["config"]
        )
        output = json.dumps({"result": result}, ensure_ascii=False, separators=(",", ":"))
        if len(output.encode()) > 16_000_000:
            raise ProcessingError("EXTRACTION_LIMIT")
        sys.stdout.write(output)
    except ProcessingError as error:
        sys.stdout.write(json.dumps({"error": error.code}))
    except (MemoryError, RecursionError):
        sys.stdout.write('{"error":"EXTRACTION_LIMIT"}')
    except Exception:
        sys.stdout.write('{"error":"INVALID_FORMAT"}')


if __name__ == "__main__":
    main()
