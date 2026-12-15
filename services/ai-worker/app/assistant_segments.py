"""Stable code-point offsets; sentence boundaries and bounded text backpressure."""

import re


def segment_ends(text: str, start: int, *, final: bool = False) -> list[int]:
    ends = []
    while start < len(text):
        pending = text[start:]
        boundary = re.search(r"[.!?।](?=\s)", pending[:1000])
        if boundary:
            end = start + boundary.end()
            while end < len(text) and text[end].isspace() and end - start < 1000:
                end += 1
        elif len(pending) >= 1000:
            split = pending.rfind(" ", 0, 1000)
            end = start + (split + 1 if split >= 200 else 1000)
        elif final:
            end = len(text)
        else:
            break
        ends.append(end)
        start = end
    return ends
