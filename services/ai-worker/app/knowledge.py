"""Pure, bounded extraction and deterministic source-mapped character chunking.

All offsets are Unicode code points in the exact extracted source blocks.
No model, tokenizer, filesystem path, remote URL, or executable document is used.
"""

import hashlib
import io
import re
import socket
import struct
import zipfile
from pathlib import PurePosixPath

from defusedxml import ElementTree
from pypdf import PdfReader

ALGORITHM = "vaartiva-text-v1"
DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
TYPES = {"text/plain", "text/markdown", "application/pdf", DOCX}
MAX_TEXT = 2_000_000
MAX_BLOCKS = 10_000


class ProcessingError(Exception):
    def __init__(self, code: str):
        self.code = code
        super().__init__(code)


def scan(data: bytes, host: str, port: int, timeout: float) -> None:
    """Clamd INSTREAM; only the exact protocol CLEAN reply is accepted."""
    try:
        with socket.create_connection((host, port), timeout=timeout) as connection:
            connection.settimeout(timeout)
            connection.sendall(b"zINSTREAM\0")
            for offset in range(0, len(data), 65536):
                part = data[offset : offset + 65536]
                connection.sendall(struct.pack("!I", len(part)) + part)
            connection.sendall(b"\0\0\0\0")
            response = bytearray()
            while not response.endswith(b"\0") and len(response) <= 4096:
                piece = connection.recv(1024)
                if not piece:
                    break
                response.extend(piece)
        if bytes(response) == b"stream: OK\0":
            return
        if response.startswith(b"stream: ") and response.endswith(b" FOUND\0"):
            raise ProcessingError("MALWARE")
        raise ProcessingError("SCANNER_INDETERMINATE")
    except TimeoutError:
        raise ProcessingError("SCANNER_TIMEOUT") from None
    except OSError:
        raise ProcessingError("SCANNER_UNAVAILABLE") from None


def extract(data: bytes, media_type: str) -> list[dict]:
    blocks: list[dict] = []
    total = 0

    def append(text: str, page: int | None = None, section: str | None = None) -> None:
        nonlocal total
        total += len(text)
        if total > MAX_TEXT or len(blocks) >= MAX_BLOCKS:
            raise ProcessingError("EXTRACTION_LIMIT")
        if text.strip():
            blocks.append({"index": len(blocks), "text": text, "page": page, "section": section})

    try:
        if media_type in ("text/plain", "text/markdown"):
            if data.startswith((b"%PDF-", b"PK\x03\x04", b"MZ", b"\x7fELF")):
                raise ProcessingError("INVALID_FORMAT")
            text = data.decode("utf-8-sig", errors="strict")
            if "\0" in text:
                raise ProcessingError("INVALID_FORMAT")
            section = None
            fenced = False
            current: list[str] = []
            for line in text.splitlines(keepends=True):
                if media_type == "text/markdown" and line.lstrip().startswith(("```", "~~~")):
                    fenced = not fenced
                heading = (
                    media_type == "text/markdown" and not fenced and re.match(r"^#{1,6} ", line)
                )
                if heading:
                    append("".join(current), section=section)
                    current = []
                    section = line.strip()[:200]
                if not fenced and not line.strip():
                    append("".join(current), section=section)
                    current = []
                else:
                    current.append(line)
            append("".join(current), section=section)
        elif media_type == "application/pdf":
            if not data.startswith(b"%PDF-") or b"%%EOF" not in data[-1024:]:
                raise ProcessingError("INVALID_FORMAT")
            reader = PdfReader(io.BytesIO(data), strict=True)
            if reader.is_encrypted:
                raise ProcessingError("ENCRYPTED_FILE")
            if len(reader.pages) > 1000:
                raise ProcessingError("EXTRACTION_LIMIT")
            # Parsers run under process memory/CPU limits; reject active content.
            root = reader.trailer["/Root"]
            if any(key in root for key in ("/OpenAction", "/AA", "/AcroForm")):
                raise ProcessingError("INVALID_FORMAT")
            names = root.get("/Names", {})
            if names and any(key in names for key in ("/JavaScript", "/EmbeddedFiles")):
                raise ProcessingError("INVALID_FORMAT")
            for number, page in enumerate(reader.pages, 1):
                append(page.extract_text() or "", page=number)
        elif media_type == DOCX:
            if not data.startswith(b"PK\x03\x04"):
                raise ProcessingError("INVALID_FORMAT")
            with zipfile.ZipFile(io.BytesIO(data)) as archive:
                infos = archive.infolist()
                if len(infos) > 1000 or len({i.filename for i in infos}) != len(infos):
                    raise ProcessingError("EXTRACTION_LIMIT")
                expanded = 0
                for info in infos:
                    path = PurePosixPath(info.filename)
                    expanded += info.file_size
                    if info.flag_bits & 1:
                        raise ProcessingError("ENCRYPTED_FILE")
                    if (
                        path.is_absolute()
                        or ".." in path.parts
                        or "\\" in info.filename
                        or len(path.parts) > 8
                        or info.file_size > 8_000_000
                        or expanded > 32_000_000
                        or info.file_size > max(1, info.compress_size) * 100
                    ):
                        raise ProcessingError("EXTRACTION_LIMIT")
                    lower = info.filename.lower()
                    if any(term in lower for term in ("vbaproject", "embeddings/", "activex/")):
                        raise ProcessingError("INVALID_FORMAT")
                    if lower.endswith(".rels"):
                        relationships = ElementTree.fromstring(archive.read(info))
                        if any(r.get("TargetMode") == "External" for r in relationships):
                            raise ProcessingError("INVALID_FORMAT")
                if (
                    "[Content_Types].xml" not in archive.namelist()
                    or "word/document.xml" not in archive.namelist()
                ):
                    raise ProcessingError("INVALID_FORMAT")
                root = ElementTree.fromstring(archive.read("word/document.xml"))
                namespace = "{http://schemas.openxmlformats.org/wordprocessingml/2006/main}"
                section = None
                for paragraph in root.iter(namespace + "p"):
                    text = "".join(
                        (node.text or "")
                        if node.tag == namespace + "t"
                        else "\t"
                        if node.tag == namespace + "tab"
                        else "\n"
                        for node in paragraph.iter()
                        if node.tag in {namespace + "t", namespace + "tab", namespace + "br"}
                    )
                    style = paragraph.find("./" + namespace + "pPr/" + namespace + "pStyle")
                    if style is not None and style.get(namespace + "val", "").lower().startswith(
                        "heading"
                    ):
                        section = text[:200]
                    append(text, section=section)
        else:
            raise ProcessingError("UNSUPPORTED_FORMAT")
    except ProcessingError:
        raise
    except Exception:
        # Parser exceptions may contain document data, paths or object values.
        raise ProcessingError("INVALID_FORMAT") from None
    if not blocks:
        raise ProcessingError("EMPTY_DOCUMENT")
    return blocks


