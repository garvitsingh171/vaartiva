# Database architecture

**Status:** Foundation implemented; product authorization, guest identity, meeting lifecycle names,
and retention periods still require their listed reviews. **Migration authority:** `@vaartiva/database`
using `node-pg-migrate` and versioned PostgreSQL SQL files.

## Ownership and trust boundaries

- PostgreSQL owns durable business records and enforces keys, scoped relationships, role/status
  values, and lifecycle timestamp constraints.
- The Express business API is the future runtime database client. It authenticates principals,
  authorizes each request, verifies current workspace/meeting permissions, and applies tenant
  filters. The current API does not connect to the database yet.
- The FastAPI worker has no direct database credentials. It receives only API-authorized task
  context and returns results to the business API.
- Redis is reserved for cache and ephemeral state. It is not an authority for identity, membership,
  permissions, or meeting lifecycle, and it is not started by this issue's Compose configuration.
- Browser and mobile clients call the business API; they never connect directly to PostgreSQL.

Foreign keys prove that a referenced row exists in the same workspace where the composite keys are
used. They do not authenticate a caller or grant access. Tenant filtering and authorization remain
API responsibilities. Row-level security is not enabled; adding partial RLS policies without a
reviewed request-scoped identity and connection-pooling strategy would imply isolation the system
cannot yet guarantee.

## Core schema

```mermaid
erDiagram
    USERS ||--o{ WORKSPACE_MEMBERS : joins
    WORKSPACES ||--|{ WORKSPACE_MEMBERS : contains
    WORKSPACE_MEMBERS ||--o{ MEETINGS : creates
    WORKSPACES ||--o{ MEETINGS : owns
    MEETINGS ||--o{ MEETING_PARTICIPANTS : roster
    WORKSPACE_MEMBERS ||--o{ MEETING_PARTICIPANTS : participates

    USERS {
        uuid id PK
        text email UK_normalized
        text display_name
        timestamptz created_at
        timestamptz updated_at
    }
    WORKSPACES {
        uuid id PK
        text name
        timestamptz created_at
        timestamptz updated_at
    }
    WORKSPACE_MEMBERS {
        uuid id PK
        uuid workspace_id FK
        uuid user_id FK
        text role
        timestamptz removed_at
        timestamptz created_at
        timestamptz updated_at
    }
    MEETINGS {
        uuid id PK
        uuid workspace_id FK
        uuid created_by_membership_id FK
        text title
        text description
        text status
        timestamptz scheduled_at
        timestamptz started_at
        timestamptz ended_at
        timestamptz created_at
        timestamptz updated_at
    }
    MEETING_PARTICIPANTS {
        uuid id PK
        uuid workspace_id FK
        uuid meeting_id FK
        uuid workspace_member_id FK
        text role
        timestamptz created_at
        timestamptz updated_at
    }
```

`workspace_members.role` is the only current workspace ownership/role record. A workspace and its
first `OWNER` membership must be created in one transaction. A deferred database constraint keeps
at least one active owner. Membership writes lock their workspace row so concurrent revocations
cannot remove multiple owners based on the same stale state. Ownership transfer is explicit: make
another member an active owner before revoking or demoting the current owner.

Meeting and participant rows copy `workspace_id` deliberately. Composite foreign keys require the
meeting, creator membership, and participant membership to belong to that same workspace. Active
membership is checked at meeting/roster insertion; removing a member later preserves historical
references. API authorization must still verify current permissions on every request.

The proposed policy names workspace roles `OWNER`, `ADMIN`, and `MEMBER`. `GUEST` is excluded from
workspace membership because the MVP says a guest is not a workspace member. Meeting roster roles
are `HOST`, `CO_HOST`, and `PARTICIPANT`. Guest identity/admission records and AI participants are
not represented as user memberships; the policy and MVP scope are still proposed and their
persistence contracts are not approved. A future meeting-scoped guest identity/invitation model can
be added without granting a guest workspace membership.

The documented lifecycle does not yet settle final meeting status names. This first schema uses
`SCHEDULED`, `IN_PROGRESS`, `ENDED`, and `CANCELLED` as an initial database contract. A scheduled
meeting has no start/end time; an in-progress meeting has a start and no end; an ended meeting has
both, with end not before start; a cancelled meeting has neither. Confirm the names and transitions
with product/security before building the meeting API. Change applied schemas only with a new
forward migration.

The participants table is a persistent meeting roster, not a LiveKit room or attendance-session
log. It intentionally has no join/leave timestamps and no uniqueness rule for reconnections. A
separate attendance/event model can be added when provider event deduplication and retention rules
are approved.

