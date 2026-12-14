# API-owned database

Prisma 7 owns the PostgreSQL schema, generated TypeScript client, and migration history inside `apps/api`. Business API modules use the restricted `getDatabaseClient()` pool and Better Auth uses the separate `getAuthDatabaseClient()` pool. Client creation is lazy and reused once per process; `disconnectDatabase()` closes both pools on shutdown. A process is not shared across distributed replicas.

## Commands from the repository root

```bash
bun run db:generate          # Generate Prisma Client; no database needed
bun run db:validate          # Validate schema; no database needed
bun run db:format            # Format schema
bun run db:migrate:create    # Create an unapplied migration for SQL review
bun run db:migrate:dev       # Apply reviewed migrations in development
bun run db:migrate:deploy    # Apply committed migrations
bun run db:migrate:status    # Check migration history
bun run db:diff:check        # Compare represented schema with the selected database
bun run db:studio            # Inspect the selected database
bun run db:test              # Disposable local PostgreSQL integration database
```

Set `DATABASE_URL` to a login granted only `vaartiva_app`, `AUTH_DATABASE_URL` to a different login granted only `vaartiva_auth`, `PRIVACY_DATABASE_URL` to a third login granted only `vaartiva_privacy` for explicit privacy commands, and `MIGRATION_DATABASE_URL` to the table owner used only for CLI migration commands. The Prisma CLI also loads ignored `infra/.env` when present. Generation and validation do not require a URL. Never print complete connection URLs. The API checks restricted privileges and RLS at startup and fails closed if either runtime connection is an owner or elevated role.

For a new migration, use a separate development database and a distinct shadow database. Run `bun run db:migrate:create --name descriptive_change`, review the SQL in `prisma/migrations/`, add PostgreSQL constraints the schema cannot express, then run `bun run db:migrate:dev` to apply the reviewed file in development. Never use the application database as its own shadow database. Do not edit an already applied migration, use `db push` as normal evolution, or reset a shared database. Prisma Migrate uses advisory locking and `_prisma_migrations` history; leave both intact.

`TEST_DATABASE_URL` must identify a local database with a name ending `_test`. Tests create and drop only a random temporary database on that server. The test role needs `CREATEDB` and `CREATEROLE` to provision disposable restricted logins. `DATABASE_URL` is never a test fallback. See [authorization and RLS](../../docs/architecture/authorization-and-rls.md) for the role and policy inventory and [database architecture](../../docs/architecture/database-architecture.md) for schema decisions.

The `20261203000000_workspace_types_and_personal_provisioning` migration adds the immutable workspace classification and database guards for personal ownership. Existing workspaces remain organization workspaces. Review its SQL before applying it to a development or production database; it does not run automatically on app startup. The business routes and role policy are described in [workspace architecture](../../docs/architecture/workspaces.md).

The VRT-030 forward migrations add organization invitation and append-only access audit tables, meeting-scoped guest invitation/identity/session tables, and a checked guest alternative on meeting participants. They leave earlier migrations and historical memberships/registered participants intact. The schema's custom SQL checks, composite foreign keys, transition triggers, and deferred admission-roster check require the reviewed migration files; Prisma schema validation alone does not cover them. See [guest access](../../docs/architecture/guest-access.md).

The VRT-032 forward migration applies command-specific RLS to the nine implemented business tables. The VRT-036 forward migration adds RLS to the security-event table. Business operations set verified principal context within a single transaction. Token inspection and redemption use narrow digest-scoped bootstrap contexts. Provision the non-login grant groups before applying this migration and move all ordinary traffic to separate restricted logins before reopening the API. See [authorization and RLS](../../docs/architecture/authorization-and-rls.md) for the route and table matrices, deployment order, and recovery steps.

The subsequent invitation expiration migration adds a narrowly scoped owner function for replacing an expired invitation across roles hidden by RLS. It verifies the caller's active manager role, locks the organization, expires only pending invitations for the exact email, and returns only whether a pending conflict remains. It preserves the manager's normal invitation-list visibility.

## Privacy operations

Apply reviewed VRT-036 migrations with `MIGRATION_DATABASE_URL` after provisioning `vaartiva_privacy`. The privacy login receives fixed-purpose function grants and no direct reads of `users` or protected business tables. Run these commands explicitly; the API does not start a background scheduler:

```bash
bun run --cwd apps/api privacy:exports:process --batch=10
bun run --cwd apps/api privacy:deletions:process --batch=10
bun run --cwd apps/api privacy:retention --dry-run --category=AUTH_SESSION --version=VRT-036-DRAFT-1 --batch=100
```

