# Repository restructuring report (2026-12-02)

## 1. Executive summary

The clean `main` checkout at `4f4b257` was restructured without a commit. Prisma and its unchanged migration history now belong to the Express API. Hocuspocus is an independent TypeScript service. Design tokens are a shared package. The JavaScript root check, isolated PostgreSQL suite, contracts checks, and Python checks pass. Docker images could not be built because required base images were absent locally and registry access timed out.

## 2. Initial problems and evidence

The [pre-refactor audit](./repository-audit.md) records the original evidence. Key defects were the API's runtime dependency on `packages/database` (`apps/api/src/server.ts`), the shared-token collaboration server with no production guard (`apps/collaboration/server.mjs`), the Dockerfile's missing database workspace manifest despite a frozen install (`infra/docker/node.Dockerfile`), and root checks that executed no collaboration tests or typecheck (`apps/collaboration/package.json`). The initial roster schema required workspace membership for every participant, conflicting with restricted guests and AI participants (`packages/database/prisma/schema.prisma`). The root database suite initially failed without a configured `TEST_DATABASE_URL`.

## 3. Original and final trees

```text
Original                         Final
apps/web/                        apps/web/
apps/api/                        apps/api/prisma/, src/database/, tests/database/
apps/collaboration/              services/collaboration/
services/ai-worker/              services/ai-worker/
packages/database/               (removed)
packages/contracts/              packages/contracts/
packages/typescript-config/      packages/typescript-config/
design/tokens/                   packages/design-tokens/
design/UI_KIT_PREVIEW.html        docs/design/UI_KIT_PREVIEW.html
packages/ui/, utils/,            (unused placeholder directories removed)
  eslint-config/
infra/, docs/, .github/          infra/, docs/, .github/
```

The final tracked tree has no active `packages/database`, `apps/collaboration`, or mobile application. Generated Prisma code is ignored at `apps/api/src/database/generated/`.

## 4. File disposition

- **Moved:** Prisma schema, config, migration directory, client, integration tests, and database guide into `apps/api`; collaboration package and entry point into `services/collaboration`; token source/exports into `packages/design-tokens`; design guide and preview into `docs/design`.
- **Removed:** old database package manifest/build configs/index, JavaScript collaboration entry point, and three placeholder package READMEs.
- **Created:** root `AGENTS.md`, ADR-0003, this report, audit, dependency rules and check script, collaboration TypeScript config/server/tests/docs/environment example, and API database guide.
- **Modified:** root/API/collaboration workspace scripts and lockfile, API shutdown import, Dockerfile, CI, ignore files, README/navigation, architecture/security/infrastructure/design docs, and web build command.

## 5. Architectural decisions

[ADR-0003](./adr/ADR-0003-repository-ownership.md) assigns durable data to the API and realtime editing to a separate service. It explicitly supersedes ADR-0002's package location while preserving Prisma as the sole migration authority. Shared packages contain only contracts, TypeScript presets, and design tokens. The API still owns identity, authorization, business state and migrations; a specialist service cannot acquire those privileges by importing code. No new business routes or infrastructure services were introduced.

## 6. Database model findings

The [database architecture](./database-architecture.md) audits all five foundational models and gives a staged roadmap. The initial SQL already enforces normalized email uniqueness, active membership uniqueness, cross-workspace composite FKs, an active owner, active meeting memberships, timestamp updates and meeting timestamp consistency. It does not express restricted guest identity, non-human AI identity, invitations, admission/revocation, or media connection sessions. Meeting status transitions, recurring schedule rules, auth-provider mapping and deletion policy need further decisions. Database integrity is not API authorization.

## 7. Database corrections implemented

Ownership and generated output paths were corrected. The lazy, process-level client and shutdown behavior are preserved. The existing SQL schema was not changed. The database tests now assert the applied checksum and exercise a database whose migration was first applied from a simulated former layout before the API-owned path deploys.

## 8. Deferred database decisions

No guest, AI, invitation, or recurrence columns were invented. A nullable `workspaceMemberId` alone would permit a participant with no validated principal. A forward migration needs reviewed guest proof, host admission, revocation, service identity and retention contracts. The recommended next PR is a product/security decision and narrow forward migration for meeting-scoped participant identity and invitations, with API authorization tests.

## 9. Migration safety

The initial migration SQL SHA-256 before and after relocation is `768c8abb8cf0096894396699d77e0ba385c224c3e8ae222f7243b0e8038d3740`; `migration_lock.toml` is likewise unchanged (`1db17a8d051aa136110736752c5e1f8b7ed92b6ea8e803112fbbe2497047c210`). No reset, `db push`, volume deletion or application-database migration was run. Three disposable database tests passed: fresh migration, repeat deploy/status/diff and constraints; former-layout migration-history compatibility; and expected invalid migration failure. The test URL guard requires a local `_test` base database and uses randomly named temporary databases.

## 10. Workspaces and dependencies

