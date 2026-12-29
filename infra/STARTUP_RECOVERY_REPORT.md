# Local startup recovery — 2026-12-28

The canonical Docker stack is healthy at `http://localhost:3000`. The API starts on
5000 and authenticated API-to-worker connectivity succeeds. No external provider,
deployment approval or participant consent was enabled during recovery.

## Confirmed causes

Discovery began on clean branch `main`, commit `7acd629`, after PR #108 merged.
Docker context `desktop-linux` uses the local Unix Docker Desktop socket. The
existing Compose project is `vaartiva`; PostgreSQL 17.12 uses the existing
`vaartiva_postgres_dev_v1` volume and host port 5433. Both API database connections
resolve to that same `postgres:5432/vaartiva` database with their separate restricted
business/auth identities.

The old Node image, created December 26, contained **100** migrations and no
`20270310000000_workspace_ai_governance` file. Its old db-init logs therefore said
“No pending migrations,” while the API's live source mount already referenced the
new relation in its mandatory restricted-runtime check. A read-only
`to_regclass('public.ai_deployment_authorizations')` returned null. The database had
100 successful migrations; every stored checksum matched the checkout, with no
failed, rolled-back or missing historical entry.

Port 3000 belonged to `vaartiva-web-1`. A separate repository-root `npm run dev`
process and its descendants started a second Next.js server on 3001. That exact
host process tree was terminated; unrelated services, including host PostgreSQL on
5432, were retained. Port 3001 is no longer listening.

The new db-init configuration also invoked `migrate:local`, which combined schema
migration with deployment-authorization provisioning/revocation and could restrict
existing synthetic policies. Compose now invokes `migrate:deploy` only. The existing
`ai:authorize-local` CLI remains the separate, explicitly authorized operator action.

## Safe migration and preservation

Application traffic was stopped before backup and migration. Protected artifacts
are in ignored `infra/backups/startup-repair-2026-12-28T08-45-08-097Z/` (directory
0700, database/role backup files 0600):

- `vaartiva.dump`: custom-format database archive, 1,319,660 bytes; `pg_restore
--list` successfully read its contents.
- `roles.sql`: private cluster-role backup, 7,708 bytes.
- `before.json` and `after-migrations.json`: counts and deterministic row
  fingerprints for the 91 pre-existing public tables, without exposing row contents.
- `secret-file-hashes.json`: fingerprints of the existing environment files and
  service-auth files. Every fingerprint remained unchanged after migration.

After rebuilding db-init, Prisma correctly reported three pending files:

1. `20270309000000_pending_guest_withdrawal` — scoped guest withdrawal function.
2. `20270310000000_workspace_ai_governance` — additive metadata/table/functions,
   scoped grants, RLS and policy restriction triggers.
3. `20270311000000_facilitation_restriction_versioning` — forward guard replacement
   allowing independent revocation without replacing unrelated consent versions.

All were reviewed and applied through Prisma Migrate. No historical migration was
rewritten. Final status is **103 successful migrations, none pending**, all 103
checksums match, and `diff:check` reports **No difference detected**.

All **90 pre-existing data tables** matched their original fingerprints after
migration; only `_prisma_migrations` intentionally changed. Before browser fixtures,
the original 3 users, 2 workspaces, 2 meetings and all other existing records were
unchanged. No volume was deleted or replaced. PostgreSQL, Moto, Mailpit, LiveKit and
optional Redis containers stayed in place; existing object-storage memory was retained.

The browser check subsequently added one labeled synthetic account, its personal
workspace and one labeled synthetic organization through normal application flows.
Final counts are 4 users, 4 workspaces and the original 2 meetings. Policies,
deployment authorizations and processing consents remain **zero**. These new test
records were retained. Their generated test credentials, browser report and screenshot
are private files in the same ignored backup directory.

Prisma Client 7.8.0 was regenerated through the API service into the existing
`vaartiva_api_generated_v1` volume. The running API sees `AiDeploymentAuthorization`
in the generated client. Schema validation and database/schema comparison passed.

## Verification

