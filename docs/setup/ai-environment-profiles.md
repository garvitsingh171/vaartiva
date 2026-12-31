# AI environment profiles

Apply these values to the existing service templates. Existing authentication,
database, SMTP, collaboration and storage configuration comes from
[the environment inventory](../../infra/ENVIRONMENT.md) and
[external services setup](external-services-setup.md). These overlays list the
AI-specific settings and where to put them. Replace angle-bracket values before
validation. Use separate credentials for API, auth, jobs and operators.

## Local development

From the repository root run `bun install --frozen-lockfile` and
`bun run infra:setup` for a new local installation. The setup writes the
canonical `infra/.env`, role URLs and service signing material. Preserve
existing local settings on an established installation. Use this profile for
ordinary meetings and keyword retrieval.

```dotenv
# apps/api/.env
EMBEDDING_ENABLED=false
TRANSCRIPTION_MANAGED_ENABLED=false
ASSISTANT_PROVIDER=disabled
AGENTS_ENABLED=false
FACILITATION_ENABLED=false
MULTI_AGENT_ENABLED=false
CONNECTORS_ENABLED=false
ACTION_EXECUTION_ENABLED=false
AI_WORKER_INTERNAL_URL=http://127.0.0.1:8000
LIVEKIT_DEPLOYMENT_MODE=self_hosted
LIVEKIT_URL=ws://localhost:7880
```

```dotenv
# services/ai-worker/.env
AI_WORKER_ENV=development
EMBEDDING_ENABLED=false
EMBEDDING_OPENAI_API_KEY=
EMBEDDING_OPENAI_PROJECT_ID=
EMBEDDING_OPENAI_REGION=
EMBEDDING_APPROVED_POLICY_VERSION=
EMBEDDING_TIMEOUT_SECONDS=20
TRANSCRIPTION_ENABLED=false
TRANSCRIPTION_MANAGED_ENABLED=false
TRANSCRIPTION_DEEPGRAM_ENDPOINT=wss://api.in.deepgram.com/v1/listen
ASSISTANT_ENABLED=false
ASSISTANT_PROVIDER=disabled
ASSISTANT_VOICE_ENABLED=false
AGENTS_ENABLED=false
FACILITATION_ENABLED=false
KNOWLEDGE_PROCESSING_ENABLED=false
```

The setup owns the local pair of Ed25519 keys and LiveKit credentials. For
host-run services point `SERVICE_AUTH_PRIVATE_KEY_FILE` at the setup-generated
private key, choose its configured `SERVICE_AUTH_KEY_ID`, and set the worker's
`SERVICE_AUTH_PUBLIC_KEYS` to JSON mapping that ID to the matching public key.
For Compose the mounts and internal service origins are injected. Compose
overrides the host URL values with `http://ai-worker:8000` and uses
`http://api:5000` and `ws://livekit:7880` for callbacks from the worker.
Compose scanner address is `clamav:3310`; the host example uses
`127.0.0.1:55436`. Keep the worker file mode 0600 and avoid printing expanded
Compose environment output.

Use `docker compose --env-file infra/.env -f infra/compose.yaml up -d` for
Compose or start the host-run worker from `services/ai-worker`:

```bash
uv sync --locked
uv run --locked python -m app.check_config
uv run --locked uvicorn app.main:create_app --factory --host 127.0.0.1 --port 8000
```

For scanner and extraction checks set the worker
`KNOWLEDGE_PROCESSING_ENABLED=true`, start the private ClamAV service and use
the Compose `knowledge` profile. The development Compose ingester intentionally
disables provider embedding execution. Configure a scoped mock assistant with
the existing `ai:authorize-local` workflow when needed. Use the
[local infrastructure guide](../../infra/README.md) for the exact setup,
migration and synthetic verification sequence.

## Isolated Global evaluation

Use the [provider account acceptance runbook](provider-account-acceptance.md).
The regular API and worker flags remain off for this workflow.

```dotenv
# services/ai-worker/.env.acceptance, operator only
OPENAI_TRIAL_PROJECT_ID=<actual Global project ID>
OPENAI_TRIAL_ASSISTANT_API_KEY=<Responses test key>
OPENAI_TRIAL_EMBEDDING_API_KEY=<Embeddings test key>
OPENAI_TRIAL_SPEECH_API_KEY=<Realtime test key>
```

Set `PROVIDER_TRIAL_DATABASE_URL` in the operator shell to the dedicated
loopback ledger URL. Each fixed fixture uses its own preview hash, authorization,
reservation and expiration. The worker runtime and job scheduler never load the
operator acceptance file.

