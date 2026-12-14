"""Actual TLS/WebSocket protocol against a local synthetic Deepgram peer."""

import asyncio
import json
import ssl
from datetime import UTC, datetime, timedelta

import pytest
from cryptography import x509
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import rsa
from cryptography.x509.oid import NameOID
from websockets.asyncio import client, server
from websockets.datastructures import Headers
from websockets.http11 import Response

from app.transcription import SessionFailure
from app.transcription_deepgram import DeepgramProvider


def contexts(tmp_path):
    key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    name = x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, "api.in.deepgram.com")])
    now = datetime.now(UTC)
    certificate = (
        x509.CertificateBuilder()
        .subject_name(name)
        .issuer_name(name)
        .public_key(key.public_key())
        .serial_number(x509.random_serial_number())
        .not_valid_before(now - timedelta(minutes=1))
        .not_valid_after(now + timedelta(minutes=10))
        .add_extension(x509.SubjectAlternativeName([x509.DNSName("api.in.deepgram.com")]), False)
        .sign(key, hashes.SHA256())
    )
    cert_file, key_file = tmp_path / "synthetic.pem", tmp_path / "synthetic-key.pem"
    cert_file.write_bytes(certificate.public_bytes(serialization.Encoding.PEM))
    key_file.write_bytes(
        key.private_bytes(
            serialization.Encoding.PEM,
            serialization.PrivateFormat.PKCS8,
            serialization.NoEncryption(),
        )
    )
    key_file.chmod(0o600)
    remote = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    remote.load_cert_chain(cert_file, key_file)
    local = ssl.create_default_context(cafile=str(cert_file))
    return remote, local


def local_route(monkeypatch, port, context):
    connect = client.connect
    attempted = []

    class LocalConnect(connect):
        def __init__(self, uri, **kwargs):
            attempted.append(uri)
            # Only tests route the approved hostname to a synthetic loopback TLS
            # peer. Certificate hostname verification remains enabled.
            kwargs.update(host="127.0.0.1", port=port, ssl=context)
            super().__init__(uri, **kwargs)

    monkeypatch.setattr(client, "connect", LocalConnect)
    return attempted


def test_real_tls_websocket_stream_finalizes_and_preserves_duplicate_identity(
    tmp_path, monkeypatch
):
    async def scenario():
        remote, local = contexts(tmp_path)
        received = []

        async def peer(socket):
            assert socket.request.headers["Authorization"] == "Token synthetic-private-key"
            assert "mip_opt_out=true" in socket.request.path
            async for message in socket:
                received.append(message)
                if isinstance(message, bytes):
                    payload = {
                        "type": "Results",
                        "channel_index": [0, 1],
                        "is_final": True,
                        "start": 0,
                        "duration": 0.02,
                        "channel": {
                            "alternatives": [
                                {
                                    "transcript": "Synthetic नमस्ते",
                                    "confidence": 0.9,
                                    "languages": ["hi", "en"],
                                }
                            ]
                        },
                    }
                    await socket.send(json.dumps(payload | {"is_final": False}))
                    await socket.send(json.dumps(payload))
                    await socket.send(json.dumps(payload))
                elif json.loads(message)["type"] == "CloseStream":
                    await socket.send('{"type":"Metadata"}')
                    await socket.close()

        async with server.serve(peer, "127.0.0.1", 0, ssl=remote) as listener:
            attempted = local_route(monkeypatch, listener.sockets[0].getsockname()[1], local)
            stream = await DeepgramProvider("synthetic-private-key", timeout=2).open(
                sample_rate=16000, channels=1
            )
            try:
                await stream.send(bytes(640))
                await stream.finish()
                values = [result async for result in stream.results()]
                assert len(values) == 3 and not values[0].final
                assert values[1].event_id == values[2].event_id
                assert values[1].confidence == 0.9
                assert len(attempted) == 1 and attempted[0].startswith("wss://api.in.deepgram.com/")
            finally:
                await stream.aclose()
        assert received == [bytes(640), '{"type":"CloseStream"}']

    asyncio.run(scenario())


def test_real_handshake_redirect_never_falls_back_to_another_region(tmp_path, monkeypatch):
    async def scenario():
        remote, local = contexts(tmp_path)

        def redirect(_connection, _request):
            return Response(
                302, "Found", Headers({"Location": "wss://api.deepgram.com/v1/listen"}), b""
            )

        async def peer(_socket):
            raise AssertionError("A redirect cannot open a provider stream")

        async with server.serve(
            peer, "127.0.0.1", 0, ssl=remote, process_request=redirect
        ) as listener:
            attempted = local_route(monkeypatch, listener.sockets[0].getsockname()[1], local)
            with pytest.raises(SessionFailure):
                await DeepgramProvider("synthetic-private-key", timeout=2).open(
                    sample_rate=16000, channels=1
                )
            assert len(attempted) == 1
            assert attempted[0].startswith("wss://api.in.deepgram.com/")

    asyncio.run(scenario())
