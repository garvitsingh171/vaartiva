import json
import logging
import time
from dataclasses import dataclass
from pathlib import Path
from typing import Annotated
from uuid import UUID, uuid4

import jwt
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PublicKey
from cryptography.hazmat.primitives.serialization import load_pem_public_key
from fastapi import Depends, HTTPException, Request
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer

service_bearer = HTTPBearer(auto_error=False, scheme_name="ServiceBearer")
logger = logging.getLogger("vaartiva.security")


def log_denial(event: str, actor_service_id: str | None = None) -> None:
    # The event is deliberately limited to constants and a verified service ID.
    # Never include the token, unverified JWT claims, headers, or request body.
    record: dict[str, str] = {"event": event, "requestId": str(uuid4())}
    if actor_service_id is not None:
        record["actorServiceId"] = actor_service_id
    logger.warning(json.dumps(record, separators=(",", ":")))


@dataclass(frozen=True)
class ServicePrincipal:
    service_id: str
    token_id: str
    capabilities: tuple[str, ...]
    body_sha256: str | None = None
    capture: tuple[UUID, int] | None = None


def load_keys(paths: dict[str, str]) -> dict[str, Ed25519PublicKey]:
    keys = {}
    for kid, path in paths.items():
        if (
            not kid
            or len(kid) > 64
            or not all(c.isascii() and (c.isalnum() or c in "._-") for c in kid)
        ):
            raise ValueError("Invalid service key identifier")
        key = load_pem_public_key(Path(path).read_bytes())
        if not isinstance(key, Ed25519PublicKey):
            raise ValueError("Service verification key must be Ed25519")
        keys[kid] = key
    return keys


def authenticate(
    request: Request,
    credentials: Annotated[HTTPAuthorizationCredentials | None, Depends(service_bearer)],
) -> ServicePrincipal:
    unauthorized = HTTPException(
        status_code=401,
        detail="Invalid service credentials",
        headers={"WWW-Authenticate": "Bearer"},
    )
    if not credentials or len(credentials.credentials) > 8192:
        log_denial("service.authentication.failed")
        raise unauthorized
    token = credentials.credentials
    try:
        header = jwt.get_unverified_header(token)
        if (
            set(header) != {"alg", "typ", "kid"}
            or header["alg"] != "EdDSA"
            or header["typ"] != "vaartiva-service+jwt"
            or not isinstance(header["kid"], str)
        ):
            raise ValueError("invalid header")
        key = request.app.state.service_keys[header["kid"]]
        claims = jwt.decode(
            token,
            key,
            algorithms=["EdDSA"],
            issuer="vaartiva-api",
            audience="vaartiva-ai-worker",
            leeway=5,
            options={
                "require": ["iss", "sub", "aud", "iat", "nbf", "exp", "jti", "purpose", "scope"],
                "strict_aud": True,
            },
        )
        if (
            claims["sub"] != "vaartiva-api"
            or claims["purpose"] != "service-auth"
            or not isinstance(claims["jti"], str)
            or not claims["jti"]
            or len(claims["jti"]) > 128
        ):
            raise ValueError("invalid claims")
        if (
            any(type(claims[name]) is not int for name in ("iat", "nbf", "exp"))
            or not (
                claims["iat"] <= claims["nbf"] < claims["exp"]
                and 0 < claims["exp"] - claims["iat"] <= 60
            )
            or claims["iat"] > time.time() + 5
        ):
            raise ValueError("invalid timestamps")
        scope = claims["scope"]
        if (
            not isinstance(scope, list)
            or any(not isinstance(item, str) for item in scope)
            or len(scope) != len(set(scope))
            or any(
                item
                not in (
                    "internal:connectivity",
                    "knowledge:process",
                    "knowledge:embed",
                    "transcription:manage",
                    "assistant:manage",
                    "agents:execute",
                )
                for item in scope
            )
        ):
            raise ValueError("invalid scope")
    except (jwt.PyJWTError, KeyError, ValueError, TypeError):
        log_denial("service.authentication.failed")
        raise unauthorized from None
    required = (
        "agents:execute"
        if request.url.path in ("/internal/agents/execute", "/internal/agents/cancel")
        else "assistant:manage"
        if request.url.path
        in (
            "/internal/assistant/capabilities",
            "/internal/assistant/start",
            "/internal/assistant/stop",
            "/internal/assistant/cancel",
        )
        else "transcription:manage"
        if request.url.path
        in ("/internal/transcription/capabilities", "/internal/transcription/start")
        else "knowledge:embed"
        if request.url.path == "/internal/knowledge/embed"
        else "knowledge:process"
        if request.url.path == "/internal/knowledge/process"
        else "internal:connectivity"
    )
    if required not in scope:
        log_denial("service.authorization.denied", "vaartiva-api")
        raise HTTPException(status_code=403, detail="Insufficient service capability")
    body_digest = claims.get("bodySha256")
    if (
        required in ("knowledge:process", "knowledge:embed", "agents:execute")
        or required in ("transcription:manage", "assistant:manage")
        and request.method == "POST"
    ) and (
        not isinstance(body_digest, str)
        or len(body_digest) != 64
        or any(c not in "0123456789abcdef" for c in body_digest)
    ):
        raise unauthorized
    capture = None
    if "capture" in claims:
        target = claims["capture"]
        if (
            request.url.path != "/internal/transcription/capabilities"
            or not isinstance(target, dict)
            or set(target) != {"sessionId", "revision"}
            or not isinstance(target["sessionId"], str)
            or type(target["revision"]) is not int
            or not 1 <= target["revision"] <= 2147483647
        ):
            raise unauthorized
        try:
            capture = (UUID(target["sessionId"]), target["revision"])
        except ValueError:
            raise unauthorized from None
    return ServicePrincipal("vaartiva-api", claims["jti"], tuple(scope), body_digest, capture)
