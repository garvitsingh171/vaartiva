import hashlib
import io
import socket
import struct
import threading
import time
import zipfile
from unittest.mock import patch

import pytest

from app.knowledge import ALGORITHM, DOCX, ProcessingError, chunk, extract, normalize, process, scan

CONFIG = {"algorithm": ALGORITHM, "maxChars": 128, "overlapChars": 16, "targetChars": 96}


@pytest.mark.parametrize(
    "text",
    [
        "English punctuation 123!",
        "हिन्दी परीक्षण।",
        "English और हिन्दी 😀",
        "e\u0301 café",
        "\tcode\r\n  x = 3\rnext",
        "# Heading\n\nBody",
    ],
)
def test_deterministic_multilingual_source_coordinates(text):
    data = text.encode()
    result = process(data, "version", hashlib.sha256(data).hexdigest(), "text/markdown", CONFIG)
    assert result == process(
        data, "version", hashlib.sha256(data).hexdigest(), "text/markdown", CONFIG
    )
    for item in result["chunks"]:
        assert 0 < len(item["text"]) <= CONFIG["maxChars"]
        assert hashlib.sha256(item["text"].encode()).hexdigest() == item["contentHash"]
        sources = [
            result["blocks"][s["block"]]["text"][s["start"] : s["end"]] for s in item["spans"]
        ]
        assert "\n\n".join(normalize(s)[0] for s in sources) == item["text"]


def test_long_blocks_overlap_order_pages_and_changed_configuration():
    blocks = [
        {"index": i, "text": "abcdefghij " * 100, "page": i + 1, "section": None} for i in range(2)
    ]
    chunks = chunk(blocks, CONFIG)
    assert [c["index"] for c in chunks] == list(range(len(chunks)))
    assert all(len(c["text"]) <= 128 and c["text"].strip() for c in chunks)
    assert all(len({blocks[s["block"]]["page"] for s in c["spans"]}) == 1 for c in chunks)
    first, second = (c["spans"][0] for c in chunks[:2])
    assert first["end"] - second["start"] == CONFIG["overlapChars"]
    assert chunks != chunk(blocks, {**CONFIG, "overlapChars": 0})
    with pytest.raises(ProcessingError):
        chunk(blocks, {**CONFIG, "overlapChars": 96})


def test_heading_and_code_whitespace_preserved():
    blocks = extract(b"# First\n\nbody\n\n# Second\n\n```python\n\n  x = 1\n```", "text/markdown")
    assert blocks[0]["section"] == "# First"
    assert blocks[-1]["section"] == "# Second"
    assert "\n\n  x = 1" in blocks[-1]["text"]
    assert len(chunk(blocks, CONFIG)) >= 2


@pytest.mark.parametrize(
    "data,media,code",
    [
        (b"", "text/plain", "EMPTY_DOCUMENT"),
        (b" \n\t", "text/plain", "EMPTY_DOCUMENT"),
        (b"\0binary", "text/plain", "INVALID_FORMAT"),
        (b"\xff", "text/plain", "INVALID_FORMAT"),
        (b"MZexecutable", "text/plain", "INVALID_FORMAT"),
        (b"%PDF-fake", "text/plain", "INVALID_FORMAT"),
        (b"not pdf", "application/pdf", "INVALID_FORMAT"),
        (b"%PDF-1.7\nbroken\n%%EOF", "application/pdf", "INVALID_FORMAT"),
        (b"x", "application/zip", "UNSUPPORTED_FORMAT"),
        (b"x" * 2_000_001, "text/plain", "EXTRACTION_LIMIT"),
    ],
)
def test_invalid_and_oversized_formats(data, media, code):
    with pytest.raises(ProcessingError) as error:
        extract(data, media)
    assert error.value.code == code


def make_docx(entries):
    output = io.BytesIO()
    with zipfile.ZipFile(output, "w", zipfile.ZIP_DEFLATED) as archive:
        archive.writestr("[Content_Types].xml", "<Types/>")
        archive.writestr(
            "word/document.xml",
            (
                '<w:document xmlns:w="http://schemas.openxmlformats.org/'
                'wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>hello हिन्दी'
                "</w:t></w:r></w:p></w:body></w:document>"
            ),
        )
        for name, content in entries:
            archive.writestr(name, content)
    return output.getvalue()


def test_docx_structure_and_no_fabricated_pages():
    blocks = extract(make_docx([]), DOCX)
    assert blocks[0]["text"] == "hello हिन्दी"
    assert blocks[0]["page"] is None