def normalize(text: str) -> tuple[str, list[tuple[int, int]]]:
    """Preserve Unicode, case, punctuation and formatting; canonicalize CR/LF only.

    Do not fold Unicode into a different coordinate system. A source map tracks
    CRLF collapsing and removal of unsafe C0 controls, without changing meaning.
    """
    output: list[str] = []
    mapping: list[tuple[int, int]] = []
    index = 0
    while index < len(text):
        char = text[index]
        end = index + 1
        if char == "\r":
            if end < len(text) and text[end] == "\n":
                end += 1
            char = "\n"
        if char in "\t\n" or ord(char) >= 32 and ord(char) != 127:
            output.append(char)
            mapping.append((index, end))
        index = end
    return "".join(output), mapping


def chunk(blocks: list[dict], config: dict) -> list[dict]:
    target, maximum, overlap = (config[k] for k in ("targetChars", "maxChars", "overlapChars"))
    if (
        config.get("algorithm") != ALGORITHM
        or any(type(v) is not int for v in (target, maximum, overlap))
        or not 64 <= target <= maximum <= 10000
        or not 0 <= overlap < target
    ):
        raise ProcessingError("INVALID_RESULT")
    chunks: list[dict] = []
    parts: list[str] = []
    spans: list[dict] = []
    size = 0
    previous_section = None
    previous_page = None

    def flush() -> None:
        nonlocal size
        text = "\n\n".join(parts)
        if text.strip():
            chunks.append(
                {
                    "index": len(chunks),
                    "text": text,
                    "contentHash": hashlib.sha256(text.encode()).hexdigest(),
                    "spans": list(spans),
                }
            )
        parts.clear()
        spans.clear()
        size = 0
        if len(chunks) > 10000:
            raise ProcessingError("EXTRACTION_LIMIT")

    for block in blocks:
        text, mapping = normalize(block["text"])
        if not text.strip():
            continue
        if parts and (block["section"] != previous_section or block["page"] != previous_page):
            flush()
        previous_section, previous_page = block["section"], block["page"]
        if len(text) <= maximum:
            if parts and (size + 2 + len(text) > maximum or size >= target):
                flush()
            parts.append(text)
            spans.append({"block": block["index"], "start": mapping[0][0], "end": mapping[-1][1]})
            size += len(text) + (2 if len(parts) > 1 else 0)
            continue
        flush()
        start = 0
        while start < len(text):
            end = min(len(text), start + maximum)
            if end < len(text):
                boundary = max(
                    text.rfind("\n", start + target, end), text.rfind(" ", start + target, end)
                )
                if boundary > start + overlap:
                    end = boundary + 1
            piece = text[start:end]
            if piece.strip():
                parts.append(piece)
                spans.append(
                    {
                        "block": block["index"],
                        "start": mapping[start][0],
                        "end": mapping[end - 1][1],
                    }
                )
                flush()
            if end == len(text):
                break
            start = end - overlap
    flush()
    if not chunks:
        raise ProcessingError("EMPTY_DOCUMENT")
    return chunks


def process(data: bytes, version_id: str, sha256: str, media_type: str, config: dict) -> dict:
    if hashlib.sha256(data).hexdigest() != sha256:
        raise ProcessingError("INVALID_FORMAT")
    blocks = extract(data, media_type)
    return {
        "versionId": version_id,
        "sha256": sha256,
        "algorithm": ALGORITHM,
        "detectedType": media_type,
        "blocks": blocks,
        "chunks": chunk(blocks, config),
    }