## Production baseline

Render the [production templates and trust paths](../deployment/production-runbook.md)
before adding providers. Start with process flags off. Require reviewed private
origins that resolve from the containers. API and worker use the same Ed25519
key ID, with only the API and authorized jobs holding the private key.

```dotenv
# /etc/vaartiva/api.env, with API and auth template values
DATABASE_URL=<TLS application-role PostgreSQL URL>
AUTH_DATABASE_URL=<TLS auth-role PostgreSQL URL>
WEB_APP_URL=<approved HTTPS browser origin>
BETTER_AUTH_URL=<same HTTPS browser origin>
BETTER_AUTH_SECRET=<independent auth secret>
COLLABORATION_GRANT_SECRET=<independent collaboration grant secret>
COLLABORATION_CONTROL_URL=<private HTTPS collaboration control origin>
AI_WORKER_INTERNAL_URL=<private HTTPS worker origin>
SERVICE_AUTH_KEY_ID=<ID shared with the worker>
SERVICE_AUTH_PRIVATE_KEY_FILE=/run/secrets/api-signing-key
LIVEKIT_DEPLOYMENT_MODE=self_hosted
LIVEKIT_URL=<reviewed public WSS signaling origin>
LIVEKIT_INTERNAL_URL=<reviewed private WSS signaling origin>
LIVEKIT_API_KEY=<deployed LiveKit key>
LIVEKIT_API_SECRET=<matching LiveKit secret>
TRANSCRIPTION_MANAGED_ENABLED=false
ASSISTANT_PROVIDER=disabled
ASSISTANT_BARGE_IN_ENABLED=false
EMBEDDING_ENABLED=false
AGENTS_ENABLED=false
FACILITATION_ENABLED=false
CONNECTORS_ENABLED=false
ACTION_EXECUTION_ENABLED=false
```

```dotenv
# /etc/vaartiva/worker.env
AI_WORKER_ENV=production
SERVICE_AUTH_PUBLIC_KEYS={"<same API key ID>":"/run/secrets/api-verification-key"}
KNOWLEDGE_PROCESSING_ENABLED=false
KNOWLEDGE_SCANNER_HOST=<private ClamAV host>
KNOWLEDGE_SCANNER_PORT=3310
KNOWLEDGE_MAX_BYTES=10485760
EMBEDDING_ENABLED=false
EMBEDDING_OPENAI_API_KEY=
EMBEDDING_OPENAI_PROJECT_ID=
EMBEDDING_OPENAI_REGION=
EMBEDDING_APPROVED_POLICY_VERSION=
EMBEDDING_TIMEOUT_SECONDS=20
TRANSCRIPTION_ENABLED=false
TRANSCRIPTION_MANAGED_ENABLED=false
TRANSCRIPTION_DEEPGRAM_ENDPOINT=wss://api.in.deepgram.com/v1/listen
TRANSCRIPTION_DEEPGRAM_API_KEY=
ASSISTANT_ENABLED=false
ASSISTANT_PROVIDER=disabled
ASSISTANT_VOICE_ENABLED=false
AGENTS_ENABLED=false
FACILITATION_ENABLED=false
```

For `/etc/vaartiva/knowledge.env`, use the privacy maintenance DB login,
the same signed HTTPS worker settings, the provider-independent storage
variables and `EMBEDDING_ENABLED=false` until approval. Keep the network and
secret settings outside the web release. The web image takes
`API_INTERNAL_URL` and `NEXT_PUBLIC_COLLABORATION_URL` at build time. The
collaboration server gets `COLLABORATION_API_URL` and the matching
`COLLABORATION_GRANT_SECRET` as described in the production runbook.
The root dotenv supplies local tooling and does not turn on provider processing.
Migrations, provider operators, maintenance and LiveKit each retain their
separate credentials.

### Activation overlays