The export processor needs private object storage and `PRIVACY_DATABASE_URL`. Development defaults to 24-hour archive availability. Production requires `EXPORT_ARTIFACT_TTL_SECONDS` and `EXPORT_RETENTION_POLICY_VERSION=APPROVED-...`. The deletion processor needs the same private storage and database login. Production account-deletion acceptance requires `ACCOUNT_DELETION_EXECUTION_ENABLED=true`, an approved account-deletion policy version, and an approved receipt policy version with explicit `DELETION_RECEIPT_TTL_SECONDS`.

Retention policies are stored as DRAFT by default. A role administrator records reviewed approval in `retention_policies`; the ordinary runtime and processor cannot approve a policy. Execution requires an APPROVED row and `PRIVACY_RETENTION_EXECUTION_VERSION` matching the requested version:

```bash
bun run --cwd apps/api privacy:retention --execute --category=AUTH_SESSION --version=YOUR_APPROVED_VERSION --batch=100
```

Each call processes at most one bounded batch. Holds in `retention_holds` remain effective until explicitly released, even past review date. A signed production schedule, object-storage credentials, operational invocations, backup reconciliation, and privacy review remain deployment tasks.

## Knowledge ingestion

`20270109000000_knowledge_ingestion` is an additive forward migration for six
knowledge tables, tenant-consistent relationships, immutable version identity,
RLS, durable leased processing and cleanup, account-private export/deletion hooks,
and knowledge retention holds. It changes no prior migration. Regenerate the
Prisma client and deploy the API with the reviewed migration; startup requires the
new RLS catalog. Schedule `bun run --cwd apps/api knowledge:process --batch=10`
using the existing restricted maintenance identity. See [the complete knowledge
architecture and security contract](../../docs/architecture/knowledge.md).

## Collaboration notifications and knowledge discovery

Four forward migrations (`20270110`–`20270113`) add activity/recipient persistence,
provider policy/approval/usage/jobs/vectors, lexical indexes and immutable
publication reviews. They change no existing applied migration. Ten new protected
tables bring the startup catalog to 51. No provider configuration/pricing/consent
is seeded: external processing remains disabled. API runtime cannot configure a
provider, raise budgets, write vectors or approve its own operator policy. The
restricted maintenance role gets fixed-purpose claim/finalize functions. See
[the operating contract](../../docs/architecture/knowledge.md#collaboration-notifications-and-discovery-vrt-085-vrt-091094)
for deployment, quota, ledger, RLS, retention, publication and scheduling semantics.

## Governed knowledge and memory

VRT-095–100 adds five forward migrations after `20270113000000`: operator-owned
knowledge policy, session indexing intent/own consent receipts, saved-notes search
projection, explicit memory/preferences/exact sources and deletion operations.
Nine new protected tables bring current startup coverage to **60**. No approved
policy or retention duration is seeded. Schedule the existing knowledge command
for bounded memory cleanup, object cleanup and deletion receipt reconciliation;
SQL-only memory cleanup can run without storage/worker settings. See the
[current operating contract](../../docs/architecture/knowledge.md#governed-library-evidence-meeting-search-and-memory-vrt-095100)
and [verification and remaining acceptance gaps](../../docs/architecture/governed-knowledge-implementation-report.md).
The VRT-100 migration adds session-bound transcript segments/revisions, source RLS,
processing fences, retention reconciliation and a one-time historical Yjs search
projection fill. That checkpoint contained 51 migrations. Native library UI
remains deferred; the following section describes the connected capture pipeline.
See [completion evidence and manual setup](../../docs/architecture/transcript-knowledge-completion.md).

## Consent-driven transcription (VRT-101–105)

Five additive migrations `20270119`–`20270123` extend the existing consent ledger
with previous state, guest subjects and revision checks; add operator-owned capture
approval and session intent; and add verified audio publications, exclusive short
stream leases, private finalized/gap events and optional provider confidence.
There are **56 migrations** and **63 protected tables**. The original 51 migration
files remain unchanged.

Apply only through the existing explicit migration workflow after reviewing the
actual target. No policy, provider, retention schedule or consent is approved by
the migrations. Capture stays disabled. Knowledge indexing remains independent.
The existing restricted `knowledge:process` maintenance command now also reaps
expired stream leases, records content-free interruption gaps, and purges expired
or tombstoned capture events in bounded batches. `TRANSCRIPT_CAPTURE` holds retain
exact event bytes without granting ordinary access. Consent and attribution
metadata have no approved blanket purge schedule and remain restricted; this is
not an indefinite-retention promise. Shared account-deletion review and backup
reconciliation limitations still apply.

See [architecture, endpoints, threat model and local checks](../../docs/architecture/transcription-pipeline.md)
and [issue-by-issue evidence and remaining gates](../../docs/architecture/transcription-implementation-report.md).