@pytest.mark.parametrize(
    "entries",
    [
        [("../outside", "bad")],
        [("word/embeddings/active.bin", "bad")],
        [("word/vbaProject.bin", "bad")],
        [("word/bomb", "0" * 1_000_000)],
        [
            (
                "word/_rels/document.xml.rels",
                '<Relationships><Relationship TargetMode="External" Target="https://example.test"/></Relationships>',
            )
        ],
        [
            (
                "word/_rels/document.xml.rels",
                '<!DOCTYPE a [<!ENTITY x SYSTEM "file:///etc/passwd">]><a>&x;</a>',
            )
        ],
    ],
)
def test_unsafe_docx_rejected(entries):
    with pytest.raises(ProcessingError):
        extract(make_docx(entries), DOCX)


def test_pdf_pages_and_encryption():
    from pypdf import PdfWriter

    writer = PdfWriter()
    writer.add_blank_page(width=100, height=100)
    writer.encrypt("password")
    output = io.BytesIO()
    writer.write(output)
    with pytest.raises(ProcessingError) as error:
        extract(output.getvalue(), "application/pdf")
    assert error.value.code == "ENCRYPTED_FILE"


def scanner_server(reply, delay=0):
    listener = socket.socket()
    listener.bind(("127.0.0.1", 0))
    listener.listen(1)
    port = listener.getsockname()[1]

    def serve():
        with listener:
            connection, _ = listener.accept()
            with connection:

                def read(count):
                    value = b""
                    while len(value) < count:
                        value += connection.recv(count - len(value))
                    return value

                assert read(10) == b"zINSTREAM\0"
                data = b""
                while True:
                    size = struct.unpack("!I", read(4))[0]
                    if not size:
                        break
                    data += read(size)
                assert data == b"test-bytes"
                time.sleep(delay)
                connection.sendall(reply)

    thread = threading.Thread(target=serve, daemon=True)
    thread.start()
    return port, thread


@pytest.mark.parametrize(
    "reply,code",
    [
        (b"stream: OK\0", None),
        (b"stream: Eicar-Test-Signature FOUND\0", "MALWARE"),
        (b"stream: ERROR\0", "SCANNER_INDETERMINATE"),
        (b"stream: OK", "SCANNER_INDETERMINATE"),
    ],
)
def test_real_socket_scanner_contract(reply, code):
    port, thread = scanner_server(reply)
    if code:
        with pytest.raises(ProcessingError) as error:
            scan(b"test-bytes", "127.0.0.1", port, 1)
        assert error.value.code == code
    else:
        scan(b"test-bytes", "127.0.0.1", port, 1)
    thread.join(timeout=2)


def test_scanner_outage_and_timeout_fail_closed():
    with patch("socket.create_connection", side_effect=ConnectionRefusedError):
        with pytest.raises(ProcessingError) as error:
            scan(b"x", "localhost", 1, 1)
        assert error.value.code == "SCANNER_UNAVAILABLE"
    with patch("socket.create_connection", side_effect=TimeoutError):
        with pytest.raises(ProcessingError) as error:
            scan(b"x", "localhost", 1, 1)
        assert error.value.code == "SCANNER_TIMEOUT"


def test_pdf_extracts_real_page_provenance():
    from pypdf import PdfWriter
    from pypdf.generic import DecodedStreamObject, DictionaryObject, NameObject

    writer = PdfWriter()
    for _ in range(2):
        page = writer.add_blank_page(width=100, height=100)
        font = DictionaryObject(
            {
                NameObject("/Type"): NameObject("/Font"),
                NameObject("/Subtype"): NameObject("/Type1"),
                NameObject("/BaseFont"): NameObject("/Helvetica"),
            }
        )
        page[NameObject("/Resources")] = DictionaryObject(
            {NameObject("/Font"): DictionaryObject({NameObject("/F1"): font})}
        )
        stream = DecodedStreamObject()
        stream.set_data(b"BT /F1 12 Tf 10 20 Td (Hello evidence) Tj ET")
        page[NameObject("/Contents")] = stream
    output = io.BytesIO()
    writer.write(output)
    blocks = extract(output.getvalue(), "application/pdf")
    assert [b["page"] for b in blocks] == [1, 2]
    assert all("Hello evidence" in b["text"] for b in blocks)
    assert len(chunk(blocks, CONFIG)) == 2
