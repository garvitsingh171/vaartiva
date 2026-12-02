# Repository architecture audit (2026-12-02)

This records the pre-refactor `main` checkout at `4f4b257`. The working tree was clean. Product documents describe intended behavior; the code currently implements foundations only.

## Original layout and runtime inventory

```text
apps/api/                 Express health API and HTTP error handling
apps/web/                 Next.js App Router foundation page
apps/collaboration/       Hocuspocus development WebSocket server
services/ai-worker/       FastAPI health service
packages/database/        Prisma schema, SQL migration, generated client, integration tests
packages/contracts/       OpenAPI, JSON event schemas, fixtures, generated types
packages/typescript-config/  TypeScript presets
design/tokens/            Published design token workspace
design/UI_KIT_PREVIEW.html Static design preview
infra/                   PostgreSQL Compose, init scripts, Dockerfiles
docs/                    Product and engineering documents
```

Only the web, API, collaboration server, AI worker, and PostgreSQL are runnable today. The API imports the database package only to disconnect on shutdown; no business route uses it. `infra/compose.yaml` runs PostgreSQL alone. LiveKit, Redis, BullMQ, object storage, meeting operations, auth, AI processing, persistence for collaboration, and mobile tooling are planned or deferred.

## Verified defects and mismatches

| Evidence | Finding |
| --- | --- |
| `packages/database/package.json`, `apps/api/src/server.ts` | Durable business persistence is a separate workspace despite the API being its sole intended consumer. The shutdown import makes the API build depend on that workspace's generated output. |
| `apps/collaboration/server.mjs` | One shared development token and `dev-` prefix grant all development documents; production mode is not rejected. There is no API-issued scoped authorization, persistence, or explicit shutdown. |
| `package.json`, `infra/docker/node.Dockerfile` | Collaboration and design tokens have paths that contradict their owning layers. The Docker dependency stage omits the database manifest although the API declares it, so frozen workspace installation cannot satisfy that graph. |
| `apps/api/README.md`, `docs/architecture/database-architecture.md`, `docs/architecture/adr/ADR-0002-database-migration-authority.md` | Documentation presents the database as a separate owner. ADR-0002's Prisma authority remains valid, but its package location must be superseded. |
| `package.json`, `apps/collaboration/package.json` | Root test/typecheck commands skip collaboration because it has no such scripts. A zero-task workspace is not validation. |
| `packages/database/prisma/schema.prisma`, initial migration | `MeetingParticipant.workspaceMemberId` is mandatory, so restricted guests and the non-human AI participant cannot be represented without falsely granting workspace membership. Reconnection should remain a separate presence/session concept. |
| `packages/database/tests/database.test.mjs` | The test protects against targeting a nonlocal or non-`_test` database, but requires `TEST_DATABASE_URL`; the baseline root test failed in this checkout without a configured test database. |
| `README.md` | The repository map described `infra` as reserved even though PostgreSQL Compose and Dockerfiles were already tracked. |

The initial migration's normalized-email unique index, partial active-membership index, scoped composite foreign keys, active-owner constraint trigger, active-member triggers, timestamp triggers, lifecycle checks and pgvector extension are real protections. Their SQL must remain byte-for-byte unchanged. A foreign key still does not authorize an API request.

No second database client initialization or duplicate design-token source was found. The `ui`, `utils`, and `eslint-config` directories contained only placeholder READMEs and no consumers. The contracts package held the actual OpenAPI, event schemas, fixtures, generated types and tests and therefore stays. Product documentation usually labels future functionality as proposed; the implemented health routes and static web page should not be mistaken for the planned meeting platform.

## Preferences, proposals, and deferred product decisions

Moving Prisma into `apps/api`, collaboration into `services/collaboration`, and tokens into `packages/design-tokens` is the approved organizational preference. It does not imply new business features. Guest identity, invitation proof, admission, revocation of active sessions, AI service identity, recurring meetings, meeting visibility, retention windows, and auth provider mapping require explicit contracts before forward schema migrations. The future data model is in [database architecture](./database-architecture.md).

## Baseline validation

`bun run check`: PASS (format and five TypeScript tasks; collaboration had no typecheck task). `bun run test`: FAIL at database suite; no usable test database configuration in this checkout. Contracts passed before the failure. `docker compose --env-file infra/.env -f infra/compose.yaml config --quiet`: PASS. These results do not establish database migration compatibility or image build success.
