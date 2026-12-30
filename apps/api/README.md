# Vaartiva Business API

The business API is the server-side authority for authentication, account authorization, protected
data access, meeting lifecycle operations, LiveKit token issuance, and approved communication with
AI services. VRT-027 implements Better Auth and account operations; meeting, media-session, and
agenda management live under `src/modules/meeting/`. The API also issues short-lived scoped notes
grants and exposes internal snapshot read/write routes; it owns all authorization and binary Yjs
snapshot persistence. The collaboration service never connects directly to PostgreSQL. See
`../../docs/architecture/meeting-management.md` for route and permission details.

## Structure

```text
src/config/       Runtime environment parsing and validation
src/routes/       Process liveness route
src/auth/         Better Auth and verified-session middleware
src/modules/account/  Profile, preferences, and avatar routes
src/modules/meeting/ Meetings, admissions, agenda APIs, and media-session operations
src/database/     Lazy Prisma client and generated code (generated code ignored)
src/integrations/object-storage/  Lazy S3-compatible client for MotoServer or R2
prisma/          Schema and forward-only migration history
tests/database/  Disposable PostgreSQL integration tests
tests/storage/   MotoServer object storage integration tests
src/middleware/   Not-found and sanitized error responses
src/app.ts        Side-effect-free Express application factory for tests and runtime
src/server.ts     Runtime configuration, HTTP listener, and graceful shutdown
tests/            Node.js test-runner suites using Supertest
```

`app.ts` configures and returns an Express application without listening on a port or initializing
external services. `server.ts` is the executable entry point: it validates configuration, creates
the HTTP listener, reports startup failures, and handles SIGINT/SIGTERM with a bounded shutdown.

Specialized agent executions pin model/prompt configuration references in existing
usage metadata on queue, signed dispatch, completion and retry/recovery. Only the
preserved local release is eligible; provenance conveys no additional authority.
Synthetic confidentiality evaluation uses compiled API services and disposable
PostgreSQL fixtures via `scripts/evaluate-confidentiality.mjs`, invoked by the
common Python runner. It requires an explicit loopback `_test` database and has no
production debug endpoint. See the [evaluation operating guide](../../docs/architecture/ai-evaluation.md)
and [validation report](../../docs/architecture/ai-evaluation-report.md).

## Prerequisites and installation

- Bun 1.3.14, matching the repository's pinned package manager.
- Node.js 22.13.0 or newer.

From the repository root, install JavaScript dependencies with the shared lockfile:

```bash
bun install --frozen-lockfile
```

## Environment

Copy the example to a local, ignored environment file when desired:

```bash
bun run infra:setup
```

| Variable   | Default       | Meaning                                                                 |
| ---------- | ------------- | ----------------------------------------------------------------------- |
| `PORT`     | `5000`        | Integer HTTP port from 1 through 65535                                  |
| `HOST`     | `127.0.0.1`   | Bind address; set to `0.0.0.0` when explicitly required by a deployment |
| `NODE_ENV` | `development` | `development`, `test`, or `production`                                  |

The development and production scripts use Node's optional environment-file support, so this
configuration works with both TypeScript development execution and compiled JavaScript. The health endpoint needs no database connection. Database operations use `DATABASE_URL`; Prisma CLI
loads `infra/.env` for migration URLs when present. Never put those URLs in public web variables.

The example also configures local MotoServer with dummy credentials. Storage is optional until a
file feature uses it; a partial storage configuration or unsafe production provider fails API
startup. See the [object storage guide](../../docs/architecture/object-storage.md) for all
`OBJECT_STORAGE_*` variables, Cloudflare R2 setup, security requirements, and smoke tests.

## Development and production

Run the API through Turborepo from the repository root:

```bash
bun run dev --filter=@vaartiva/api
bun run lint --filter=@vaartiva/api
bun run typecheck --filter=@vaartiva/api
bun run test --filter=@vaartiva/api
bun run build --filter=@vaartiva/api
```

The development script runs Node.js with `tsx` watch mode. The production build emits ESM JavaScript
to `apps/api/dist`; start it with:

```bash
bun run start --filter=@vaartiva/api
```

The compiled entry point runs with Node.js and does not require `tsx` or TypeScript at runtime. For
production startup from the repository root:

```bash
cd apps/api
bun run start
```

## Health endpoint

`GET /health` is an unauthenticated process-level liveness endpoint. It does not contact a database
or any other service. A successful response is HTTP 200 with JSON content type:

```json
{
  "status": "ok",
  "service": "vaartiva-api"
}
```

Unknown routes return a stable 404 JSON response. Malformed JSON returns 400, oversized JSON
returns 413, and unexpected errors return a generic 500 response without internal details.

## Verification

The test suite uses Node's built-in test runner and Supertest, and does not need a running API,
database, Redis, LiveKit, AI credentials, or network services. Run the API checks from the root with
the filtered commands above. Repository-wide formatting and workspace checks are available as:

```bash
bun run format:check
bun run check
```

## Current limitations

This is an application foundation, not a complete production-hardened API. Meeting lifecycle,
LiveKit integration, AI service calls, deployment configuration, and production observability are deferred. The
API must remain the authoritative boundary for future protected business operations; clients must
not be treated as trusted sources of identity or permissions.

Prisma and migrations are owned here; see [DATABASE.md](./DATABASE.md). The API still has no
media or AI business routes. Meeting management endpoints and restricted database requirements are documented in [meeting management](../../docs/architecture/meeting-management.md). The client is lazy and is disconnected on server shutdown.