## Schema rules

- IDs are UUIDs generated by PostgreSQL. SQL names use `snake_case`.
- Email identity uniqueness uses `lower(btrim(email))`; authentication and verified-email state are
  outside this schema. Display names and human-readable names cannot be blank.
- Timestamps are `timestamptz`; inserts use `transaction_timestamp()`. A database trigger sets
  `updated_at = clock_timestamp()` on updates, including writes from Python or raw SQL.
- Role/status values use text columns with check constraints. They can evolve through reviewed
  migrations without PostgreSQL enum-type replacement work.
- Workspace removal sets `workspace_members.removed_at`; the row is retained, and rejoining creates
  a new membership row. Hard deletion of membership history is blocked. User/workspace/meeting
  relationships use `ON DELETE RESTRICT`; no content or tenant tree is erased by a blanket cascade.
- Meeting creation and roster changes require an active workspace member and use composite keys to
  reject cross-workspace references.
- The schema does not set retention periods or automatically delete records; the retention schedule
  is still TBD. Approved deletion workflows must be designed before product data is stored.

## Indexes

- `users_email_normalized_uq` supports normalized identity lookup and prevents case/space variants.
- `workspace_members_one_active_user_uq` prevents duplicate current memberships; the user lookup
  indexes support membership listing and the foreign key to users.
- `meetings_workspace_status_created_idx` supports workspace meeting lists filtered by status and
  sorted by creation time. `meetings_scheduled_workspace_idx` supports upcoming scheduled meeting
  lookups.
- Participant uniqueness starts with workspace and meeting for roster queries and meeting FK
  checks. `meeting_participants_membership_fk_idx` supports a member's meeting lookup and membership
  FK checks.
- Primary and composite unique indexes cover the referenced identifiers; there are no duplicate
  single-column indexes for those keys.

## Migrations and local workflow

`node-pg-migrate` is the sole migration/history authority. SQL files under
`packages/database/migrations` define the schema. Migrations are ordered by UTC-prefixed filename,
recorded in `public.pgmigrations`, transactional by default, order-checked, and protected by the
framework's PostgreSQL advisory lock. The CLI is run with Node.js; Bun manages the monorepo and
dependencies. Applied migration files must not be edited or removed. The initial migration is
forward-only; there is no automatic rollback command exposed by the workspace.

```bash
# One-time setup, from repository root
cp infra/.env.example infra/.env
# Replace the example password in POSTGRES_PASSWORD, DATABASE_URL, and TEST_DATABASE_URL.
docker compose --env-file infra/.env -f infra/compose.yaml up -d postgres

# Confirm the exact target printed by the command; migrations require DATABASE_URL.
bun run db:migrate
bun run db:status
bun run db:check
bun run db:test

# Add a new ordered SQL migration; inspect the generated SQL before use.
bun run db:create add-meeting-index
```

Compose maps only `127.0.0.1:55432` on the host; inside Compose use `postgres:5432`. The main local
database is `vaartiva`, and a separate `vaartiva_test` database is created on first initialization.
Tests require `TEST_DATABASE_URL` with a localhost host and a database name ending in `_test`. The
test role must be able to create/drop databases. The suite creates a uniquely named temporary
`vrt024_test_*` database, uses random schemas inside it, and drops only that database afterward. It
never resets the configured test database, uses `DATABASE_URL` as a fallback, or connects to a
non-local host. A CI Postgres service is fresh for each run.

If a migration fails, stop and inspect the error plus `bun run db:status`. Each current migration
runs in a transaction, so a failed DDL change and its history record roll back together. Do not
repair migration history by hand or rewrite an applied file. For a development-only database,
diagnose or create a separate disposable test database/schema. For production, review the exact SQL,
take/verify backups or point-in-time recovery, use an explicit deployment migration job, and recover
with a reviewed forward migration or the approved restore process. Destructive changes should use
expand/contract steps and explicit data-retention review. `docker compose down` preserves local
data; `docker compose down -v` does not.

## Credentials and application access

The local Compose role is a single development superuser because it initializes PostgreSQL and the
pgvector extension. It is for local development only. Production must use separate principals:
the migration job receives schema/extension DDL rights, while the Express runtime receives only the
minimum required DML rights. The FastAPI worker receives no direct database credential. Keep
secrets in the deployment secret manager; do not commit `infra/.env` or put database credentials in
client bundles. No API runtime connection has been wired in yet.

The pgvector binary is present in the local PostgreSQL image, and the migration enables the
`vector` extension. There are no vector tables, indexes, retrieval queries, or embedding features in
this change. Extension availability does not by itself create or authorize vector data.