`bun.lock` now maps `apps/api`, `apps/web`, `services/collaboration`, `packages/contracts`, `packages/design-tokens`, and `packages/typescript-config`. Prisma/pg dependencies moved into the API manifest without version upgrades. Collaboration gained only the repository's existing TypeScript/ESLint/tsx tool versions. The dependency graph is web → tokens/config; API → Prisma/pg/Express/config; collaboration → Hocuspocus/Yjs/config; contracts → config; tokens → config. The Python worker remains uv-managed and outside Bun. The source/manifest boundary script checks that web and collaboration cannot own Prisma or `pg`, and shared packages cannot depend on applications.

## 11. Docker and CI

The Node Dockerfile copies all current manifests for frozen installation, copies API Prisma inputs before generation, builds collaboration TypeScript, and sets its container host explicitly. Compose still runs only PostgreSQL at host `127.0.0.1:55432`, with a persistent named volume. CI invokes the API-owned database commands and collaboration lint/typecheck/test/build. The web build now chooses Next.js webpack: the unchanged Turbopack command failed in this restricted environment when its CSS worker tried to bind a local port; webpack production build passed. Docker image builds remain unverified because the Dockerfile frontend and runtime base images could not be fetched.

## 12. Permanent agent rules

Root `AGENTS.md` requires status/tree/docs inspection, owner identification, reuse of existing implementations, API-owned Prisma, service-owned collaboration, Bun/uv, mobile deferral, immutable applied migrations, security/tenant constraints, real target validation, and honest reporting. No duplicate per-service agent files were needed.

## 13. Documentation reviewed and updated

Reviewed: root and app/package/infrastructure READMEs; PRD, MVP scope, feature and release gates; all architecture and ADR documents; authorization/data-classification/AI/retention policies; privacy/consent and security threat models; web-first operations, journeys/state matrix, and mobile recovery. Updated navigation, system context, trust boundaries, database architecture, design links/preview, infrastructure, CI guide, API/web guides, and ADR history. Product vision remains labeled planned; the current runtimes expose health/development foundations only.

## 14–15. Validation commands and results

| Command | Result | Evidence / limit |
| --- | --- | --- |
| `bun install --frozen-lockfile` | PASS | 476 installs checked across 554 packages; no changes. `TMPDIR` was set to writable `/tmp`. |
| `bun run check` | PASS | Format, boundaries, 4 lint tasks, 5 typecheck tasks, 3 test tasks (11 API, 2 collaboration, 16 contracts assertions), and 3 build tasks including web production build. Ran with local socket access for Express tests. |
| `bun run db:generate`, `bun run db:validate` | PASS | Prisma 7.8.0 generated the API-local client; schema valid. |
| `bun run db:test` | PASS | Three isolated PostgreSQL tests including fresh/repeat deploy, status, diff, custom constraints, checksum and former-history compatibility. Compose created `infra_postgres_data` for this run; PostgreSQL was stopped afterward and the volume preserved. |
| `bun run --cwd packages/contracts generate:check` | PASS | Generated TypeScript current. |
| `uv sync --locked --offline`; `uv run --locked --offline ruff check .`; `ruff format --check .`; `pytest`; `python scripts/export_openapi.py --check` | PASS | 15 Python tests; lint/format and OpenAPI export current. `UV_CACHE_DIR` pointed to writable `/tmp`. |
| `docker compose --env-file infra/.env -f infra/compose.yaml config --quiet` | PASS | Valid Compose configuration. PostgreSQL reached healthy status for disposable tests. |
| `docker build -f infra/docker/node.Dockerfile --target api .` | FAIL | Registry request for Dockerfile frontend timed out; required base images were not cached. Dockerfile execution did not begin. |
| `docker build` collaboration/AI worker targets | NOT RUN | Same missing base-image/registry condition; no useful retry. |
| API/collaboration container startup and live WebSocket authentication | NOT RUN | Images unavailable. Auth policy helper and production refusal are unit tested. |
| Remote GitHub Actions workflow | NOT RUN | No commit, push, or remote CI invocation. |

Initial baseline `bun run check` passed before changes, but it did not exercise collaboration. Initial baseline `bun run test` failed at the database suite without a configured test URL. Before the webpack selection, the default `next build` failed with Turbopack's restricted port bind; `next build --webpack` passed and is now the workspace build command.

## 16. Developer commands

From a clean checkout: `bun install --frozen-lockfile`, `bun run check`, and the AI-worker uv commands in its README. For database integration, set a local `TEST_DATABASE_URL` ending in `_test`, start PostgreSQL using [infra setup](../../infra/README.md), then run `bun run db:test`. Review the target before any `bun run db:migrate:deploy`. When registry access is available, build the three Docker targets listed in the infrastructure README and test their health/startup.

## 17. Remaining limits and technical debt

Docker image builds and container behavior are unverified. Collaboration authorizes development documents with a shared token and refuses production mode; it has no persistence, API-issued grant, or revocation channel. The API has no protected business routes. Guest/AI roster design, auth, consent persistence, retention, media/queue/storage integrations and recurring meetings remain future work. Existing Compose uses a single development database owner role. The root JavaScript check does not run the uv worker or PostgreSQL integration tests; those remain explicit commands.

## 18. Recommended next PR

Approve the meeting-scoped identity and admission contract for registered members, restricted guests and AI service participants. Then add its reviewed forward migration, API authorization endpoints and tests for invite expiry, host admission, revocation, cross-workspace rejection and reconnection without duplicate durable roster identities.