## Resilient meeting artifacts

Notes history and structured decisions reuse the meeting module, current policy engine and
transaction-local RLS context. The API remains the only Prisma owner. Configure
`COLLABORATION_CONTROL_URL` for live checkpoints/restores and `NOTES_CHECKPOINT_INTERVAL_SECONDS`
(default 60, range 30..3600). The existing daemon has no database credential. Apply the forward
artifact migrations through the normal explicit migration workflow; deploy API, daemon and web
together because document grants and provider bindings now require a generation.

`bun run db:test` also starts the actual daemon and Next.js development server on the configured
localhost test origin (port 3000) and drives three Chrome contexts through Playwright. Keep that port
free. Install a browser with `bunx playwright install chromium` inside `apps/web`; an installed `/usr/bin/google-chrome` or
`PLAYWRIGHT_CHROMIUM_EXECUTABLE` can be used locally. Tests use disposable databases and restricted
roles and clean up their processes. Screenshots are written to `/tmp/vaartiva-browser-failure-*.png`
on failure. See the [operating contract](../../docs/architecture/meeting-recovery-and-decisions.md)
and [implementation report](../../docs/architecture/resilience-implementation-report.md).

For the supplemental real-SFU recovery check, set
`LIVEKIT_TEST_IMAGE=livekit/livekit-server:v1.13.10` when running `bun run db:test` with the isolated
`TEST_DATABASE_URL`. This requires Docker and free loopback ports 57880–57881 TCP and 57882 UDP.
The fixture uses synthetic devices and a labeled disposable SFU. It verifies SDK recovery,
muted/off preferences, participant identities, and guest admission. The guest preview checks that
typing updates the avatar without moving the name field. CI enables this check.

Notes sync messages now pass through the service-only `/internal/collaboration/documents/:id/access`
check before application; live connections also revalidate every five seconds. Read revocation is
bounded by that interval plus the access request deadline. Existing edit grants cannot write after
meeting completion. Personal exports include collaboration attribution metadata through
`vaartiva_export_collaboration_activity`, callable only by the leased privacy processor.

## Tasks, polls and private workspace files

The API owns relational tasks, transactional polls, canvas snapshots and private file metadata,
comments and mentions. See [the domain and operating guide](../../docs/architecture/collaborative-workspace.md)
for permissions, routes, limits, deployment and retention. Prisma remains solely in this runtime.
Run `bun run files:cleanup` with the existing restricted `PRIVACY_DATABASE_URL` and private storage
configuration to recover expired uploads and retry deletions. Configure all three WORKSPACE file
settings from `.env.example`; no browser storage credentials or presigned upload grants are used.
Database/browser tests now require isolated Moto storage as well as PostgreSQL.

## Meeting agents and recovery

Meeting-scoped logical identities, the shared public speaking floor, read-only
owner delegation and private whisper destinations reuse the meeting module and
existing execution processor. `MULTI_AGENT_ENABLED=false` is the default and
production activation is rejected. Private audio and unattended representation
remain disabled. See [operation, migration and recovery instructions](../../docs/architecture/multi-agent-coordination.md).

### Synthetic connectors and private action approvals

See [connector architecture and validation limits](../../docs/architecture/connectors-and-approvals.md)
and [the implementation report](../../docs/architecture/connector-implementation-report.md).
The development-only reference connector is disabled by default. No real OAuth
provider is configured and approval never executes an external action.

### Approval-gated action execution (VRT-140–144)

API-owned PostgreSQL executions consume stored, human-approved proposals and invoke
the existing task service or allowlisted GitHub App/Calendar adapters. Local provider
simulation is the default; production activation is refused. Run bounded background
processing with `bun run actions:process --batch=10` using restricted runtime/privacy
identities. See [architecture, environment flags, setup and recovery](../../docs/architecture/action-execution.md)
and [verification evidence and limitations](../../docs/architecture/action-execution-implementation-report.md).

### Productivity connectors (VRT-145–149)

The existing integration module supports reviewed Notion child pages, app-authorized
Drive snapshot imports, Slack summary/task notifications, Jira Cloud issues and Gmail
drafts. All new real publication/import remains blocked pending independent external
audience/transfer and snapshot-retention policy. Synthetic flows use the same existing
approval, queue and knowledge ingestion/scanning paths. See [setup, scopes and recovery](../../docs/architecture/productivity-connectors.md)
and [verification evidence](../../docs/architecture/productivity-implementation-report.md).

### Connector synchronization and external meeting adapters

Webhook verification, explicit resource metadata sync, private activity/history/audit and
Google Meet metadata/synthetic imports reuse the integration module. New flags default
off; real artifact processing and Zoom RTMS remain blocked. See the
[operating guide](../../docs/architecture/connector-sync-and-external-meetings.md),
[validation report](../../docs/architecture/sync-external-meetings-implementation-report.md)
and [RTMS feasibility](../../docs/architecture/zoom-rtms-feasibility.md).

## Workspace AI governance

Workspace settings now expose authenticated owner preference management through the
existing workspace router. See [governance contracts, RLS and local setup](../../docs/architecture/workspace-ai-governance.md).
`ai:authorize-local` is deployment tooling with a separately restricted local migration
target, never an HTTP request-handler connection or an external-provider approval API.