| Check / command                                                                         | Actual result                                                                                                                                                                                                                                   |
| --------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `docker compose build db-init`                                                          | Rebuilt image includes all 103 migrations.                                                                                                                                                                                                      |
| `docker compose run --rm db-init bun run migrate:status` before deployment              | Exit 1, correctly listing the three pending files.                                                                                                                                                                                              |
| `docker compose run --rm db-init`                                                       | All three forward migrations applied.                                                                                                                                                                                                           |
| `docker compose run --rm --no-deps api bun run generate`                                | Existing mounted client generated successfully.                                                                                                                                                                                                 |
| `docker compose up -d --build`                                                          | Canonical stack rebuilt/recreated successfully; db-init and storage-init exit 0.                                                                                                                                                                |
| Final `migrate:status` and `diff:check` through db-init                                 | Up to date; no schema difference.                                                                                                                                                                                                               |
| API/worker `/health`, `bun run infra:smoke`                                             | API, worker, web, Mailpit, LiveKit and collaboration WebSocket checks pass.                                                                                                                                                                     |
| `docker compose exec -T api node --import tsx scripts/smoke-ai-worker.ts`               | Authenticated Ed25519 connectivity succeeds.                                                                                                                                                                                                    |
| Governance catalog                                                                      | Relation, 3 constraints, RLS, metadata/restriction triggers and scoped definer functions exist. App/auth/privacy have no direct read on the deployment table; app has no direct insert privilege. Required scoped function grants exist.        |
| `bun run --cwd apps/api build`, `lint`, `typecheck`, `validate`                         | Pass.                                                                                                                                                                                                                                           |
| `bun run --cwd apps/api test` with local socket access                                  | 182 tests pass, including the new migration-only startup regression. Initial restricted-sandbox execution failed four HTTP test files; rerun with socket access passed all tests.                                                               |
| `node --env-file=../../infra/.env --test tests/database/workspace-ai.test.mjs` from API | 4 pass on disposable databases: owner-only/CAS/RLS/audit, scope/retention/consent, approved synthetic mock request/revocation, independent facilitation revocation.                                                                             |
| `node --test tests/workspace-ai-browser.node.mjs` from web                              | Existing synthetic browser regression passes.                                                                                                                                                                                                   |
| Live Playwright browser on port 3000                                                    | Registration, local email verification, password sign-in, personal workspace, organization creation, both settings pages, repeat sign-in and persisted navigation pass. Missing-approval PATCH returns 409; anonymous settings GET returns 401. |
| Architecture, focused formatting and `git diff --check`                                 | Pass.                                                                                                                                                                                                                                           |

Initially, the API was unhealthy; the Docker web, worker, collaboration and backing
services reported healthy, while the old one-shot jobs had exited 0. Finally, web,
API, worker, collaboration, PostgreSQL, Moto, Mailpit, LiveKit and existing optional
Redis all report **healthy**. Both one-shot jobs exit **0**. ClamAV remains opt-in.

Live settings distinguish availability from authorization: mock is configured and
runtime-available but requires local deployment authorization; participation stays
disabled. Google is activation-blocked. Deepgram is configured but runtime-disabled
and requires separate approval. No real audio, paid model request or Google call was
made. Approved regions, service keys, producer credentials and grant secrets were
preserved. The first live-browser assertion incorrectly equated available mock
runtime with authorization; it was corrected to check approval and effective
eligibility, then the complete flow passed with the same synthetic account.

The original users' passwords were not supplied, so their password sign-in was not
tested. Their records were preserved; browser authentication was verified with the
synthetic account. Real-provider operation, microphone/media capture, full meeting
behavior and production readiness are outside this recovery's evidence. Mock
processing on the main database remains blocked until separately authorized flags,
retention ceiling, operator CLI and owner confirmation are supplied; its approved
workflow passed only in the disposable synthetic test environment.

## Inspected ownership and changes

Inspected root/web AGENTS instructions, PRD/MVP scope, architecture index,
ADR-0002/0003, database architecture and workspace governance documentation; root/API
manifests; Compose, environment reference, setup/port/smoke scripts and both
Dockerfiles; Prisma configuration/schema/migrations; API startup, restricted clients,
environment/provider configuration, workspace routes/service and worker signing
client/smoke script; local authorization CLI; governance database/unit/browser
fixtures and web authentication/workspace/settings components. Prisma and business
authorization remain owned by `apps/api` under ADR-0003; no runtime was moved.

Changes are limited to Compose's migration-only command, a focused API regression
guarding that entrypoint, updated infrastructure/governance operating instructions,
and this evidence report. No application security checks were weakened, credentials
edited, dependency manifests upgraded or applied SQL changed.

## Daily operation

From the repository root:

```bash
docker compose up -d --build
docker compose ps -a
bun run infra:smoke
docker compose exec -T api node --import tsx scripts/smoke-ai-worker.ts
```

Do not also start root `dev`; it starts host processes. Use the existing
[host workflow](README.md#host-run-applications-using-the-same-infrastructure) only
after stopping the corresponding Docker applications. After pulling schema changes,
follow the [migration workflow](README.md#daily-commands-migrations-and-health):
inspect/backup, stop traffic, rebuild db-init, check status, deploy, regenerate the
mounted client, and resume the canonical stack. No reset is part of normal operation.
