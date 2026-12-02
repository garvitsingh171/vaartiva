# Database architecture

**Migration authority:** Prisma Migrate 7 in `apps/api`. The foundational schema and unchanged migration are implemented; guest persistence, meeting lifecycle details, and retention periods still require product review. See [ADR-0003](./adr/ADR-0003-repository-ownership.md).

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

The VRT-028 forward migration adds immutable `workspace_type`: `PERSONAL` or `ORGANIZATION`. Existing workspaces become `ORGANIZATION`; no previous migration is edited. Personal provisioning locks the verified registered user's row and atomically creates the workspace and owner membership. A PostgreSQL trigger takes the same user lock for direct personal-membership writes, enforcing one personal workspace per owner and one active OWNER per personal workspace. See [workspaces](./workspaces.md) for API and web selection behavior.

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

## Model audit and unresolved decisions

| Model | Current integrity | Remaining decision |
| --- | --- | --- |
| `User` | UUID, required nonblank email/display name, normalized unique email index, timezone timestamps, restricted deletion. | Authentication provider and verified-email identities need a separate contract. Email uniqueness alone is not authentication; no credential belongs here yet. |
| `Workspace` | UUID, nonblank name, timestamps, restricted references. Deferred trigger requires at least one active owner at commit. | Ownership transfer must be an API transaction; retention and deletion procedure are not signed off. No redundant owner column should be added. |
| `WorkspaceMember` | UUID, tenant and user FKs, partial active uniqueness, history-preserving removal, active-owner enforcement, scoped composite key. | Define invitation and role-change authorization, rejoin semantics, and treatment of historical membership in retention requests. |
| `Meeting` | UUID, tenant-scoped creator FK, status enum, timestamp checks, useful status/schedule indexes, restricted deletion. | Confirm instant versus scheduled contract, timezone presentation, recurrence, visibility, admission, cancellation and host-transfer rules. A LiveKit room is not its lifecycle authority. |
| `MeetingParticipant` | UUID, tenant-scoped meeting/member FKs, one durable membership roster row per meeting, active-member insert checks. | This models registered members only. Guest and AI identities need distinct principals and admission grants; reconnections need separate short-lived sessions. |

All five models use a generated UUID primary key, required `createdAt`/`updatedAt` as `timestamptz(6)`, and SQL update triggers. These timestamps record row creation/change, not an audit trail or proof of who acted. The API will need actor-aware audit events for protected changes. Referential deletion is restricted throughout; this preserves history but requires a reviewed deletion/privacy workflow. No table uses row-level security today, so every API read and write must check the caller and tenant scope.

| Model | Field and relationship review | Access pattern and authorization review |
| --- | --- | --- |
| `User` | Required email and display name; one user has many memberships. No provider ID, password, token or nullable identity shortcut. | Normalized unique SQL email index supports lookup. Email must be verified by the eventual auth system; a user row alone grants no workspace access. |
| `Workspace` | Required name; one workspace has many memberships and meetings. Owner is an active `WorkspaceMember`, with no competing owner field. | Owner trigger serializes membership changes. Workspace creation and first owner must be one transaction; only authorized owners/admins may change membership by policy. |
| `WorkspaceMember` | Required workspace/user FKs and role; optional `removedAt` marks revocation. Historical rows can coexist with one active row for each workspace/user. | Partial active index and user lookup indexes support access checks; composite `(workspaceId,id)` key scopes meeting relationships. Revocation needs downstream token/session cutoff. |
| `Meeting` | Required workspace, active creator membership, title and status; optional description, schedule/start/end times. One workspace has many meetings; one creator membership may create many. | Composite creator FK and workspace/status/creation plus scheduled indexes support tenant lists. SQL checks timestamps by status, but do not yet define every allowed transition or host permission. |
| `MeetingParticipant` | Required scoped meeting and membership FKs and room role; one meeting has many durable roster rows, each member at most once per meeting. No presence/connection timestamps. | Composite FKs prevent cross-workspace roster links; membership lookup index supports history. Active-member insert/update trigger checks validity, but an API still must authorize admission and role changes. |

No schema correction was applied in this repository move because a guest principal, admission/revocation contract, and service-identity lifecycle are still open. Making `workspaceMemberId` nullable without a checked alternative identity would create unauthorized or orphanable roster rows. The next schema change must be a reviewed forward migration with isolated fresh and existing-history tests. The current SQL migration SHA-256 is `768c8abb8cf0096894396699d77e0ba385c224c3e8ae222f7243b0e8038d3740` before and after relocation.

Proposed identity direction for review: preserve `MeetingParticipant` as durable meeting-scoped identity; represent exactly one of active/historical workspace membership, scoped guest identity, or non-human service identity. Invitations need hashed proof, expiry, intended meeting scope, admission state, and revocation. API authorization must check the current grant on every token issuance and access, with active-session cutoff coordinated with LiveKit and collaboration. A connection/session row, if needed for audit, references the durable participant and has its own connection lifecycle. AI service identity cannot be represented by a fake human or workspace membership. These are design requirements, not implemented tables.

## Future data model roadmap

The API owns all durable entities below. Each row describes a planned stage, not a table that exists today.

| Entity | Purpose and important relationships | Stage |
| --- | --- | --- |
| Invitation, guest identity | Meeting-scoped invite proof, expiry, revocation, guest principal and admission; link to meeting and issuer. | Guest access contract |
| Participant, media/presence session | Durable member/guest/service roster versus reconnectable LiveKit connection; link session to roster and meeting. | Guest access contract |
| Chat message | Authorized room message with author principal, audience, edit/deletion metadata. | Meeting collaboration |
| Collaborative document | Meeting/workspace scoped Yjs document with audience and versioned persistence; API grants editing rights. | Meeting collaboration |
| Knowledge source, document access | Storage metadata, tenant, owner, visibility and explicit grants; source access must be checked before retrieval. | Knowledge |
| Document chunk, embedding | Chunk provenance and vector representation linked to source/version with inherited access scope. | Knowledge |
| Transcript, consent event | Per-speaker current capture permission and append-only decisions; transcript spans cite consenting source tracks. | AI and privacy |
| AI processing job | Scoped input references, execution status, retries and output version; worker receives only approved context. | AI processing |
| Meeting summary | Derived content with evidence and audience no broader than permitted sources. | AI recap |
| Decision | Proposed versus human-confirmed state, confirmer and evidence. | Decision workflow |
| Task | Assigned follow-up tied to meeting/decision and authorized workspace scope. | Decision workflow |
| Action proposal, approval | Exact proposed parameters, eligible approver, expiry and current authorization check. | Agent actions |
| Execution record | Idempotent external/internal effect status, result and failure evidence. | Agent actions |
| Audit event | Actor, tenant, target, action and trace without raw secrets. | As each protected feature ships |
| Retention/deletion record | Policy basis, hold, purge work and verification across raw/derived data and storage. | Privacy implementation |

All tenant-scoped tables should carry explicit workspace ownership, suitable composite relationships and query indexes justified by actual access paths. Database constraints enforce integrity; API checks enforce identity, role, resource audience and consent. Choose cascade, restriction, or soft deletion only after the retention schedule and legal-hold behavior are approved.
