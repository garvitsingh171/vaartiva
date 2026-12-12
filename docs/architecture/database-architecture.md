# Database architecture

**Migration authority:** Prisma Migrate 7 in `apps/api`. The foundational schema and forward VRT-028/VRT-030 migrations are implemented. Full meeting lifecycle, media authorization, and retention periods still require product review. See [ADR-0003](./adr/ADR-0003-repository-ownership.md).

## Responsibilities

PostgreSQL 17 stores durable identity, workspace, and meeting metadata and enforces keys, roles, lifecycle checks, and scoped relationships. Prisma Client is the Express API's typed access layer. `@prisma/adapter-pg` connects it through `pg` to PostgreSQL. Prisma Migrate applies reviewed SQL and tracks history in `_prisma_migrations`. The FastAPI worker gets approved task context through the API, not a broad database login. Next.js browser code never imports the database package. Redis, when introduced, will hold cache and coordination state rather than authoritative business records.

The API authenticates callers, checks current membership and meeting permissions through explicit policies, and filters business queries by workspace. A foreign key establishes referential integrity, not authorization. VRT-032 adds transaction-local principal context and PostgreSQL RLS on the nine implemented business tables; VRT-036 adds security-event RLS. Better Auth and business traffic use separate restricted login roles; the migration owner is reserved for DDL. See [authorization and RLS](./authorization-and-rls.md) for the route and table inventory.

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
        int version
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

PostgreSQL generates UUIDs and creation times. Timestamps use `timestamptz(6)`. Database triggers maintain `updated_at` on tables that have it. SQL names are snake case; Prisma names are PascalCase and camelCase. Email uniqueness uses `lower(btrim(email))`; Better Auth owns verification and registered sessions. Names/titles cannot be blank.

Workspace ownership is the active `OWNER` membership, not a second owner column. Create a workspace and its first owner in one transaction. A deferred constraint requires an active owner; a workspace lock serializes membership writes. Removing access sets `removed_at`; historical membership rows are retained. The partial unique index permits one active membership per user/workspace while allowing a later rejoin. Foreign keys use `ON DELETE RESTRICT`, and membership deletion is explicitly blocked.

The VRT-028 forward migration adds immutable `workspace_type`: `PERSONAL` or `ORGANIZATION`. Existing workspaces become `ORGANIZATION`; no previous migration is edited. Personal provisioning locks the verified registered user's row and atomically creates the workspace and owner membership. A PostgreSQL trigger takes the same user lock for direct personal-membership writes, enforcing one personal workspace per owner and one active OWNER per personal workspace. See [workspaces](./workspaces.md) for API and web selection behavior.

Workspace roles are `OWNER`, `ADMIN`, `MEMBER`. Meeting statuses are `SCHEDULED`, `IN_PROGRESS`, `ENDED`, `CANCELLED`; timestamp checks require the appropriate start/end pair and end after start. Roster roles are `HOST`, `CO_HOST`, `PARTICIPANT`. Composite foreign keys require meeting, creator membership, and registered participant membership to share a workspace. Insert/update triggers require active creator/registered roster membership; later revocation preserves history. VRT-030 adds meeting-scoped guest identities and participants. AI identity remains a future design decision.

VRT-038 keeps `Meeting` as the durable room record. A forward migration adds positive `version` (historical rows begin at 1) and a workspace page index. A trigger increments the version for material metadata or lifecycle changes. The API creates a `SCHEDULED` meeting, initial registered HOST row, and creation audit in one transaction. It exposes only title, description, and scheduled time for metadata edits; lifecycle columns and ownership have no ordinary runtime write grant. See [meeting management](./meeting-management.md).

The VRT-030 forward migrations add `workspace_invitations`, `access_audits`, `guest_invitations`, `guest_identities`, and `guest_sessions`, and add nullable `guest_identity_id` to `meeting_participants`. A check requires exactly one of `workspace_member_id` and `guest_identity_id`. Composite foreign keys keep guest identity, invitation, and roster rows in the same workspace and meeting; a guest participant can only be `PARTICIPANT`. A deferred constraint requires every admitted guest to have a durable roster row at commit. Guest status transitions are SQL guarded. Existing registered participant rows retain their member references and unique roster key. Invitation token digests are unique; a partial unique index permits one pending organization invitation per normalized address. Audit rows are append-only. See [guest access](./guest-access.md) and [workspaces](./workspaces.md).

Indexes cover normalized email, active memberships, member lookup, workspace meeting status/creation, scheduled meetings, and participant membership lookup. The pgvector image supplies extension binaries; the migration enables `vector` in each database. No vector columns or search exist yet.

