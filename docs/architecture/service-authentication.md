# Internal service authentication

The API can call the AI worker's read-only `GET /internal/connectivity`. The API signs with its
own Ed25519 private key and the worker verifies configured public keys. Only issuer and subject
`vaartiva-api`, audience `vaartiva-ai-worker`, purpose `service-auth`, type
`vaartiva-service+jwt`, algorithm `EdDSA`, and capability `internal:connectivity` are accepted.
Tokens include `kid`, `iat`, `nbf`, `exp`, and a unique `jti`; lifetime is 60 seconds with five
seconds clock tolerance. They contain no user identity or business data. The worker rejects
unknown keys, untrusted header parameters, malformed tokens and unsupported scopes. Tokens are
bearer credentials: TLS and short lifetime reduce exposure but do not prevent replay within the
validity window. `jti` alone is not replay protection.

The connectivity capability is not a registered or guest session,
workspace membership, human approval, or a document collaboration grant. Other task operations
must enforce user authorization, tenant scope, consent, and any required human approval independently.

## Local setup

From the repository root, generate a new key pair in a protected directory, without overwriting
existing files:

```bash
mkdir -m 700 /tmp/vaartiva-service-keys
umask 077
openssl genpkey -algorithm ED25519 -out /tmp/vaartiva-service-keys/api-private.pem
openssl pkey -in /tmp/vaartiva-service-keys/api-private.pem -pubout -out /tmp/vaartiva-service-keys/api-public.pem
```

Start the worker in one terminal:

```bash
cd services/ai-worker
uv sync --locked
SERVICE_AUTH_PUBLIC_KEYS='{"api-v1":"/tmp/vaartiva-service-keys/api-public.pem"}' uv run --locked uvicorn app.main:create_app --factory --host 127.0.0.1 --port 8000
```

From the repository root in another terminal:

```bash
curl http://127.0.0.1:8000/health
curl -i http://127.0.0.1:8000/internal/connectivity
AI_WORKER_INTERNAL_URL=http://127.0.0.1:8000 SERVICE_AUTH_KEY_ID=api-v1 SERVICE_AUTH_PRIVATE_KEY_FILE=/tmp/vaartiva-service-keys/api-private.pem node --import ./apps/api/node_modules/tsx/dist/loader.mjs apps/api/scripts/smoke-ai-worker.ts
```

The unauthenticated request returns 401. The smoke command prints only a success or failure message.
The connectivity check requires neither PostgreSQL nor AI, storage, email or media credentials.

## Deployment and rotation

Use secret mounts or a secret manager for the API private key; mount only public verification keys
in the worker. Never bake private keys into images or send them to browsers. Configure the API URL
as HTTPS in production, synchronize clocks, and restrict network access as defense in depth. Worker
production startup requires at least one valid public key. Configuration is a JSON map of key IDs
to PEM public-key paths in `SERVICE_AUTH_PUBLIC_KEYS`. To rotate, distribute a second public key,
add its ID to the worker map and restart the worker, switch the API to the new private key and ID,
wait for old tokens to expire (including clock tolerance), then remove the old public key. For a
compromised key, remove trust immediately and restart receivers. The API smoke client requires
`AI_WORKER_INTERNAL_URL`, `SERVICE_AUTH_KEY_ID`, and `SERVICE_AUTH_PRIVATE_KEY_FILE`. Network,
invalid response, and authentication failures are sanitized and credentials are not logged.

## Knowledge processing capability

`POST /internal/knowledge/process` requires `knowledge:process`, with a SHA-256
`bodySha256` claim binding the exact bounded job body to the API's Ed25519 token.
Connectivity grants cannot process documents, and processing grants cannot call
connectivity. The job contains an immutable version UUID, verified SHA, declared
format, base64 bytes and versioned pipeline configuration. No arbitrary object URL,
key, filesystem path, tenant authority or ACL is accepted. Pure processing may be
replayed safely; authoritative publication requires the current database job lease.
The Python worker has no API signing key, storage credential or database identity.
See [knowledge processing](./knowledge.md) for limits and deployment requirements.

## Transcription control and callbacks (VRT-101–105)

`transcription:manage` is a separate API-to-worker capability for authenticated
provider/transport availability and body-hash-bound start commands. Connectivity
and knowledge tokens cannot start transcription. Same session/request-revision
replays are idempotent; a newer request fences the older supervisor.

Worker-to-API capture callbacks use the already established transcript producer
service key AND a distinct 90-second `vaartiva-transcription-capture` audience JWT.
The grant binds the actual effective host/auth session, workspace, meeting, media
session and request revision. The API rechecks that authority on operations and
renewal, and checks participant consent/track ownership for one-second stream
leases. Neither service credentials nor a database FK grant participant consent.
Capture grants cannot call the separate knowledge-indexing ingress. No API private
signing key, database credential, user session cookie or grant secret is shared
with the worker. The Deepgram adapter is approved for implementation; production
speech remains disabled pending explicit activation authorization.
See [the full contract and remaining rollout gates](./transcription-pipeline.md).
