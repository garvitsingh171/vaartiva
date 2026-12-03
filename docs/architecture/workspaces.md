# Workspaces and organization membership (VRT-028, VRT-030)

`Workspace` and `WorkspaceMember` in the API database are the tenant and membership records. Better Auth verifies the registered account; the Express API uses its canonical `User.id` and checks an active membership on each workspace read or write. A workspace URL or a saved browser selection grants no access. Workspace membership establishes tenant eligibility; future meetings, documents, and knowledge still need their own audience rules.

## Types and lifecycle

- `PERSONAL`: one per verified registered user after the first `POST /me/workspaces/initialize`. It has one active `OWNER`, cannot be shared, transferred, deleted, or reclassified through this feature. Its owner may rename it.
- `ORGANIZATION`: a user can create multiple, including with the same name. Creation commits the workspace and initial `OWNER` membership together. `OWNER` and `ADMIN` may rename; `MEMBER` may read. VRT-030 adds verified-email invitations, role changes, and removal. Ownership transfer remains unavailable.
- Existing workspaces are classified as `ORGANIZATION` by the forward migration. Existing IDs, memberships, meetings, and historical membership rows remain in place.

Provisioning takes a row lock on the authenticated `users` record and finds or creates the personal workspace in one transaction. The new SQL membership trigger takes the same user lock when a personal owner is inserted, rejecting a second personal workspace, unverified or non-registered owners, non-owner roles, a second active member, and personal-owner reassignment or removal. This works across independent API instances and direct database writers. Existing deferred active-owner enforcement, workspace-row locks, partial active-membership uniqueness, restricted deletion, and meeting foreign keys stay in force. Workspace type is immutable in SQL.

## Business API

Workspace and membership routes require a verified Better Auth session. Invitation inspection is available to a link holder and acceptance requires the exact verified recipient. Mutations also require the configured web Origin. Errors use the existing `{ "error": { "code": "...", "message": "..." } }` envelope. Responses set `Cache-Control: private, no-store`.

| Method and path | Result | Role |
| --- | --- | --- |
| `POST /me/workspaces/initialize` | `200` personal workspace; empty body | Registered account |
| `GET /workspaces?limit=25&cursor=...` | `200` active workspaces and next membership cursor | Active membership |
| `POST /workspaces` | `201` organization and owner; `{ "name": "Team" }` | Registered account |
| `GET /workspaces/:workspaceId` | `200` workspace metadata | Active membership |
| `PATCH /workspaces/:workspaceId` | `200` renamed workspace; `{ "name": "Team B" }` | Personal OWNER; organization OWNER/ADMIN |

Workspace JSON contains `id`, `name`, `type`, the caller's `role`, `createdAt`, and `updatedAt`. The list returns `{ "workspaces": [...], "nextCursor": null }` when complete. Invalid fields, names, IDs, and pagination get `400`. Missing/revoked memberships get `404` for workspace-specific access, preventing tenant discovery. `MEMBER` rename gets `403`.

## Membership management

| API | Role |
| --- | --- |
| `GET /workspaces/:id/members` | Organization member; MEMBER sees names and roles, managers also see emails |
| `PATCH /workspaces/:id/members/:memberId` | OWNER changes ADMIN or MEMBER role |
| `DELETE /workspaces/:id/members/:memberId` | OWNER removes ADMIN/MEMBER; ADMIN removes MEMBER |
| `GET/POST /workspaces/:id/invitations` | OWNER sees and creates ADMIN/MEMBER; ADMIN sees and creates MEMBER |
| `POST /workspaces/:id/invitations/:invitationId/resend` | Authorized manager rotates and resends token |
| `DELETE /workspaces/:id/invitations/:invitationId` | Authorized manager revokes unused invitation |
| `POST /workspace-invitations/inspect` | Link holder reads limited status without consumption |
| `POST /workspace-invitations/accept` | Exact verified recipient creates active membership |

Invitations use 256 random bits, fragment URLs, and stored SHA-256 digests. A partial unique index permits one pending invitation per normalized email and organization; expiry is enforced on use and marked before replacement. A restricted database function closes an expired invitation for the exact address and returns only a conflict bit, so an ADMIN can replace an expired owner-issued ADMIN invitation without seeing its details. Resend rotates the token. SMTP delivery occurs after the transaction; failures are recorded as `FAILED` and may be retried. Acceptance locks the workspace, rechecks recipient verification and inviter authority, and atomically records membership, invitation status, and audit evidence. Replay and concurrent acceptance fail. Removal sets `removed_at`; reinvitation creates a new row, preserving history. No self or OWNER mutation is allowed, and personal workspaces reject these endpoints.

The web interface adds `/workspaces/:id/members` and `/invitations/accept`. A pending invitation token is kept in tab-scoped session storage during sign-in or email verification and cleared after acceptance.

## Web selection

Core Next.js routes are `/workspaces`, `/workspaces/new`, `/workspaces/:id`, and `/workspaces/:id/settings`. On entry, the browser loads `/me`, initializes the personal workspace, then lists authorized memberships. The saved ID under `vaartiva-selected-workspace:v1:<User.id>` is a navigation hint only. If it is absent or no longer in the authorized list, the personal workspace is selected. The workspace page fetches its own ID from the API; it does not display a previous workspace's response while a new route loads. The settings page sends only a name, and the API enforces the role even if UI controls are bypassed. Web requests use same-origin Next rewrites at `/api/business`; the API itself keeps the paths above.

Creation and rename events emit structured server logs. VRT-030 membership and invitation access changes use the append-only `access_audits` table in the same transaction as their state changes. Production retention and export policy still need deployment configuration.

## Local verification

Install with `bun install --frozen-lockfile`. If local env files do not exist, copy `infra/.env.example` to `infra/.env` and `apps/api/.env.example` to `apps/api/.env`. Set the PostgreSQL password and URLs consistently, and give Better Auth a secret of at least 32 characters. The API runtime reads `apps/api/.env`; Prisma CLI reads `infra/.env`. Then, from the repository root:

```bash
docker compose --env-file infra/.env -f infra/compose.yaml up -d postgres
docker compose --env-file infra/.env -f infra/compose.yaml --profile auth up -d mailpit
bun run db:migrate:dev
bun run dev
```

Review the migration and target development database before `db:migrate:dev`. The web server uses port 3000 and forwards to the API at port 5000 unless `API_INTERNAL_URL` changes it. Mailpit's captured verification mail is at `http://127.0.0.1:55435`. Run `bun run check` and `TEST_DATABASE_URL=<local database ending _test> bun run db:test` for isolated database checks. The test role needs `CREATEDB`; the suite creates and drops random disposable databases.

For a manual pass: register and verify account A, create an organization, open its Members page, and invite account B as MEMBER. Open the message in Mailpit. Sign up or sign in as B with the invited address, verify it, and accept. Confirm B can view the member directory but cannot invite. As A, promote B to ADMIN and confirm B can invite MEMBER but not ADMIN. Demote and remove B, then confirm B loses organization access while retaining personal workspace access. Reinvite B and confirm historical memberships remain in the database.
