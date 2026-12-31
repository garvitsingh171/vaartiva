# Environment reference

See [deployment validation](../docs/setup/environment-variables.md) for service ownership and
offline checks, and [external setup](../docs/setup/external-services-setup.md) for credentials,
scopes, billing and approval-dependent smoke tests.

Workspace **AI & Intelligence** settings now manage eligible preferences without policy SQL.
See the [governance setup and boundaries](../docs/architecture/workspace-ai-governance.md#safe-local-setup).
Local synthetic self-service requires the explicit authorization marker in infrastructure,
API and worker configuration, an operator-selected synthetic retention limit, and authenticated
worker availability. Defaults remain disabled. Provider credentials are optional in basic meeting mode.

| Setting                              | Owned files                                              | Default and scope                                                                                                                                    |
| ------------------------------------ | -------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| `AI_LOCAL_SYNTHETIC_AUTHORIZATION`   | `infra/.env`, `apps/api/.env`, `services/ai-worker/.env` | `disabled`; explicit `local-synthetic-only` permits eligible synthetic self-service only in development with mock selected.                          |
| `AI_LOCAL_SYNTHETIC_MAX_AGE_SECONDS` | `infra/.env`                                             | Unset; explicit 60–86400 second synthetic ceiling required when authorizing local deployment eligibility.                                            |
| `ASSISTANT_PROVIDER`                 | The same three files                                     | `disabled`; the explicit local authorization CLI checks `mock` before provisioning synthetic eligibility. This authorizes synthetic processing only. |

`db-init` applies schema migrations only. Setting these flags does not create or
revoke the deployment grant on startup. Run the existing
`bun run --cwd apps/api ai:authorize-local` operator command only after explicit
authorization and target/configuration review; revocation and tighter ceilings can
also restrict existing synthetic workspace policies.

This file and [the local guide](README.md) describe the same canonical stack. Templates below are safe examples, **not existing secrets**. Run `bun run infra:setup` to generate ignored files without copying placeholders over credentials. Existing secret files are backed up privately before updates. No external credential is necessary for the default stack. All optional processing/connector flags remain disabled on new setup.

`AUTH_TRUSTED_PROXY_IP` is an optional API-only setting for a dedicated, private, header-overwriting auth proxy. Omit by default. It accepts a single specific IP address. Follow the [trusted ingress procedure](../docs/deployment/production-runbook.md#trusted-auth-ingress) before enabling it. No account or billing is required.

## Files and precedence

| Exact file                    | Owner and use                                                                                                                                                    |
| ----------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `.env`                        | Compose discovery only: COMPOSE_FILE and COMPOSE_ENV_FILES.                                                                                                      |
| `infra/.env`                  | Compose interpolation secrets, host Prisma/test URLs and complete local runtime groups for database integration tests. Source of synchronized local credentials. |
| `apps/api/.env`               | Host API settings and optional external credentials. Compose loads this, then explicitly overrides Docker routing/local infrastructure settings.                 |
| `apps/web/.env.local`         | Host Next.js server proxy and public collaboration origin. Compose explicitly supplies the two supported settings.                                               |
| `services/ai-worker/.env`     | Python Settings and optional processing settings. Compose overrides local service routing only.                                                                  |
| `services/collaboration/.env` | Host scoped API-backed collaboration. Compose explicitly supplies equivalent internal routing and shared secret.                                                 |

Environment variables already supplied by a shell/process take precedence over Node dotenv loading. Compose `environment` takes precedence over service `env_file`; root `.env` selects `infra/.env` for interpolation. Browser-exposed `NEXT_PUBLIC_*` values are bundled by Next.js and require server restart/rebuild after changes; never use them for credentials. Strict Turbo task env declarations include the collaboration browser URL and private daemon settings. Do not export unrelated production URLs in the shell used for local CLI commands.

## Secret generation

```bash
# Setup is the recommended way to synchronize all local files.
bun run infra:setup
# An independent value for each secret (do not paste its output into shared logs):
openssl rand -hex 32
# Optional authenticated processing: API owns the private key; worker gets public only.
umask 077
openssl genpkey -algorithm ED25519 -out /tmp/vaartiva-service-ed25519.pem
openssl pkey -in /tmp/vaartiva-service-ed25519.pem -pubout -out /tmp/vaartiva-service-ed25519.pub.pem
```

Do not reuse connector encryption keys, auth secrets or producer/grant secrets. Password fields used in Compose URLs must be URL-safe; generated 64-character hex values satisfy this. Actual secrets and all backups stay Git-ignored with restrictive permissions. Setup preserves the existing API auth secret; synchronizing a different old infra secret invalidates sessions created with that old value. A fresh database has no prior sessions/accounts.

## `.env`

Copy-paste template (replace marked secrets, or let setup write this file):

```dotenv
# Docker Compose discovers the single authoritative infra configuration from root.
COMPOSE_FILE=infra/compose.yaml
COMPOSE_ENV_FILES=infra/.env
```

| Exact variable      | Required / local value and format                                                       | Purpose / credential source | Host versus Docker                                                            |
| ------------------- | --------------------------------------------------------------------------------------- | --------------------------- | ----------------------------------------------------------------------------- |
| `COMPOSE_FILE`      | Required for canonical setup; `infra/compose.yaml`; absolute path to protected PEM file | Compose file                | Same value; optional PEM paths require explicit read-only mounts when enabled |
| `COMPOSE_ENV_FILES` | Required for canonical setup; `infra/.env`; string                                      | Compose env files           | Same value                                                                    |

## `infra/.env`

Copy-paste template (replace marked secrets, or let setup write this file):

```dotenv
# Docker interpolation credentials. `bun run infra:setup` generates these safely.
POSTGRES_DB=vaartiva
POSTGRES_USER=vaartiva_local
POSTGRES_PASSWORD=<random-64-hex>
POSTGRES_APP_PASSWORD=<independent-random-64-hex>
POSTGRES_AUTH_PASSWORD=<independent-random-64-hex>
POSTGRES_PRIVACY_PASSWORD=<independent-random-64-hex>
POSTGRES_MEETING_WORKER_PASSWORD=<independent-random-64-hex>

# Host Prisma/test tooling; Docker explicitly overrides the hostname and port.
MIGRATION_DATABASE_URL=postgresql://vaartiva_local:<owner-password>@127.0.0.1:5433/vaartiva
DATABASE_URL=postgresql://vaartiva_app_local:<app-password>@127.0.0.1:5433/vaartiva
AUTH_DATABASE_URL=postgresql://vaartiva_auth_local:<auth-password>@127.0.0.1:5433/vaartiva
PRIVACY_DATABASE_URL=postgresql://vaartiva_privacy_local:<privacy-password>@127.0.0.1:5433/vaartiva
MEETING_WORKER_DATABASE_URL=postgresql://vaartiva_meeting_worker_local:<worker-password>@127.0.0.1:5433/vaartiva
TEST_DATABASE_URL=postgresql://vaartiva_local:<owner-password>@127.0.0.1:5433/vaartiva_test

# Synchronized to host API/collaboration files by setup; no secrets in web env.
BETTER_AUTH_SECRET=<random-64-hex>
COLLABORATION_GRANT_SECRET=<independent-random-64-hex>
LIVEKIT_API_KEY=<independent-random-64-hex>
LIVEKIT_API_SECRET=<independent-random-64-hex>

# Complete local runtime groups for host integration tests (which load this file).
WEB_APP_URL=http://localhost:3000
BETTER_AUTH_URL=http://localhost:3000
SMTP_HOST=127.0.0.1
SMTP_PORT=1025
SMTP_SECURE=false
EMAIL_FROM=Vaartiva <no-reply@vaartiva.local>
LIVEKIT_URL=ws://localhost:7880
LIVEKIT_DEPLOYMENT_MODE=self_hosted
OBJECT_STORAGE_PROVIDER=moto
OBJECT_STORAGE_ENDPOINT=http://127.0.0.1:9000
OBJECT_STORAGE_PUBLIC_ENDPOINT=http://localhost:9000
OBJECT_STORAGE_REGION=us-east-1
OBJECT_STORAGE_BUCKET=vaartiva-local
OBJECT_STORAGE_ACCESS_KEY_ID=test
OBJECT_STORAGE_SECRET_ACCESS_KEY=test
OBJECT_STORAGE_FORCE_PATH_STYLE=true
OBJECT_STORAGE_SIGNED_URL_TTL_SECONDS=300
```

| Exact variable                          | Required / local value and format                                                                                                                                                         | Purpose / credential source                                                                                                         | Host versus Docker                                                  |
| --------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------- |
| `POSTGRES_DB`                           | Required for canonical setup; `vaartiva`; string                                                                                                                                          | Local postgres db; generated by setup, first-volume initialization only                                                             | Same value                                                          |
| `POSTGRES_USER`                         | Required for canonical setup; `vaartiva_local`; string                                                                                                                                    | Local postgres user; generated by setup, first-volume initialization only                                                           | Same value                                                          |
| `POSTGRES_PASSWORD`                     | Required for canonical setup; `<random-64-hex>`; secret; independently generated 64 hex characters unless provider supplied                                                               | Local postgres password; generated by setup, first-volume initialization only                                                       | Same value                                                          |
| `POSTGRES_APP_PASSWORD`                 | Required for canonical setup; `<independent-random-64-hex>`; secret; independently generated 64 hex characters unless provider supplied                                                   | Local postgres app password; generated by setup, first-volume initialization only                                                   | Same value                                                          |
| `POSTGRES_AUTH_PASSWORD`                | Required for canonical setup; `<independent-random-64-hex>`; secret; independently generated 64 hex characters unless provider supplied                                                   | Local postgres auth password; generated by setup, first-volume initialization only                                                  | Same value                                                          |
| `POSTGRES_PRIVACY_PASSWORD`             | Required for canonical setup; `<independent-random-64-hex>`; secret; independently generated 64 hex characters unless provider supplied                                                   | Local postgres privacy password; generated by setup, first-volume initialization only                                               | Same value                                                          |
| `POSTGRES_MEETING_WORKER_PASSWORD`      | Required for canonical setup; `<independent-random-64-hex>`; secret; independently generated 64 hex characters unless provider supplied                                                   | Local postgres meeting worker password; generated by setup, first-volume initialization only                                        | Same value                                                          |
| `MIGRATION_DATABASE_URL`                | Required for canonical setup; `postgresql://vaartiva_local:<owner-password>@127.0.0.1:5433/vaartiva`; origin/URL as shown; no embedded credentials except PostgreSQL URLs                 | Prisma DDL migration owner; not ordinary API traffic                                                                                | host 127.0.0.1:5433; db-init postgres:5432 (owner only)             |
| `DATABASE_URL`                          | Required for canonical setup; `postgresql://vaartiva_app_local:<app-password>@127.0.0.1:5433/vaartiva`; origin/URL as shown; no embedded credentials except PostgreSQL URLs               | Business queries under RLS; never owner                                                                                             | host 127.0.0.1:5433; Docker postgres:5432 (restricted app login)    |
| `AUTH_DATABASE_URL`                     | Required for canonical setup; `postgresql://vaartiva_auth_local:<auth-password>@127.0.0.1:5433/vaartiva`; origin/URL as shown; no embedded credentials except PostgreSQL URLs             | Better Auth restricted pool                                                                                                         | host 127.0.0.1:5433; Docker postgres:5432 (restricted auth login)   |
| `PRIVACY_DATABASE_URL`                  | Required for canonical setup; `postgresql://vaartiva_privacy_local:<privacy-password>@127.0.0.1:5433/vaartiva`; origin/URL as shown; no embedded credentials except PostgreSQL URLs       | Explicit bounded privacy/knowledge/connector maintenance commands                                                                   | host 127.0.0.1:5433; Docker postgres:5432 (maintenance only)        |
| `MEETING_WORKER_DATABASE_URL`           | Required for canonical setup; `postgresql://vaartiva_meeting_worker_local:<worker-password>@127.0.0.1:5433/vaartiva`; origin/URL as shown; no embedded credentials except PostgreSQL URLs | Explicit meeting media cleanup commands                                                                                             | host 127.0.0.1:5433; Docker postgres:5432 (cleanup only)            |
| `TEST_DATABASE_URL`                     | Required for canonical setup; `postgresql://vaartiva_local:<owner-password>@127.0.0.1:5433/vaartiva_test`; origin/URL as shown; no embedded credentials except PostgreSQL URLs            | Disposable integration database provisioner                                                                                         | host 127.0.0.1:5433; tests in Docker postgres:5432; must end \_test |
| `BETTER_AUTH_SECRET`                    | Required for canonical setup; `<random-64-hex>`; secret; independently generated 64 hex characters unless provider supplied                                                               | Session/auth signing secret; retain to avoid rotation; generate independently locally                                               | Same value                                                          |
| `COLLABORATION_GRANT_SECRET`            | Required for canonical setup; `<independent-random-64-hex>`; secret; independently generated 64 hex characters unless provider supplied                                                   | Shared API/collaboration service authentication and scoped grants; generate independently locally                                   | Same value                                                          |
| `LIVEKIT_API_KEY`                       | Required for canonical setup; `<independent-random-64-hex>`; secret; independently generated 64 hex characters unless provider supplied                                                   | Livekit api key; generate independently locally                                                                                     | Same value                                                          |
| `LIVEKIT_API_SECRET`                    | Required for canonical setup; `<independent-random-64-hex>`; secret; independently generated 64 hex characters unless provider supplied                                                   | Livekit api secret; generate independently locally                                                                                  | Same value                                                          |
| `WEB_APP_URL`                           | Required for canonical setup; `http://localhost:3000`; origin/URL as shown; no embedded credentials except PostgreSQL URLs                                                                | Public web origin; trusted origin, email links and local bucket CORS                                                                | Same value                                                          |
| `BETTER_AUTH_URL`                       | Required for canonical setup; `http://localhost:3000`; origin/URL as shown; no embedded credentials except PostgreSQL URLs                                                                | Public same-origin auth URL; must equal WEB_APP_URL                                                                                 | Same value                                                          |
| `SMTP_HOST`                             | Required for canonical setup; `127.0.0.1`; string                                                                                                                                         | Smtp host                                                                                                                           | host 127.0.0.1; Docker mailpit                                      |
| `SMTP_PORT`                             | Required for canonical setup; `1025`; integer (bounds enforced by runtime)                                                                                                                | Smtp port                                                                                                                           | 1025 in both                                                        |
| `SMTP_SECURE`                           | Required for canonical setup; `false`; boolean true/false                                                                                                                                 | Smtp secure                                                                                                                         | Same value                                                          |
| `EMAIL_FROM`                            | Required for canonical setup; `Vaartiva <no-reply@vaartiva.local>`; string                                                                                                                | Email from                                                                                                                          | Same value                                                          |
| `LIVEKIT_URL`                           | Required for canonical setup; `ws://localhost:7880`; origin/URL as shown; no embedded credentials except PostgreSQL URLs                                                                  | Browser-facing SFU WebSocket URL used in scoped token responses                                                                     | Same value                                                          |
| `LIVEKIT_DEPLOYMENT_MODE`               | Required for canonical setup; `self_hosted`; string                                                                                                                                       | Media deployment mode; local self_hosted                                                                                            | Same value                                                          |
| `OBJECT_STORAGE_PROVIDER`               | Required for canonical setup; `moto`; string                                                                                                                                              | Object storage provider                                                                                                             | Same value                                                          |
| `OBJECT_STORAGE_ENDPOINT`               | Required for canonical setup; `http://127.0.0.1:9000`; origin/URL as shown; no embedded credentials except PostgreSQL URLs                                                                | Server SDK S3 API endpoint; explicit provider; no AWS fallback                                                                      | host http://127.0.0.1:9000; Docker http://moto:5000                 |
| `OBJECT_STORAGE_PUBLIC_ENDPOINT`        | Required for canonical setup; `http://localhost:9000`; origin/URL as shown; no embedded credentials except PostgreSQL URLs                                                                | Separate browser signing origin; loopback Moto only; R2 requires same API origin                                                    | http://localhost:9000 in both; signed for browser, never rewritten  |
| `OBJECT_STORAGE_REGION`                 | Required for canonical setup; `us-east-1`; string                                                                                                                                         | Object storage region                                                                                                               | Same value                                                          |
| `OBJECT_STORAGE_BUCKET`                 | Required for canonical setup; `vaartiva-local`; string                                                                                                                                    | Object storage bucket                                                                                                               | Same value                                                          |
| `OBJECT_STORAGE_ACCESS_KEY_ID`          | Required for canonical setup; `test`; string                                                                                                                                              | Object storage access key id; local Moto uses test; production R2 bucket-scoped S3 API credentials from Cloudflare R2 dashboard     | Same value                                                          |
| `OBJECT_STORAGE_SECRET_ACCESS_KEY`      | Required for canonical setup; `test`; string                                                                                                                                              | Object storage secret access key; local Moto uses test; production R2 bucket-scoped S3 API credentials from Cloudflare R2 dashboard | Same value                                                          |
| `OBJECT_STORAGE_FORCE_PATH_STYLE`       | Required for canonical setup; `true`; boolean true/false                                                                                                                                  | Object storage force path style                                                                                                     | Same value                                                          |
| `OBJECT_STORAGE_SIGNED_URL_TTL_SECONDS` | Required for canonical setup; `300`; integer (bounds enforced by runtime)                                                                                                                 | Object storage signed url ttl seconds                                                                                               | Same value                                                          |

## `apps/api/.env`

Copy-paste template (replace marked secrets, or let setup write this file):

```dotenv
# API listener configuration
PORT=5000
HOST=127.0.0.1
NODE_ENV=development
# Use separate restricted login roles granted only vaartiva_app and vaartiva_auth.
DATABASE_URL=postgresql://vaartiva_app_local:app-password@127.0.0.1:5433/vaartiva
AUTH_DATABASE_URL=postgresql://vaartiva_auth_local:auth-password@127.0.0.1:5433/vaartiva
PRIVACY_DATABASE_URL=postgresql://vaartiva_privacy_local:privacy-password@127.0.0.1:5433/vaartiva
MEETING_WORKER_DATABASE_URL=postgresql://vaartiva_meeting_worker_local:worker-password@127.0.0.1:5433/vaartiva
# The migration and isolated test URLs are normally loaded from infra/.env for CLI use.

# Better Auth and transactional email. Match the public Next.js origin exactly.
WEB_APP_URL=http://localhost:3000
BETTER_AUTH_URL=http://localhost:3000
BETTER_AUTH_SECRET=replace-with-a-random-secret-of-at-least-32-characters
# Generate a separate random value of at least 32 bytes and share it only with the collaboration service.
COLLABORATION_GRANT_SECRET=replace-with-a-separate-random-value-of-at-least-32-bytes
SMTP_HOST=127.0.0.1
SMTP_PORT=1025
SMTP_SECURE=false
EMAIL_FROM=Vaartiva <no-reply@vaartiva.local>
# Local archive and receipt lifetimes. Production requires explicit approved policy settings.
EXPORT_ARTIFACT_TTL_SECONDS=86400
DELETION_RECEIPT_TTL_SECONDS=604800
# EXPORT_RETENTION_POLICY_VERSION=APPROVED-your-reviewed-version
# DELETION_RECEIPT_POLICY_VERSION=APPROVED-your-reviewed-version
# ACCOUNT_DELETION_POLICY_VERSION=APPROVED-your-reviewed-version
# ACCOUNT_DELETION_EXECUTION_ENABLED=true
# PRIVACY_RETENTION_EXECUTION_VERSION=your-approved-database-policy-version
# GOOGLE_CLIENT_ID=
# GOOGLE_CLIENT_SECRET=

# Local S3-compatible MotoServer. Start the canonical Compose stack and
# run `bun run storage:bootstrap` from the repository root before storage tests.
OBJECT_STORAGE_PROVIDER=moto
OBJECT_STORAGE_ENDPOINT=http://127.0.0.1:9000
# Browser signing origin; Docker data traffic uses http://moto:5000.
OBJECT_STORAGE_PUBLIC_ENDPOINT=http://localhost:9000
OBJECT_STORAGE_REGION=us-east-1
OBJECT_STORAGE_BUCKET=vaartiva-local
OBJECT_STORAGE_ACCESS_KEY_ID=test
OBJECT_STORAGE_SECRET_ACCESS_KEY=test
OBJECT_STORAGE_FORCE_PATH_STYLE=true
OBJECT_STORAGE_SIGNED_URL_TTL_SECONDS=300
# Private HTTP origin of the existing collaboration daemon for checkpoint/restore commands.
# Production requires HTTPS. The shared grant secret authenticates both directions.
COLLABORATION_CONTROL_URL=http://127.0.0.1:1234
# Automatic history checkpoint interval, 30..3600 seconds; current-state persistence remains debounced.
NOTES_CHECKPOINT_INTERVAL_SECONDS=60

# Workspace resources use authenticated bounded API uploads, not browser PUT grants.
WORKSPACE_FILE_MAX_BYTES=10485760
WORKSPACE_STORAGE_QUOTA_BYTES=104857600
WORKSPACE_UPLOAD_TTL_SECONDS=1800
# Run files:cleanup with the existing restricted PRIVACY_DATABASE_URL for failed deletion
# retries and expired unfinished uploads. READY files have no automatic age-based purge.

# Knowledge: private staging capabilities; immutable versions remain quarantined until scanned.
KNOWLEDGE_MAX_BYTES=10485760
KNOWLEDGE_UPLOAD_TTL_SECONDS=300
KNOWLEDGE_DOWNLOAD_TTL_SECONDS=60
KNOWLEDGE_TARGET_CHARS=2048
KNOWLEDGE_MAX_CHARS=3072
KNOWLEDGE_OVERLAP_CHARS=256
# Explicit bounded maintenance job; no automatic scheduler runs inside the API.
# AI_WORKER_INTERNAL_URL=http://127.0.0.1:8000
# SERVICE_AUTH_KEY_ID=local-knowledge
# SERVICE_AUTH_PRIVATE_KEY_FILE=/absolute/private/path/service-ed25519.pem

# External embeddings are disabled by default. This also requires operator-approved
# DB provider/pricing/workspace policies and explicit exact-version/query approvals.
EMBEDDING_ENABLED=false
# Existing AI_WORKER_INTERNAL_URL and Ed25519 settings authenticate knowledge:embed.

# Optional finalized-transcript ingress. Leave BOTH unset until a trusted producer
# and versioned indexing policy are approved. These do not start speech capture.
# Generate two independent secrets (at least 32 bytes). Share only the producer
# key with the producer; keep the grant signing secret exclusively in the API.
# TRANSCRIPT_PRODUCER_KEY=
# TRANSCRIPT_GRANT_SECRET=

# Optional provider-bound, versioned tariff. Unknown costs remain null.
# Values are integer micro-USD per one million tokens, including reasoning output.
# Set the complete group only after the provider/region/pricing is reviewed.
# ASSISTANT_PRICE_PROVIDER_ID=
# ASSISTANT_PRICE_VERSION=
# ASSISTANT_INPUT_MICRO_USD_PER_MILLION=
# ASSISTANT_OUTPUT_MICRO_USD_PER_MILLION=

# Public AI context byte-based token budget; reserves maximum worker output (8192 tokens).
# No private/raw capture retrieval; transcript use also requires a separately approved
# governance version, transcript_ai_context_allowed and PUBLIC_AI_CONTEXT consent.
ASSISTANT_CONTEXT_TOKENS=24576
ASSISTANT_CONTEXT_TIMEOUT_MS=1000

# Optional interruption relay from already consented, active transcription streams.
# Also requires the worker switch; false never affects manual cancellation.
ASSISTANT_BARGE_IN_ENABLED=false

# Specialized document-backed drafts; local mock only. Real/production activation is blocked.
AGENTS_ENABLED=false

# Deterministic structured reminders only; no AI/audio processing.
FACILITATOR_REMINDERS_ENABLED=false

# Owner-approved purpose implementation only; synthetic local mode, never production.
FACILITATION_ENABLED=false

# Optional conservative reminder tuning; stronger bounds only.
FACILITATOR_SETTLE_MS=2000
FACILITATOR_LIFETIME_SECONDS=900
FACILITATOR_COOLDOWN_SECONDS=30
FACILITATOR_CATEGORY_COOLDOWN_SECONDS=60
FACILITATOR_HOURLY_LIMIT=40

# Logical structured agents, read-only delegation, whisper routing; synthetic local only.
MULTI_AGENT_ENABLED=false

# Local synthetic connectors only. Production refuses activation.
CONNECTORS_ENABLED=false
# Supply an independently generated 32-byte key as 64 lowercase hex characters.
# Never reuse Better Auth secrets. Keep outside the database and source control.
CONNECTOR_CREDENTIAL_KEY=
# Optional local key ring for tested rotation; use together, and retain old keys until all records are rotated.
# CONNECTOR_CREDENTIAL_ACTIVE_KEY_ID=local-v2
# CONNECTOR_CREDENTIAL_KEYS={"local-v1":"<64 lowercase hex characters>","local-v2":"<64 lowercase hex characters>"}

# Approval-gated local action execution; production activation is refused.
ACTION_EXECUTION_ENABLED=false
# Synthetic providers by default. See docs/architecture/action-execution.md before live setup.
CONNECTOR_PROVIDER_MODE=mock
CONNECTOR_REAL_READS_ENABLED=false
CONNECTOR_REAL_ACTIONS_ENABLED=false
CONNECTOR_OPERATOR_APPROVAL=
# Separate GitHub App user OAuth configuration and protected RSA private-key file (mode 0600).
GITHUB_APP_ID=
GITHUB_APP_CLIENT_ID=
GITHUB_APP_CLIENT_SECRET=
GITHUB_APP_PRIVATE_KEY_FILE=
# Calendar permission is separate from Google sign-in; register the exact workspace callback.
GOOGLE_CALENDAR_CLIENT_ID=
GOOGLE_CALENDAR_CLIENT_SECRET=

# VRT-145–149: local synthetic productivity connectors; production activation is refused.
PRODUCTIVITY_CONNECTORS_ENABLED=false
# Separate per-provider OAuth clients. No client-visible stored tokens.
NOTION_CLIENT_ID=
NOTION_CLIENT_SECRET=
SLACK_CLIENT_ID=
SLACK_CLIENT_SECRET=
JIRA_CLIENT_ID=
JIRA_CLIENT_SECRET=
GOOGLE_DRIVE_CLIENT_ID=
GOOGLE_DRIVE_CLIENT_SECRET=
GMAIL_CLIENT_ID=
GMAIL_CLIENT_SECRET=
# Live external publication/import stays blocked pending independent audience/retention policy.

# VRT-150–154: explicit metadata scopes and synthetic external artifacts; production disabled.
CONNECTOR_WEBHOOKS_ENABLED=false
CONNECTOR_SYNC_ENABLED=false
CONNECTOR_REAL_WEBHOOKS_ENABLED=false
# At least 32 characters; configure a separate local secret, never use a provider credential.
CONNECTOR_WEBHOOK_MOCK_SECRET=
GITHUB_WEBHOOK_SECRET=
SLACK_SIGNING_SECRET=
EXTERNAL_MEETINGS_ENABLED=false
EXTERNAL_MEET_SYNTHETIC_IMPORTS_ENABLED=false
GOOGLE_MEET_CLIENT_ID=
GOOGLE_MEET_CLIENT_SECRET=
# Diagnostics only: no real RTMS transport exists and this flag cannot activate media.
ZOOM_RTMS_ENABLED=false

# Local media. Setup supplies independent random keys shared with the LiveKit container.
LIVEKIT_URL=ws://localhost:7880
LIVEKIT_INTERNAL_URL=ws://127.0.0.1:7880
LIVEKIT_API_KEY=replace-with-local-key
LIVEKIT_API_SECRET=replace-with-separate-local-secret
LIVEKIT_DEPLOYMENT_MODE=self_hosted
LIVEKIT_TOKEN_TTL_SECONDS=300
# API orchestration must explicitly select a synthetic provider before mock-only features.
ASSISTANT_PROVIDER=disabled
AI_LOCAL_SYNTHETIC_AUTHORIZATION=disabled
# Authenticated SMTP is optional with Mailpit, required for production. Supply both together.
# SMTP_USER=
# SMTP_PASSWORD=
```

| Exact variable                            | Required / local value and format                                                                                                                                                      | Purpose / credential source                                                                                                                                 | Host versus Docker                                                   |
| ----------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------- |
| `PORT`                                    | Default supplied; override optional; `5000`; integer (bounds enforced by runtime)                                                                                                      | API HTTP listener port                                                                                                                                      | Same value                                                           |
| `HOST`                                    | Default supplied; override optional; `127.0.0.1`; string                                                                                                                               | API listener interface                                                                                                                                      | 127.0.0.1 on host; 0.0.0.0 inside API container                      |
| `NODE_ENV`                                | Default supplied; override optional; `development`; string                                                                                                                             | Runtime validation and production guard mode                                                                                                                | Same value                                                           |
| `DATABASE_URL`                            | Required for canonical setup; `postgresql://vaartiva_app_local:app-password@127.0.0.1:5433/vaartiva`; origin/URL as shown; no embedded credentials except PostgreSQL URLs              | Business queries under RLS; never owner                                                                                                                     | host 127.0.0.1:5433; Docker postgres:5432 (restricted app login)     |
| `AUTH_DATABASE_URL`                       | Required for canonical setup; `postgresql://vaartiva_auth_local:auth-password@127.0.0.1:5433/vaartiva`; origin/URL as shown; no embedded credentials except PostgreSQL URLs            | Better Auth restricted pool                                                                                                                                 | host 127.0.0.1:5433; Docker postgres:5432 (restricted auth login)    |
| `PRIVACY_DATABASE_URL`                    | Optional; feature-dependent; `postgresql://vaartiva_privacy_local:privacy-password@127.0.0.1:5433/vaartiva`; origin/URL as shown; no embedded credentials except PostgreSQL URLs       | Explicit bounded privacy/knowledge/connector maintenance commands                                                                                           | host 127.0.0.1:5433; Docker postgres:5432 (maintenance only)         |
| `MEETING_WORKER_DATABASE_URL`             | Optional; feature-dependent; `postgresql://vaartiva_meeting_worker_local:worker-password@127.0.0.1:5433/vaartiva`; origin/URL as shown; no embedded credentials except PostgreSQL URLs | Explicit meeting media cleanup commands                                                                                                                     | host 127.0.0.1:5433; Docker postgres:5432 (cleanup only)             |
| `WEB_APP_URL`                             | Required for canonical setup; `http://localhost:3000`; origin/URL as shown; no embedded credentials except PostgreSQL URLs                                                             | Public web origin; trusted origin, email links and local bucket CORS                                                                                        | Same value                                                           |
| `BETTER_AUTH_URL`                         | Required for canonical setup; `http://localhost:3000`; origin/URL as shown; no embedded credentials except PostgreSQL URLs                                                             | Public same-origin auth URL; must equal WEB_APP_URL                                                                                                         | Same value                                                           |
| `BETTER_AUTH_SECRET`                      | Required for canonical setup; `replace-with-a-random-secret-of-at-least-32-characters`; secret; independently generated 64 hex characters unless provider supplied                     | Session/auth signing secret; retain to avoid rotation; generate independently locally                                                                       | Same value                                                           |
| `COLLABORATION_GRANT_SECRET`              | Required for canonical setup; `replace-with-a-separate-random-value-of-at-least-32-bytes`; secret; independently generated 64 hex characters unless provider supplied                  | Shared API/collaboration service authentication and scoped grants; generate independently locally                                                           | Same value                                                           |
| `SMTP_HOST`                               | Required for canonical setup; `127.0.0.1`; string                                                                                                                                      | Smtp host                                                                                                                                                   | host 127.0.0.1; Docker mailpit                                       |
| `SMTP_PORT`                               | Required for canonical setup; `1025`; integer (bounds enforced by runtime)                                                                                                             | Smtp port                                                                                                                                                   | 1025 in both                                                         |
| `SMTP_SECURE`                             | Required for canonical setup; `false`; boolean true/false                                                                                                                              | Smtp secure                                                                                                                                                 | Same value                                                           |
| `EMAIL_FROM`                              | Required for canonical setup; `Vaartiva <no-reply@vaartiva.local>`; string                                                                                                             | Email from                                                                                                                                                  | Same value                                                           |
| `EXPORT_ARTIFACT_TTL_SECONDS`             | Optional; feature-dependent; `86400`; integer (bounds enforced by runtime)                                                                                                             | Export artifact ttl seconds                                                                                                                                 | Same value                                                           |
| `DELETION_RECEIPT_TTL_SECONDS`            | Optional; feature-dependent; `604800`; integer (bounds enforced by runtime)                                                                                                            | Deletion receipt ttl seconds                                                                                                                                | Same value                                                           |
| `EXPORT_RETENTION_POLICY_VERSION`         | Optional; feature-dependent; `APPROVED-your-reviewed-version`; string                                                                                                                  | Export retention policy version                                                                                                                             | Same value                                                           |
| `DELETION_RECEIPT_POLICY_VERSION`         | Optional; feature-dependent; `APPROVED-your-reviewed-version`; string                                                                                                                  | Deletion receipt policy version                                                                                                                             | Same value                                                           |
| `ACCOUNT_DELETION_POLICY_VERSION`         | Optional; feature-dependent; `APPROVED-your-reviewed-version`; string                                                                                                                  | Account deletion policy version                                                                                                                             | Same value                                                           |
| `ACCOUNT_DELETION_EXECUTION_ENABLED`      | Optional; feature-dependent; `true`; boolean true/false                                                                                                                                | Explicit account deletion execution activation gate; false does not grant processing consent                                                                | Same value                                                           |
| `PRIVACY_RETENTION_EXECUTION_VERSION`     | Optional; feature-dependent; `your-approved-database-policy-version`; string                                                                                                           | Privacy retention execution version                                                                                                                         | Same value                                                           |
| `GOOGLE_CLIENT_ID`                        | Optional; feature-dependent; `unset`; string                                                                                                                                           | Google client id; obtain from Google Cloud OAuth console (sign-in); separate Calendar/Drive/Gmail/Meet OAuth clients for each explicit feature              | Same value                                                           |
| `GOOGLE_CLIENT_SECRET`                    | Optional; feature-dependent; `unset`; string                                                                                                                                           | Google client secret; obtain from Google Cloud OAuth console (sign-in); separate Calendar/Drive/Gmail/Meet OAuth clients for each explicit feature          | Same value                                                           |
| `OBJECT_STORAGE_PROVIDER`                 | Optional; feature-dependent; `moto`; string                                                                                                                                            | Object storage provider                                                                                                                                     | Same value                                                           |
| `OBJECT_STORAGE_ENDPOINT`                 | Optional; feature-dependent; `http://127.0.0.1:9000`; origin/URL as shown; no embedded credentials except PostgreSQL URLs                                                              | Server SDK S3 API endpoint; explicit provider; no AWS fallback                                                                                              | host http://127.0.0.1:9000; Docker http://moto:5000                  |
| `OBJECT_STORAGE_PUBLIC_ENDPOINT`          | Optional; feature-dependent; `http://localhost:9000`; origin/URL as shown; no embedded credentials except PostgreSQL URLs                                                              | Separate browser signing origin; loopback Moto only; R2 requires same API origin                                                                            | http://localhost:9000 in both; signed for browser, never rewritten   |
| `OBJECT_STORAGE_REGION`                   | Optional; feature-dependent; `us-east-1`; string                                                                                                                                       | Object storage region                                                                                                                                       | Same value                                                           |
| `OBJECT_STORAGE_BUCKET`                   | Optional; feature-dependent; `vaartiva-local`; string                                                                                                                                  | Object storage bucket                                                                                                                                       | Same value                                                           |
| `OBJECT_STORAGE_ACCESS_KEY_ID`            | Optional; feature-dependent; `test`; string                                                                                                                                            | Object storage access key id; local Moto uses test; production R2 bucket-scoped S3 API credentials from Cloudflare R2 dashboard                             | Same value                                                           |
| `OBJECT_STORAGE_SECRET_ACCESS_KEY`        | Optional; feature-dependent; `test`; string                                                                                                                                            | Object storage secret access key; local Moto uses test; production R2 bucket-scoped S3 API credentials from Cloudflare R2 dashboard                         | Same value                                                           |
| `OBJECT_STORAGE_FORCE_PATH_STYLE`         | Optional; feature-dependent; `true`; boolean true/false                                                                                                                                | Object storage force path style                                                                                                                             | Same value                                                           |
| `OBJECT_STORAGE_SIGNED_URL_TTL_SECONDS`   | Optional; feature-dependent; `300`; integer (bounds enforced by runtime)                                                                                                               | Object storage signed url ttl seconds                                                                                                                       | Same value                                                           |
| `COLLABORATION_CONTROL_URL`               | Optional; feature-dependent; `http://127.0.0.1:1234`; origin/URL as shown; no embedded credentials except PostgreSQL URLs                                                              | Collaboration control url                                                                                                                                   | host http://127.0.0.1:1234; Docker http://collaboration:1234         |
| `NOTES_CHECKPOINT_INTERVAL_SECONDS`       | Optional; feature-dependent; `60`; integer (bounds enforced by runtime)                                                                                                                | Notes checkpoint interval seconds                                                                                                                           | Same value                                                           |
| `WORKSPACE_FILE_MAX_BYTES`                | Optional; feature-dependent; `10485760`; integer (bounds enforced by runtime)                                                                                                          | Workspace file max bytes                                                                                                                                    | Same value                                                           |
| `WORKSPACE_STORAGE_QUOTA_BYTES`           | Optional; feature-dependent; `104857600`; integer (bounds enforced by runtime)                                                                                                         | Workspace storage quota bytes                                                                                                                               | Same value                                                           |
| `WORKSPACE_UPLOAD_TTL_SECONDS`            | Optional; feature-dependent; `1800`; integer (bounds enforced by runtime)                                                                                                              | Workspace upload ttl seconds                                                                                                                                | Same value                                                           |
| `KNOWLEDGE_MAX_BYTES`                     | Optional; feature-dependent; `10485760`; integer (bounds enforced by runtime)                                                                                                          | Knowledge max bytes                                                                                                                                         | Same value                                                           |
| `KNOWLEDGE_UPLOAD_TTL_SECONDS`            | Optional; feature-dependent; `300`; integer (bounds enforced by runtime)                                                                                                               | Knowledge upload ttl seconds                                                                                                                                | Same value                                                           |
| `KNOWLEDGE_DOWNLOAD_TTL_SECONDS`          | Optional; feature-dependent; `60`; integer (bounds enforced by runtime)                                                                                                                | Knowledge download ttl seconds                                                                                                                              | Same value                                                           |
| `KNOWLEDGE_TARGET_CHARS`                  | Optional; feature-dependent; `2048`; integer (bounds enforced by runtime)                                                                                                              | Knowledge target chars                                                                                                                                      | Same value                                                           |
| `KNOWLEDGE_MAX_CHARS`                     | Optional; feature-dependent; `3072`; integer (bounds enforced by runtime)                                                                                                              | Knowledge max chars                                                                                                                                         | Same value                                                           |
| `KNOWLEDGE_OVERLAP_CHARS`                 | Optional; feature-dependent; `256`; integer (bounds enforced by runtime)                                                                                                               | Knowledge overlap chars                                                                                                                                     | Same value                                                           |
| `AI_WORKER_INTERNAL_URL`                  | Optional; feature-dependent; `http://127.0.0.1:8000`; origin/URL as shown; no embedded credentials except PostgreSQL URLs                                                              | Ai worker internal url                                                                                                                                      | host http://127.0.0.1:8000; Docker http://ai-worker:8000             |
| `SERVICE_AUTH_KEY_ID`                     | Optional; feature-dependent; `local-knowledge`; string                                                                                                                                 | Ed25519 signing key identifier shared with worker trust map                                                                                                 | Same value                                                           |
| `SERVICE_AUTH_PRIVATE_KEY_FILE`           | Optional; feature-dependent; `/absolute/private/path/service-ed25519.pem`; absolute path to protected PEM file                                                                         | API-only PKCS8 Ed25519 PEM file; never give private key to worker                                                                                           | host private file path; container needs explicit read-only key mount |
| `EMBEDDING_ENABLED`                       | Optional; feature-dependent; `false`; boolean true/false                                                                                                                               | Explicit embedding activation gate; false does not grant processing consent                                                                                 | Same value                                                           |
| `TRANSCRIPT_PRODUCER_KEY`                 | Optional; feature-dependent; `unset`; secret; independently generated 64 hex characters unless provider supplied                                                                       | Transcript producer key; generate independently locally                                                                                                     | Same value                                                           |
| `TRANSCRIPT_GRANT_SECRET`                 | Optional; feature-dependent; `unset`; secret; independently generated 64 hex characters unless provider supplied                                                                       | Transcript grant secret; generate independently locally                                                                                                     | Same value                                                           |
| `ASSISTANT_PRICE_PROVIDER_ID`             | Optional; feature-dependent; `unset`; string                                                                                                                                           | Assistant price provider id                                                                                                                                 | Same value                                                           |
| `ASSISTANT_PRICE_VERSION`                 | Optional; feature-dependent; `unset`; string                                                                                                                                           | Assistant price version                                                                                                                                     | Same value                                                           |
| `ASSISTANT_INPUT_MICRO_USD_PER_MILLION`   | Optional; feature-dependent; `unset`; string                                                                                                                                           | Assistant input micro usd per million                                                                                                                       | Same value                                                           |
| `ASSISTANT_OUTPUT_MICRO_USD_PER_MILLION`  | Optional; feature-dependent; `unset`; string                                                                                                                                           | Assistant output micro usd per million                                                                                                                      | Same value                                                           |
| `ASSISTANT_CONTEXT_TOKENS`                | Optional; feature-dependent; `24576`; integer (bounds enforced by runtime)                                                                                                             | Assistant context tokens                                                                                                                                    | Same value                                                           |
| `ASSISTANT_CONTEXT_TIMEOUT_MS`            | Optional; feature-dependent; `1000`; integer (bounds enforced by runtime)                                                                                                              | Assistant context timeout ms                                                                                                                                | Same value                                                           |
| `ASSISTANT_BARGE_IN_ENABLED`              | Optional; feature-dependent; `false`; boolean true/false                                                                                                                               | Explicit assistant barge in activation gate; false does not grant processing consent                                                                        | Same value                                                           |
| `AGENTS_ENABLED`                          | Optional; feature-dependent; `false`; boolean true/false                                                                                                                               | Explicit agents activation gate; false does not grant processing consent                                                                                    | Same value                                                           |
| `FACILITATOR_REMINDERS_ENABLED`           | Optional; feature-dependent; `false`; boolean true/false                                                                                                                               | Explicit facilitator reminders activation gate; false does not grant processing consent                                                                     | Same value                                                           |
| `FACILITATION_ENABLED`                    | Optional; feature-dependent; `false`; boolean true/false                                                                                                                               | Explicit facilitation activation gate; false does not grant processing consent                                                                              | Same value                                                           |
| `FACILITATOR_SETTLE_MS`                   | Optional; feature-dependent; `2000`; integer (bounds enforced by runtime)                                                                                                              | Facilitator settle ms                                                                                                                                       | Same value                                                           |
| `FACILITATOR_LIFETIME_SECONDS`            | Optional; feature-dependent; `900`; integer (bounds enforced by runtime)                                                                                                               | Facilitator lifetime seconds                                                                                                                                | Same value                                                           |
| `FACILITATOR_COOLDOWN_SECONDS`            | Optional; feature-dependent; `30`; integer (bounds enforced by runtime)                                                                                                                | Facilitator cooldown seconds                                                                                                                                | Same value                                                           |
| `FACILITATOR_CATEGORY_COOLDOWN_SECONDS`   | Optional; feature-dependent; `60`; integer (bounds enforced by runtime)                                                                                                                | Facilitator category cooldown seconds                                                                                                                       | Same value                                                           |
| `FACILITATOR_HOURLY_LIMIT`                | Optional; feature-dependent; `40`; integer (bounds enforced by runtime)                                                                                                                | Facilitator hourly limit                                                                                                                                    | Same value                                                           |
| `MULTI_AGENT_ENABLED`                     | Optional; feature-dependent; `false`; boolean true/false                                                                                                                               | Explicit multi agent activation gate; false does not grant processing consent                                                                               | Same value                                                           |
| `CONNECTORS_ENABLED`                      | Optional; feature-dependent; `false`; boolean true/false                                                                                                                               | Explicit connectors activation gate; false does not grant processing consent                                                                                | Same value                                                           |
| `CONNECTOR_CREDENTIAL_KEY`                | Optional; feature-dependent; `unset`; secret; independently generated 64 hex characters unless provider supplied                                                                       | Connector credential key; generate independently locally                                                                                                    | Same value                                                           |
| `CONNECTOR_CREDENTIAL_ACTIVE_KEY_ID`      | Optional; feature-dependent; `local-v2`; string                                                                                                                                        | Connector credential active key id                                                                                                                          | Same value                                                           |
| `CONNECTOR_CREDENTIAL_KEYS`               | Optional; feature-dependent; `{"local-v1":"<64 lowercase hex characters>","local-v2":"<64 lowercase hex characters>"}`; JSON object                                                    | Connector credential keys                                                                                                                                   | Same value                                                           |
| `ACTION_EXECUTION_ENABLED`                | Optional; feature-dependent; `false`; boolean true/false                                                                                                                               | Explicit action execution activation gate; false does not grant processing consent                                                                          | Same value                                                           |
| `CONNECTOR_PROVIDER_MODE`                 | Optional; feature-dependent; `mock`; string                                                                                                                                            | Connector provider mode                                                                                                                                     | Same value                                                           |
| `CONNECTOR_REAL_READS_ENABLED`            | Optional; feature-dependent; `false`; boolean true/false                                                                                                                               | Explicit connector real reads activation gate; false does not grant processing consent                                                                      | Same value                                                           |
| `CONNECTOR_REAL_ACTIONS_ENABLED`          | Optional; feature-dependent; `false`; boolean true/false                                                                                                                               | Explicit connector real actions activation gate; false does not grant processing consent                                                                    | Same value                                                           |
| `CONNECTOR_OPERATOR_APPROVAL`             | Optional; feature-dependent; `unset`; string                                                                                                                                           | Connector operator approval                                                                                                                                 | Same value                                                           |
| `GITHUB_APP_ID`                           | Optional; feature-dependent; `unset`; string                                                                                                                                           | Github app id; obtain from GitHub developer settings / GitHub App; separate OAuth client and protected private RSA PEM                                      | Same value                                                           |
| `GITHUB_APP_CLIENT_ID`                    | Optional; feature-dependent; `unset`; string                                                                                                                                           | Github app client id; obtain from GitHub developer settings / GitHub App; separate OAuth client and protected private RSA PEM                               | Same value                                                           |
| `GITHUB_APP_CLIENT_SECRET`                | Optional; feature-dependent; `unset`; string                                                                                                                                           | Github app client secret; obtain from GitHub developer settings / GitHub App; separate OAuth client and protected private RSA PEM                           | Same value                                                           |
| `GITHUB_APP_PRIVATE_KEY_FILE`             | Optional; feature-dependent; `unset`; absolute path to protected PEM file                                                                                                              | Github app private key file; obtain from GitHub developer settings / GitHub App; separate OAuth client and protected private RSA PEM                        | host private RSA PEM path; container needs explicit read-only mount  |
| `GOOGLE_CALENDAR_CLIENT_ID`               | Optional; feature-dependent; `unset`; string                                                                                                                                           | Google calendar client id; obtain from Google Cloud OAuth console (sign-in); separate Calendar/Drive/Gmail/Meet OAuth clients for each explicit feature     | Same value                                                           |
| `GOOGLE_CALENDAR_CLIENT_SECRET`           | Optional; feature-dependent; `unset`; string                                                                                                                                           | Google calendar client secret; obtain from Google Cloud OAuth console (sign-in); separate Calendar/Drive/Gmail/Meet OAuth clients for each explicit feature | Same value                                                           |
| `PRODUCTIVITY_CONNECTORS_ENABLED`         | Optional; feature-dependent; `false`; boolean true/false                                                                                                                               | Explicit productivity connectors activation gate; false does not grant processing consent                                                                   | Same value                                                           |
| `NOTION_CLIENT_ID`                        | Optional; feature-dependent; `unset`; string                                                                                                                                           | Notion client id; obtain from Notion developer integration OAuth settings                                                                                   | Same value                                                           |
| `NOTION_CLIENT_SECRET`                    | Optional; feature-dependent; `unset`; string                                                                                                                                           | Notion client secret; obtain from Notion developer integration OAuth settings                                                                               | Same value                                                           |
| `SLACK_CLIENT_ID`                         | Optional; feature-dependent; `unset`; string                                                                                                                                           | Slack client id; obtain from Slack API app OAuth settings; signing secret from Basic Information                                                            | Same value                                                           |
| `SLACK_CLIENT_SECRET`                     | Optional; feature-dependent; `unset`; string                                                                                                                                           | Slack client secret; obtain from Slack API app OAuth settings; signing secret from Basic Information                                                        | Same value                                                           |
| `JIRA_CLIENT_ID`                          | Optional; feature-dependent; `unset`; string                                                                                                                                           | Jira client id; obtain from Atlassian developer console OAuth 2.0 app                                                                                       | Same value                                                           |
| `JIRA_CLIENT_SECRET`                      | Optional; feature-dependent; `unset`; string                                                                                                                                           | Jira client secret; obtain from Atlassian developer console OAuth 2.0 app                                                                                   | Same value                                                           |
| `GOOGLE_DRIVE_CLIENT_ID`                  | Optional; feature-dependent; `unset`; string                                                                                                                                           | Google drive client id; obtain from Google Cloud OAuth console (sign-in); separate Calendar/Drive/Gmail/Meet OAuth clients for each explicit feature        | Same value                                                           |
| `GOOGLE_DRIVE_CLIENT_SECRET`              | Optional; feature-dependent; `unset`; string                                                                                                                                           | Google drive client secret; obtain from Google Cloud OAuth console (sign-in); separate Calendar/Drive/Gmail/Meet OAuth clients for each explicit feature    | Same value                                                           |
| `GMAIL_CLIENT_ID`                         | Optional; feature-dependent; `unset`; string                                                                                                                                           | Gmail client id                                                                                                                                             | Same value                                                           |
| `GMAIL_CLIENT_SECRET`                     | Optional; feature-dependent; `unset`; string                                                                                                                                           | Gmail client secret                                                                                                                                         | Same value                                                           |
| `CONNECTOR_WEBHOOKS_ENABLED`              | Optional; feature-dependent; `false`; boolean true/false                                                                                                                               | Explicit connector webhooks activation gate; false does not grant processing consent                                                                        | Same value                                                           |
| `CONNECTOR_SYNC_ENABLED`                  | Optional; feature-dependent; `false`; boolean true/false                                                                                                                               | Explicit connector sync activation gate; false does not grant processing consent                                                                            | Same value                                                           |
| `CONNECTOR_REAL_WEBHOOKS_ENABLED`         | Optional; feature-dependent; `false`; boolean true/false                                                                                                                               | Explicit connector real webhooks activation gate; false does not grant processing consent                                                                   | Same value                                                           |
| `CONNECTOR_WEBHOOK_MOCK_SECRET`           | Optional; feature-dependent; `unset`; secret; independently generated 64 hex characters unless provider supplied                                                                       | Connector webhook mock secret; generate independently locally                                                                                               | Same value                                                           |
| `GITHUB_WEBHOOK_SECRET`                   | Optional; feature-dependent; `unset`; string                                                                                                                                           | Github webhook secret; obtain from GitHub developer settings / GitHub App; separate OAuth client and protected private RSA PEM                              | Same value                                                           |
| `SLACK_SIGNING_SECRET`                    | Optional; feature-dependent; `unset`; string                                                                                                                                           | Slack signing secret; obtain from Slack API app OAuth settings; signing secret from Basic Information                                                       | Same value                                                           |
| `EXTERNAL_MEETINGS_ENABLED`               | Optional; feature-dependent; `false`; boolean true/false                                                                                                                               | Explicit external meetings activation gate; false does not grant processing consent                                                                         | Same value                                                           |
| `EXTERNAL_MEET_SYNTHETIC_IMPORTS_ENABLED` | Optional; feature-dependent; `false`; boolean true/false                                                                                                                               | Explicit external meet synthetic imports activation gate; false does not grant processing consent                                                           | Same value                                                           |
| `GOOGLE_MEET_CLIENT_ID`                   | Optional; feature-dependent; `unset`; string                                                                                                                                           | Google meet client id; obtain from Google Cloud OAuth console (sign-in); separate Calendar/Drive/Gmail/Meet OAuth clients for each explicit feature         | Same value                                                           |
| `GOOGLE_MEET_CLIENT_SECRET`               | Optional; feature-dependent; `unset`; string                                                                                                                                           | Google meet client secret; obtain from Google Cloud OAuth console (sign-in); separate Calendar/Drive/Gmail/Meet OAuth clients for each explicit feature     | Same value                                                           |
| `ZOOM_RTMS_ENABLED`                       | Optional; feature-dependent; `false`; boolean true/false                                                                                                                               | Explicit zoom rtms activation gate; false does not grant processing consent                                                                                 | Same value                                                           |
| `LIVEKIT_URL`                             | Optional; feature-dependent; `ws://localhost:7880`; origin/URL as shown; no embedded credentials except PostgreSQL URLs                                                                | Browser-facing SFU WebSocket URL used in scoped token responses                                                                                             | Same value                                                           |
| `LIVEKIT_INTERNAL_URL`                    | Optional; feature-dependent; `ws://127.0.0.1:7880`; origin/URL as shown; no embedded credentials except PostgreSQL URLs                                                                | Optional private SFU URL for server control and processing dispatch                                                                                         | host ws://127.0.0.1:7880; Docker ws://livekit:7880                   |
| `LIVEKIT_API_KEY`                         | Optional; feature-dependent; `replace-with-local-key`; secret; independently generated 64 hex characters unless provider supplied                                                      | Livekit api key; generate independently locally                                                                                                             | Same value                                                           |
| `LIVEKIT_API_SECRET`                      | Optional; feature-dependent; `replace-with-separate-local-secret`; secret; independently generated 64 hex characters unless provider supplied                                          | Livekit api secret; generate independently locally                                                                                                          | Same value                                                           |
| `LIVEKIT_DEPLOYMENT_MODE`                 | Optional; feature-dependent; `self_hosted`; string                                                                                                                                     | Media deployment mode; local self_hosted                                                                                                                    | Same value                                                           |
| `LIVEKIT_TOKEN_TTL_SECONDS`               | Optional; feature-dependent; `300`; integer (bounds enforced by runtime)                                                                                                               | Scoped media token lifetime; 60..600 seconds                                                                                                                | Same value                                                           |
| `ASSISTANT_PROVIDER`                      | Optional; feature-dependent; `disabled`; string                                                                                                                                        | Assistant provider                                                                                                                                          | Same value                                                           |
| `SMTP_USER`                               | Optional; feature-dependent; `unset`; string                                                                                                                                           | Smtp user                                                                                                                                                   | Same value                                                           |
| `SMTP_PASSWORD`                           | Optional; feature-dependent; `unset`; secret; independently generated 64 hex characters unless provider supplied                                                                       | Smtp password                                                                                                                                               | Same value                                                           |
| `OBJECT_STORAGE_ALLOW_R2_SMOKE`           | Optional; unset (only `1` opts in)                                                                                                                                                     | Dedicated R2 smoke gate; requires separate authorization and a dedicated external test bucket                                                               | Same                                                                 |

## `apps/web/.env.local`

Copy-paste template (replace marked secrets, or let setup write this file):

```dotenv
# Host-run Next.js server-side proxy. Docker overrides this to http://api:5000.
API_INTERNAL_URL=http://127.0.0.1:5000
# Public browser WebSocket URL. Never put service secrets in this file.
NEXT_PUBLIC_COLLABORATION_URL=ws://localhost:1234
```

| Exact variable                  | Required / local value and format                                                                                          | Purpose / credential source                               | Host versus Docker                                              |
| ------------------------------- | -------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------- | --------------------------------------------------------------- |
| `API_INTERNAL_URL`              | Required for canonical setup; `http://127.0.0.1:5000`; origin/URL as shown; no embedded credentials except PostgreSQL URLs | Next.js server-side API proxy origin; not browser exposed | host http://127.0.0.1:5000; Docker http://api:5000; server only |
| `NEXT_PUBLIC_COLLABORATION_URL` | Required for canonical setup; `ws://localhost:1234`; origin/URL as shown; no embedded credentials except PostgreSQL URLs   | Public document WebSocket origin; no secrets              | Same value                                                      |

## `services/ai-worker/.env`

Copy-paste template (replace marked secrets, or let setup write this file):

```dotenv
# FastAPI application behavior. Host and port are Uvicorn CLI options.
AI_WORKER_ENV=development

# Enable only with an operational private ClamAV service and trusted API public key.
KNOWLEDGE_PROCESSING_ENABLED=false
KNOWLEDGE_MAX_BYTES=10485760
KNOWLEDGE_SCANNER_HOST=127.0.0.1
KNOWLEDGE_SCANNER_PORT=55436
KNOWLEDGE_SCAN_TIMEOUT_SECONDS=20
KNOWLEDGE_PROCESS_TIMEOUT_SECONDS=60
# SERVICE_AUTH_PUBLIC_KEYS={"local-knowledge":"/absolute/path/service-ed25519.pub.pem"}

# OpenAI embeddings remain off until provider/privacy/pricing/budgets are approved
# in the API-owned database and the corresponding user processing decision exists.
EMBEDDING_ENABLED=false
EMBEDDING_OPENAI_API_KEY=
EMBEDDING_OPENAI_PROJECT_ID=
# Explicit us, eu or global under a region-bound policy.
EMBEDDING_OPENAI_REGION=
EMBEDDING_APPROVED_POLICY_VERSION=
EMBEDDING_TIMEOUT_SECONDS=20

# Adapter implementation approved: Deepgram Nova-3, multilingual, India endpoint.
# Production activation still requires the project owner's explicit authorization.
TRANSCRIPTION_ENABLED=false
TRANSCRIPTION_MANAGED_ENABLED=false
TRANSCRIPTION_DEEPGRAM_API_KEY=
TRANSCRIPTION_DEEPGRAM_ENDPOINT=wss://api.in.deepgram.com/v1/listen
# Nova-3, language=multi, mip_opt_out=true and diarize=false are enforced in code.
# Optional contracted price in micro-USD per audio minute; unset means unknown.
# TRANSCRIPTION_COST_PER_MINUTE_MICRO_USD=<approved contracted rate>
# After the approval and SDK gates in docs/architecture/transcription-pipeline.md:
# TRANSCRIPTION_API_URL=http://127.0.0.1:5000
# TRANSCRIPTION_LIVEKIT_URL=ws://127.0.0.1:7880
# TRANSCRIPT_PRODUCER_KEY=shared-existing-API-producer-key-from-secret-manager
TRANSCRIPTION_MAX_STREAMS=12
TRANSCRIPTION_MAX_MEETINGS=4
TRANSCRIPTION_BUFFER_MS=200
TRANSCRIPTION_PROVIDER_TIMEOUT_SECONDS=1
TRANSCRIPTION_API_TIMEOUT_SECONDS=0.4
TRANSCRIPTION_RETRY_ATTEMPTS=3

# Interactive assistant defaults off. India execution requires reviewed deployment and meeting grants.
ASSISTANT_ENABLED=false
ASSISTANT_PROVIDER=disabled
AI_LOCAL_SYNTHETIC_AUTHORIZATION=disabled
ASSISTANT_VOICE_ENABLED=false
ASSISTANT_MAX_MEETINGS=4
ASSISTANT_TIMEOUT_SECONDS=20
ASSISTANT_FIRST_TOKEN_SECONDS=5
ASSISTANT_INACTIVITY_SECONDS=5
ASSISTANT_FIRST_AUDIO_SECONDS=5
ASSISTANT_AUDIO_INACTIVITY_SECONDS=3
ASSISTANT_PUBLICATION_SECONDS=0.5
ASSISTANT_TURN_SECONDS=60
# Reuse metadata from already consented transcription subscriptions; never add AI subscriptions.
# Requires the same ASSISTANT_BARGE_IN_ENABLED switch in the API.
# Keep off until echo/noise behavior has been evaluated in the intended deployment.
ASSISTANT_BARGE_IN_ENABLED=false
ASSISTANT_BARGE_IN_ACTIVATION_SECONDS=0.8
ASSISTANT_BARGE_IN_SILENCE_SECONDS=1.5
ASSISTANT_MAX_OUTPUT_TOKENS=2048
# Explicit synthetic local development: ASSISTANT_PROVIDER=mock (never production).
# ASSISTANT_API_URL=http://127.0.0.1:5000
# ASSISTANT_LIVEKIT_URL=ws://127.0.0.1:7880
# Reuses TRANSCRIPT_PRODUCER_KEY and body-bound Ed25519 assistant:manage grants.
# Stage OpenAI only with the assistant disabled. Text uses the fixed India origin.
# ASSISTANT_OPENAI_API_KEY=
# ASSISTANT_OPENAI_MODEL=gpt-6-luna
# ASSISTANT_OPENAI_DEPLOYMENT_ID=
# ASSISTANT_OPENAI_PROJECT_ID=
# ASSISTANT_OPENAI_MAX_INPUT_BYTES=16000
# ASSISTANT_DEEPGRAM_SPEECH_API_KEY=
# ASSISTANT_DEEPGRAM_SPEECH_MODEL=flux-rajesh-hi
# Speech uses a dedicated project key. Requires explicit approval for US/EU processing.
# ASSISTANT_OPENAI_SPEECH_API_KEY=
# ASSISTANT_OPENAI_SPEECH_MODEL=gpt-4o-mini-tts
# ASSISTANT_OPENAI_SPEECH_REGION=eu
# ASSISTANT_OPENAI_VOICE=marin

# Specialized document-backed drafts; local mock only. Real/production activation is blocked.
AGENTS_ENABLED=false

# Synthetic local facilitation only; never activates capture or real providers.
FACILITATION_ENABLED=false
```

| Exact variable                            | Required / local value and format                                                                                                                               | Purpose / credential source                                                                                                                         | Host versus Docker                                                                |
| ----------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| `AI_WORKER_ENV`                           | Optional; feature-dependent; `development`; string                                                                                                              | Ai worker env                                                                                                                                       | Same value                                                                        |
| `KNOWLEDGE_PROCESSING_ENABLED`            | Optional; feature-dependent; `false`; boolean true/false                                                                                                        | Explicit knowledge processing activation gate; false does not grant processing consent                                                              | Same value                                                                        |
| `KNOWLEDGE_MAX_BYTES`                     | Optional; feature-dependent; `10485760`; integer (bounds enforced by runtime)                                                                                   | Knowledge max bytes                                                                                                                                 | Same value                                                                        |
| `KNOWLEDGE_SCANNER_HOST`                  | Optional; feature-dependent; `127.0.0.1`; string                                                                                                                | Knowledge scanner host                                                                                                                              | host 127.0.0.1; Docker clamav                                                     |
| `KNOWLEDGE_SCANNER_PORT`                  | Optional; feature-dependent; `55436`; integer (bounds enforced by runtime)                                                                                      | Knowledge scanner port                                                                                                                              | host 55436; Docker 3310                                                           |
| `KNOWLEDGE_SCAN_TIMEOUT_SECONDS`          | Optional; feature-dependent; `20`; integer (bounds enforced by runtime)                                                                                         | Knowledge scan timeout seconds                                                                                                                      | Same value                                                                        |
| `KNOWLEDGE_PROCESS_TIMEOUT_SECONDS`       | Optional; feature-dependent; `60`; integer (bounds enforced by runtime)                                                                                         | Knowledge process timeout seconds                                                                                                                   | Same value                                                                        |
| `SERVICE_AUTH_PUBLIC_KEYS`                | Optional; feature-dependent; `{"local-knowledge":"/absolute/path/service-ed25519.pub.pem"}`; JSON object                                                        | Trusted Ed25519 public key IDs and PEM paths as JSON                                                                                                | JSON key-id to PEM file path; container needs explicit read-only public-key mount |
| `EMBEDDING_ENABLED`                       | Optional; feature-dependent; `false`; boolean true/false                                                                                                        | Explicit embedding activation gate; false does not grant processing consent                                                                         | Same value                                                                        |
| `EMBEDDING_OPENAI_API_KEY`                | Optional; feature-dependent; `unset`; string                                                                                                                    | Embedding openai api key; obtain from OpenAI project API credentials; approved provider policy and pricing also required                            | Same value                                                                        |
| `EMBEDDING_OPENAI_PROJECT_ID`             | Required for new operator-reviewed embedding revisions                                                                                                          | Exact OpenAI project ID emitted by the [embedding operator command](../docs/setup/embedding-activation.md). Match the worker key and signed job.    | Same value                                                                        |
| `EMBEDDING_OPENAI_REGION`                 | Required when embeddings are enabled                                                                                                                            | `us`, `eu` or `global` under the exact matching signed policy                                                                                       | Same value                                                                        |
| `EMBEDDING_APPROVED_POLICY_VERSION`       | Optional; feature-dependent; `unset`; string                                                                                                                    | Exact active policy version issued by the embedding operator                                                                                        | Same value                                                                        |
| `EMBEDDING_TIMEOUT_SECONDS`               | Optional; feature-dependent; `20`; integer (bounds enforced by runtime)                                                                                         | Embedding timeout seconds                                                                                                                           | Same value                                                                        |
| `TRANSCRIPTION_ENABLED`                   | Optional; feature-dependent; `false`; boolean true/false                                                                                                        | Explicit transcription activation gate; false does not grant processing consent                                                                     | Same value                                                                        |
| `TRANSCRIPTION_MANAGED_ENABLED`           | Optional; `false`; boolean true/false                                                                                                                           | Set on the API and worker for approved managed Deepgram deployments. Workspace approval, host request and current participant consent are required. | Same value                                                                        |
| `TRANSCRIPTION_DEEPGRAM_API_KEY`          | Optional; feature-dependent; `unset`; string                                                                                                                    | Transcription deepgram api key; obtain from Deepgram project key; India endpoint and activation approval required                                   | Same value                                                                        |
| `TRANSCRIPTION_DEEPGRAM_ENDPOINT`         | Optional; feature-dependent; `wss://api.in.deepgram.com/v1/listen`; origin/URL as shown; no embedded credentials except PostgreSQL URLs                         | Transcription deepgram endpoint                                                                                                                     | Same value                                                                        |
| `TRANSCRIPTION_COST_PER_MINUTE_MICRO_USD` | Optional; feature-dependent; `<approved contracted rate>`; string                                                                                               | Transcription cost per minute micro usd                                                                                                             | Same value                                                                        |
| `TRANSCRIPTION_API_URL`                   | Optional; feature-dependent; `http://127.0.0.1:5000`; origin/URL as shown; no embedded credentials except PostgreSQL URLs                                       | Transcription api url                                                                                                                               | host http://127.0.0.1:5000; Docker http://api:5000                                |
| `TRANSCRIPTION_LIVEKIT_URL`               | Optional; feature-dependent; `ws://127.0.0.1:7880`; origin/URL as shown; no embedded credentials except PostgreSQL URLs                                         | Transcription livekit url                                                                                                                           | host ws://127.0.0.1:7880; Docker ws://livekit:7880                                |
| `TRANSCRIPT_PRODUCER_KEY`                 | Optional; feature-dependent; `shared-existing-API-producer-key-from-secret-manager`; secret; independently generated 64 hex characters unless provider supplied | Transcript producer key; generate independently locally                                                                                             | Same value                                                                        |
| `TRANSCRIPTION_MAX_STREAMS`               | Optional; feature-dependent; `12`; integer (bounds enforced by runtime)                                                                                         | Transcription max streams                                                                                                                           | Same value                                                                        |
| `TRANSCRIPTION_MAX_MEETINGS`              | Optional; feature-dependent; `4`; integer (bounds enforced by runtime)                                                                                          | Transcription max meetings                                                                                                                          | Same value                                                                        |
| `TRANSCRIPTION_BUFFER_MS`                 | Optional; feature-dependent; `200`; integer (bounds enforced by runtime)                                                                                        | Transcription buffer ms                                                                                                                             | Same value                                                                        |
| `TRANSCRIPTION_PROVIDER_TIMEOUT_SECONDS`  | Optional; feature-dependent; `1`; integer (bounds enforced by runtime)                                                                                          | Transcription provider timeout seconds                                                                                                              | Same value                                                                        |
| `TRANSCRIPTION_API_TIMEOUT_SECONDS`       | Optional; feature-dependent; `0.4`; string                                                                                                                      | Transcription api timeout seconds                                                                                                                   | Same value                                                                        |
| `TRANSCRIPTION_RETRY_ATTEMPTS`            | Optional; feature-dependent; `3`; integer (bounds enforced by runtime)                                                                                          | Transcription retry attempts                                                                                                                        | Same value                                                                        |
| `ASSISTANT_ENABLED`                       | Optional; feature-dependent; `false`; boolean true/false                                                                                                        | Explicit assistant activation gate; false does not grant processing consent                                                                         | Same value                                                                        |
| `ASSISTANT_PROVIDER`                      | Optional; feature-dependent; `disabled`; string                                                                                                                 | Assistant provider                                                                                                                                  | Same value                                                                        |
| `ASSISTANT_VOICE_ENABLED`                 | Optional; feature-dependent; `false`; boolean true/false                                                                                                        | Explicit assistant voice activation gate; false does not grant processing consent                                                                   | Same value                                                                        |
| `ASSISTANT_MAX_MEETINGS`                  | Optional; feature-dependent; `4`; integer (bounds enforced by runtime)                                                                                          | Assistant max meetings                                                                                                                              | Same value                                                                        |
| `ASSISTANT_TIMEOUT_SECONDS`               | Optional; feature-dependent; `20`; integer (bounds enforced by runtime)                                                                                         | Assistant timeout seconds                                                                                                                           | Same value                                                                        |
| `ASSISTANT_FIRST_TOKEN_SECONDS`           | Optional; feature-dependent; `5`; integer (bounds enforced by runtime)                                                                                          | Assistant first token seconds                                                                                                                       | Same value                                                                        |
| `ASSISTANT_INACTIVITY_SECONDS`            | Optional; feature-dependent; `5`; integer (bounds enforced by runtime)                                                                                          | Assistant inactivity seconds                                                                                                                        | Same value                                                                        |
| `ASSISTANT_FIRST_AUDIO_SECONDS`           | Optional; feature-dependent; `5`; integer (bounds enforced by runtime)                                                                                          | Assistant first audio seconds                                                                                                                       | Same value                                                                        |
| `ASSISTANT_AUDIO_INACTIVITY_SECONDS`      | Optional; feature-dependent; `3`; integer (bounds enforced by runtime)                                                                                          | Assistant audio inactivity seconds                                                                                                                  | Same value                                                                        |
| `ASSISTANT_PUBLICATION_SECONDS`           | Optional; feature-dependent; `0.5`; string                                                                                                                      | Assistant publication seconds                                                                                                                       | Same value                                                                        |
| `ASSISTANT_TURN_SECONDS`                  | Optional; feature-dependent; `60`; integer (bounds enforced by runtime)                                                                                         | Assistant turn seconds                                                                                                                              | Same value                                                                        |
| `ASSISTANT_BARGE_IN_ENABLED`              | Optional; feature-dependent; `false`; boolean true/false                                                                                                        | Explicit assistant barge in activation gate; false does not grant processing consent                                                                | Same value                                                                        |
| `ASSISTANT_BARGE_IN_ACTIVATION_SECONDS`   | Optional; feature-dependent; `0.8`; string                                                                                                                      | Assistant barge in activation seconds                                                                                                               | Same value                                                                        |
| `ASSISTANT_BARGE_IN_SILENCE_SECONDS`      | Optional; feature-dependent; `1.5`; string                                                                                                                      | Assistant barge in silence seconds                                                                                                                  | Same value                                                                        |
| `ASSISTANT_MAX_OUTPUT_TOKENS`             | Optional; feature-dependent; `2048`; integer (bounds enforced by runtime)                                                                                       | Assistant max output tokens                                                                                                                         | Same value                                                                        |
| `ASSISTANT_API_URL`                       | Optional; feature-dependent; `http://127.0.0.1:5000`; origin/URL as shown; no embedded credentials except PostgreSQL URLs                                       | Assistant api url                                                                                                                                   | host http://127.0.0.1:5000; Docker http://api:5000                                |
| `ASSISTANT_LIVEKIT_URL`                   | Optional; feature-dependent; `ws://127.0.0.1:7880`; origin/URL as shown; no embedded credentials except PostgreSQL URLs                                         | Assistant livekit url                                                                                                                               | host ws://127.0.0.1:7880; Docker ws://livekit:7880                                |
| `ASSISTANT_OPENAI_API_KEY`                | Optional staged secret                                                                                                                                          | Restricted project key for India Responses                                                                                                          | Secret manager                                                                    |
| `ASSISTANT_OPENAI_MODEL`                  | Optional model ID                                                                                                                                               | Reviewed Responses model such as `gpt-6-luna`                                                                                                       | Same value                                                                        |
| `ASSISTANT_OPENAI_SPEECH_API_KEY`         | Optional staged secret                                                                                                                                          | Dedicated restricted Speech project key                                                                                                             | Secret manager                                                                    |
| `ASSISTANT_OPENAI_SPEECH_MODEL`           | Optional model ID                                                                                                                                               | Reviewed Speech model                                                                                                                               | Same value                                                                        |
| `ASSISTANT_OPENAI_SPEECH_REGION`          | Optional, `us` or `eu`                                                                                                                                          | Explicit processing region for Speech                                                                                                               | Same value                                                                        |
| `ASSISTANT_OPENAI_VOICE`                  | Optional voice ID                                                                                                                                               | Voice confirmed for the speech model                                                                                                                | Same value                                                                        |
| `AGENTS_ENABLED`                          | Optional; feature-dependent; `false`; boolean true/false                                                                                                        | Explicit agents activation gate; false does not grant processing consent                                                                            | Same value                                                                        |
| `FACILITATION_ENABLED`                    | Optional; feature-dependent; `false`; boolean true/false                                                                                                        | Explicit facilitation activation gate; false does not grant processing consent                                                                      | Same value                                                                        |

## `services/collaboration/.env`

Copy-paste template (replace marked secrets, or let setup write this file):

```dotenv
# Local API-backed development. Use the same random grant/service key in the API
# and collaboration process; keep it out of browser-visible configuration.
NODE_ENV=development
COLLABORATION_HOST=127.0.0.1
COLLABORATION_PORT=1234
COLLABORATION_API_URL=http://127.0.0.1:5000
COLLABORATION_GRANT_SECRET=replace-with-the-same-local-api-grant-secret
# Set NEXT_PUBLIC_COLLABORATION_URL=ws://127.0.0.1:1234 in the web environment.
# Configure COLLABORATION_CONTROL_URL on the API to this daemon's private HTTP origin.
# Keep /internal/notes-command private at the reverse proxy; it requires the service secret.

# Optional isolated dev-* fixtures only; unused by canonical API-backed authorization.
# COLLABORATION_DEV_TOKEN=
```

| Exact variable               | Required / local value and format                                                                                                                        | Purpose / credential source                                                                       | Host versus Docker                                 |
| ---------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- | -------------------------------------------------- |
| `NODE_ENV`                   | Default supplied; override optional; `development`; string                                                                                               | Runtime validation and production guard mode                                                      | Same value                                         |
| `COLLABORATION_HOST`         | Required for canonical setup; `127.0.0.1`; string                                                                                                        | Collaboration host                                                                                | 127.0.0.1 on host; 0.0.0.0 inside container        |
| `COLLABORATION_PORT`         | Required for canonical setup; `1234`; integer (bounds enforced by runtime)                                                                               | Collaboration port                                                                                | Same value                                         |
| `COLLABORATION_API_URL`      | Required for canonical setup; `http://127.0.0.1:5000`; origin/URL as shown; no embedded credentials except PostgreSQL URLs                               | Collaboration api url                                                                             | host http://127.0.0.1:5000; Docker http://api:5000 |
| `COLLABORATION_GRANT_SECRET` | Required for canonical setup; `replace-with-the-same-local-api-grant-secret`; secret; independently generated 64 hex characters unless provider supplied | Shared API/collaboration service authentication and scoped grants; generate independently locally | Same value                                         |
| `COLLABORATION_DEV_TOKEN`    | Optional; unset; >=16 nonblank characters                                                                                                                | Isolated dev-\* sessions only; canonical mode uses API grants and does not need this              | Same                                               |

## Compose-owned settings with no extra env file

`MOTO_S3_CUSTOM_ENDPOINTS` declares the two local simulator endpoints; `MP_DATABASE=/data/mailpit.db` persists captured mail. `LIVEKIT_KEYS` is rendered by Compose from the two existing API key settings and never committed. `NEXT_TELEMETRY_DISABLED=1` avoids telemetry in the web container. PostgreSQL credentials map to the restricted roles described above. These are service/runtime implementation settings in `infra/compose.yaml`, not additional application variables. No Redis client exists, so there is no REDIS_URL to fill in; internal endpoint for manual tools is redis:6379 and host endpoint is 127.0.0.1:6379. Uvicorn host/port are CLI arguments, not invented Python settings.

## External setup and flags

Local email/password auth, private Moto protocol tests, scoped collaboration and local media need no cloud account. Existing Google sign-in credentials are preserved; both GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET are needed to enable sign-in, with the exact Better Auth callback at the localhost:3000 public origin. Calendar, Drive, Gmail and Meet each use their separate existing OAuth clients/scopes; do not reuse sign-in permissions as connector consent. Optional GitHub/Notion/Slack/Jira settings belong only in apps/api/.env. Keep all real-read/action/webhook flags false and operator approval unset during this task. R2 credentials come from Cloudflare R2 bucket-scoped S3 API tokens and are optional until intentional external deployment/testing.
Knowledge processing additionally needs ClamAV (knowledge profile), API Ed25519 signing configuration, the worker public-key trust map, explicit read-only container key mounts, and the existing source/processing policy gates. Do not enable it merely because worker health passes. Embeddings additionally require approved DB provider/region/pricing/workspace policies and exact-version/query approvals. Deepgram transcription remains off; India endpoint and required opt-out stay enforced. India assistant execution requires the configured operator deployment and meeting grant. See the [AI provider runbook](../docs/setup/ai-provider-operations.md). The default stack does not require these optional keys. See existing [service authentication](../docs/architecture/service-authentication.md), [knowledge](../docs/architecture/knowledge.md), [transcription](../docs/architecture/transcription-pipeline.md), and [connector](../docs/architecture/connectors-and-approvals.md) contracts for activation requirements.
Test-only overrides (for example LIVEKIT_TRANSCRIPTION_TEST_URL and KNOWLEDGE_TEST_SCANNER_PORT) remain in CI/test fixtures and are not required runtime configuration. Toolchain options such as UV_CACHE_DIR, PATH and NODE_OPTIONS are process/tool settings, not business application settings.

## Integration-test prerequisites

`KNOWLEDGE_TEST_SCANNER_PORT=55446` is a command environment value for the existing
API database tests and `.github/workflows/ci.yml`, not an application startup setting.
Use the [temporary scanner/browser workflow](README.md#database-and-browser-integration-tests),
which also frees port 3000 for the existing RLS browser fixture. The normal ClamAV
knowledge profile must not use the EICAR-only test fixture. No test enables paid
providers or changes processing flags on the running services.