| Setting or group | Service and secrecy | Value source and conditions |
| --- | --- | --- |
| `EMBEDDING_ENABLED` | API, full knowledge job and worker. Non-secret | `false` by default. Match all three after reviewed deployment and workspace grants. |
| `EMBEDDING_OPENAI_API_KEY` | Worker secret | Restricted Embeddings key from the approved project. Use the isolated file for the Global fictional trial key. |
| `EMBEDDING_OPENAI_PROJECT_ID`, `EMBEDDING_OPENAI_REGION`, `EMBEDDING_APPROVED_POLICY_VERSION` | Worker non-secret | Exact output of the embedding operator. Region `us`, `eu` or `global` after review. The worker also matches the signed request and expiry. |
| `EMBEDDING_TIMEOUT_SECONDS` | Worker non-secret | Integer 1–30, default 20. Independent from upstream usage accounting. |
| `TRANSCRIPTION_MANAGED_ENABLED` and `TRANSCRIPTION_ENABLED` | API/worker and worker only respectively. Non-secret | Defaults false. Reviewed managed deployment, workspace grant and participant consent are all required. |
| `TRANSCRIPTION_DEEPGRAM_API_KEY` and endpoint | Worker secret and non-secret | Deepgram project inference key. Fixed India WSS Nova-3 multilingual endpoint. Review entitlement and pricing first. |
| `TRANSCRIPT_PRODUCER_KEY`, `TRANSCRIPT_GRANT_SECRET` | Shared API/worker producer secret and API-only grant secret | Separate secret values. Producer key must match on API and worker. |
| `TRANSCRIPTION_API_URL`, `TRANSCRIPTION_LIVEKIT_URL` | Worker non-secret | Explicit matching HTTPS API and WSS LiveKit in production. Local host examples use `http://127.0.0.1:5000` and `ws://127.0.0.1:7880`. |
| `ASSISTANT_PROVIDER`, `ASSISTANT_ENABLED`, `ASSISTANT_VOICE_ENABLED` | API provider selection and worker provider/runtime flags | Defaults disabled/false/false. Use `openai` with an entitled India project and active deployment. Voice additionally requires Flux and approval. Local mock is restricted to authorized development. |
| `ASSISTANT_OPENAI_DEPLOYMENT_ID`, `ASSISTANT_OPENAI_PROJECT_ID`, `ASSISTANT_OPENAI_MODEL`, `ASSISTANT_OPENAI_API_KEY` | Deployment UUID on API and worker. Project/model on worker. Key on worker only | Existing assistant operator emits the UUID. India project key and exact entitled model must match. Keep flags off while staging. |
| `ASSISTANT_API_URL`, `ASSISTANT_LIVEKIT_URL` | Worker non-secret | HTTPS API and WSS LiveKit in production, matching the approved media deployment. |
| `ASSISTANT_DEEPGRAM_SPEECH_API_KEY`, `ASSISTANT_DEEPGRAM_SPEECH_MODEL` | Worker secret and non-secret | Separately scoped Deepgram Flux TTS key and exact approved India voice. Voice publication and proactive speech have separate grants. |
| `FACILITATION_ENABLED`, `ASSISTANT_BARGE_IN_ENABLED` | API and worker non-secret | Default false. Production deterministic facilitation requires the India assistant revision and reviewed voice. Barge-in uses consented track metadata. Live keyword capture is pending. |
| `KNOWLEDGE_PROCESSING_ENABLED`, `KNOWLEDGE_SCANNER_HOST`, `KNOWLEDGE_SCANNER_PORT`, `KNOWLEDGE_MAX_BYTES` | Worker non-secret. Byte ceiling also on API/job | Enable with private ClamAV and scanned storage activation. Match API/job ceiling and ensure worker capacity meets it. Default byte ceiling is 10 MiB. |
| `OBJECT_STORAGE_*` | API and relevant jobs. Access key and secret are confidential | Use local Moto for developer fixtures and private R2 with a narrow S3 credential for reviewed production. Verify location, bucket CORS, signed URLs, encryption, retention and object lifecycle. |
| `AGENTS_ENABLED`, `MULTI_AGENT_ENABLED`, `CONNECTOR_*_ENABLED`, `ACTION_EXECUTION_ENABLED` | API and relevant jobs, plus specialist flag on worker | Keep disabled for production. Existing authorized development or synthetic connectors have their own scopes and reviews. |
| `MIGRATION_DATABASE_URL`, `EMBEDDING_OPERATOR_DATABASE_URL`, `DEEPGRAM_OPERATOR_DATABASE_URL`, `ASSISTANT_OPERATOR_DATABASE_URL` | Operator shell secrets | Review the linked operator command for each exact identity and TLS requirement. These connections are separate from the restricted service DB roles. |

The environment inventory specifies range limits, historical variables, service
origins and storage settings. The former Google conversational provider value is retired. The legacy EU/US OpenAI Speech variables are
staging fields. The current Global speech acceptance uses a Realtime key in
`.env.acceptance`. [AI provider operations](ai-provider-operations.md)
