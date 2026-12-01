# Database architecture

**Migration authority:** Prisma Migrate 7 in `@vaartiva/database`. The foundational schema and migration are implemented; product review is still pending for guest persistence, meeting lifecycle names, and retention periods.

## Responsibilities

PostgreSQL 17 stores durable identity, workspace, and meeting metadata and enforces keys, roles, lifecycle checks, and scoped relationships. Prisma Client is the Express API's typed access layer. `@prisma/adapter-pg` connects it through `pg` to PostgreSQL. Prisma Migrate applies reviewed SQL and tracks history in `_prisma_migrations`. The FastAPI worker gets approved task context through the API, not a broad database login. Next.js browser code never imports the database package. Redis, when introduced, will hold cache and coordination state rather than authoritative business records.

The API must authenticate callers, check current membership/meeting permissions, and filter every query by workspace. A foreign key establishes referential integrity, not authorization. RLS is not enabled; it needs a designed request identity and connection-pool strategy.

## Schema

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
        text email "normalized unique index"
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
        workspace_role role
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
        meeting_status status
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
        meeting_participant_role role
        timestamptz created_at
        timestamptz updated_at
    }
```

PostgreSQL generates UUIDs and creation times. All timestamps are `timestamptz(6)`. Database triggers update `updated_at` for Prisma, Python, and raw SQL writers. SQL names are snake case; Prisma names are PascalCase and camelCase. Email uniqueness uses `lower(btrim(email))`; authentication and verified email are outside this schema. Names/titles cannot be blank.

Workspace ownership is the active `OWNER` membership, not a second owner column. Create a workspace and its first owner in one transaction. A deferred constraint requires an active owner; a workspace lock serializes membership writes. Removing access sets `removed_at`; historical membership rows are retained. The partial unique index permits one active membership per user/workspace while allowing a later rejoin. Foreign keys use `ON DELETE RESTRICT`, and membership deletion is explicitly blocked.

Workspace roles are `OWNER`, `ADMIN`, `MEMBER`. Meeting statuses are `SCHEDULED`, `IN_PROGRESS`, `ENDED`, `CANCELLED`; timestamp checks require the appropriate start/end pair and end after start. Roster roles are `HOST`, `CO_HOST`, `PARTICIPANT`. Composite foreign keys require meeting, creator membership, and participant membership to share a workspace. Insert/update triggers require active creator/roster membership; later revocation preserves history. The roster is a durable relationship, not a connection-session log, so reconnections do not create duplicate participant records. Guest and AI identity models await an approved contract.

Indexes cover normalized email, active memberships, member lookup, workspace meeting status/creation, scheduled meetings, and participant membership lookup. The pgvector image supplies extension binaries; the migration enables `vector` in each database. No vector columns or search exist yet.

## Local workflow and recovery

```bash
cp infra/.env.example infra/.env
# Set matching local passwords and verify the database names/ports before proceeding.
docker compose --env-file infra/.env -f infra/compose.yaml up -d postgres
bun install --frozen-lockfile
bun run db:generate
bun run db:validate
bun run db:migrate:deploy
bun run db:migrate:status
bun run db:diff:check
bun run db:test
```

Compose exposes `127.0.0.1:55432` to host tools and `postgres:5432` inside its network. Main database: `vaartiva`; isolated test base: `vaartiva_test`. Verify the URL host, port, and database before applying a migration. `MIGRATION_DATABASE_URL` can select a separate direct DDL connection; runtime `DATABASE_URL` should use a narrower data-access role in deployed environments. Local Compose uses one owner role, a development limitation. Do not give the web app or AI worker unrestricted credentials.

For a new migration, use `bun run db:migrate:create --name descriptive_change` against an isolated development database with a distinct shadow database, then inspect and extend its SQL. Apply the reviewed migration there with `bun run db:migrate:dev`. The committed migration can be applied with `bun run db:migrate:deploy`; check with `bun run db:migrate:status`. Open `bun run db:studio` only against the intended local database. Migration generation/deployment is not cached by Turborepo and never runs on API startup.

If deployment fails, inspect Prisma's error and migration status before acting. The initial migration is enclosed in `BEGIN`/`COMMIT`, so its DDL rolls back together. For later migrations, review whether a transaction wrapper is appropriate. Do not reset a populated database, rewrite an applied migration, or hand-edit `_prisma_migrations`. Use a reviewed forward migration, documented Prisma recovery, or a verified backup restore according to the failure. A fresh database and repeat deployment are exercised by the integration suite; drift of external manual changes needs separate inspection because `migrate deploy` alone does not prove full drift absence.
