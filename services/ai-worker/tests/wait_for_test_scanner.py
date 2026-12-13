"""CI-only real-engine readiness and EICAR check; never a production scanner."""

import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from app.knowledge import ProcessingError, scan  # noqa: E402

for attempt in range(30):
    try:
        scan(b"Clean fixture", "127.0.0.1", 55446, 1)
        break
    except ProcessingError:
        if attempt == 29:
            raise
        time.sleep(1)
eicar = b"X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*"
try:
    scan(eicar, "127.0.0.1", 55446, 2)
except ProcessingError as error:
    if error.code != "MALWARE":
        raise
else:
    raise RuntimeError("EICAR fixture was not detected")
print("Real ClamAV engine accepted clean fixture and rejected safe EICAR fixture.")