## Local workflow and recovery

```bash
cp infra/.env.example infra/.env
# Set matching local passwords and verify the database names/ports before proceeding.
docker compose --env-file infra/.env -f infra/compose.yaml up -d postgres
bun install --frozen-lockfile
# Provision the non-login grant groups and restricted login roles; see infra/README.md.
bun run db:generate
bun run db:validate
bun run db:migrate:deploy
bun run db:migrate:status
bun run db:diff:check
bun run db:test
```

Compose exposes `127.0.0.1:55432` to host tools and `postgres:5432` inside its network. Main database: `vaartiva`; isolated test base: `vaartiva_test`. Verify the URL host, port, and database before applying a migration. `MIGRATION_DATABASE_URL` uses the DDL owner; runtime `DATABASE_URL` and `AUTH_DATABASE_URL` use separate restricted logins, including locally. Do not give the web app or AI worker database credentials.

For a new migration, use `bun run db:migrate:create --name descriptive_change` against an isolated development database with a distinct shadow database, then inspect and extend its SQL. Apply the reviewed migration there with `bun run db:migrate:dev`. The committed migration can be applied with `bun run db:migrate:deploy`; check with `bun run db:migrate:status`. Open `bun run db:studio` only against the intended local database. Migration generation/deployment is not cached by Turborepo and never runs on API startup.

If deployment fails, inspect Prisma's error and migration status before acting. The initial migration is enclosed in `BEGIN`/`COMMIT`, so its DDL rolls back together. For later migrations, review whether a transaction wrapper is appropriate. Do not reset a populated database, rewrite an applied migration, or hand-edit `_prisma_migrations`. Use a reviewed forward migration, documented Prisma recovery, or a verified backup restore according to the failure. A fresh database and repeat deployment are exercised by the integration suite; drift of external manual changes needs separate inspection because `migrate deploy` alone does not prove full drift absence.

## Current model audit and open decisions

| Model | Implemented integrity | Remaining decision |
| --- | --- | --- |
| User and Session | Better Auth verified registered account and session; normalized unique email. | Retention and account deletion workflow. |
| Workspace and WorkspaceMember | Immutable personal/organization classification, active owner, partial active membership uniqueness, history-preserving removal. | Ownership transfer and retention workflow. |
| WorkspaceInvitation | Organization-only role, scope, token digest, lifecycle, recipient and pending uniqueness. | Production email delivery and retention policy. |
| Meeting | Scoped creator, status/timestamp checks, versioned metadata, creation/retrieval/list/update API, and restricted RLS grants. | Host transfer and lifecycle APIs. |
| MeetingParticipant | Exactly one scoped member or guest identity; registered and guest uniqueness; guest role restricted to PARTICIPANT. | Media/presence connection lifecycle. |
| GuestInvitation, GuestIdentity, GuestSession | Meeting scope, one-use secret digest, admission transitions, session expiration and revocation. | LiveKit grants and immediate media disconnection. |
| AccessAudit | Append-only actor/action/target/scope evidence in access-changing transactions. | Production retention, export, and operational review. |

PostgreSQL integrity and RLS do not replace API authorization. Express checks current registered membership and meeting-host authority before privileged operations, while the guest middleware accepts only a meeting-scoped guest cookie. The implemented business tables use RLS as a second check. Future tables and features must add their own policies for resource audience, consent, and current admission state before receiving runtime grants.

## Future data model roadmap

The API owns the remaining planned entities below. Guest invitations, identities, sessions, and member/guest roster records are implemented above.

| Entity | Purpose and important relationships | Stage |
| --- | --- | --- |
| Media/presence session | Reconnectable LiveKit connection separate from the durable member/guest roster. | Media integration |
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
| Additional audit events | Extend the existing access audit approach to later protected features. | As each protected feature ships |
| Retention/deletion record | Policy basis, hold, purge work and verification across raw/derived data and storage. | Privacy implementation |

All tenant-scoped tables should carry explicit workspace ownership, suitable composite relationships and query indexes justified by actual access paths. Database constraints enforce integrity; API checks enforce identity, role, resource audience and consent. Choose cascade, restriction, or soft deletion only after the retention schedule and legal-hold behavior are approved.

## Structured collaborative artifacts

Forward migrations `20270104000000` through `20270108000000` add tasks, controlled polls,
WHITEBOARD document support, private files/comments/mentions and requester-only privacy export
metadata. All business persistence remains in `apps/api`; RLS, constraints, narrow SECURITY DEFINER
functions and transaction-scoped locks protect these resources. See [the detailed domain design](./collaborative-workspace.md).
