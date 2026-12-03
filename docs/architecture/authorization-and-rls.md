# Authorization and PostgreSQL RLS

VRT-032 applies a typed, default-deny policy in `apps/api/src/authorization/policy.ts`, then uses PostgreSQL RLS as a second check on implemented business tables. Better Auth verifies registered sessions; the separate guest cookie is verified by its stored token digest. Roles, membership, meeting authority, invitation state, and guest admission are read from current database records inside the mutation transaction. Browser-selected workspaces and client-supplied roles are never authority.

## Route-to-policy inventory

| Business route | Policy action | Trusted facts |
| --- | --- | --- |
| `GET/PATCH /me` | `account.read/update` | Verified user ID equals account ID |
| `GET/PATCH /me/settings` | `account.settings.read/update` | Verified user ID equals account ID |
| `GET/PUT/DELETE /me/avatar` | `account.avatar.read/update/remove` | Verified user ID and server-owned object key |
| `POST /me/workspaces/initialize` | `workspace.initialize` | Verified registered account; personal owner constraint |
| `GET/POST /workspaces` | `workspace.list/create` | Verified registered account; current memberships for listing |
| `GET/PATCH /workspaces/:id` | `workspace.read/rename` | Current membership, workspace type and role |
| `GET/PATCH/DELETE /workspaces/:id/members[/:memberId]` | `members.read/changeRole/remove` | Locked workspace, current actor and target memberships |
| `GET/POST /workspaces/:id/invitations` | `invitations.read/create` | Locked organization and current actor role |
| `POST/DELETE /workspaces/:id/invitations/:id[/resend]` | `invitations.resend/revoke` | Current actor role and invitation grant |
| `POST /workspace-invitations/accept` | `invitations.accept` | Verified recipient email, token digest, pending invitation and current issuer role |
| `GET/POST/DELETE /meetings/:id/guest-invitations[/:id]` | `meeting.guestInvitations.read/revoke`, `meeting.guests.invite` | Active membership and creator, HOST or CO_HOST relationship |
| `GET /meetings/:id/guests`, `POST /meetings/:id/guests/:id/{admit,deny,revoke}` | `meeting.guests.read/manage` | Locked meeting, current host authority and guest state |
| `GET /guest/{session,admission}`, `POST /guest/sign-out` | `guest.session.read/revoke`, `guest.admission.read` | Verified guest session and exact guest/meeting scope |

The anonymous `POST /workspace-invitations/inspect` and `POST /guest/invitations/{inspect,redeem}` routes are high-entropy token bootstrap flows with rate limits. They have no authenticated principal to evaluate; their SQL access is restricted to the supplied digest and purpose. Better Auth's native routes use the separate authentication role. Unimplemented meeting CRUD, media, documents, knowledge, consent and AI actions have no policy action or database grant.

The policy evaluator accepts only registered and guest principals and explicit action/resource combinations. Unknown actions, missing facts, removed memberships and inconsistent scope deny. The API keeps 401 for missing authentication, 403 for exposed forbidden operations, and 404 for inaccessible tenant resources. Mutations retain their existing workspace lock order and check current facts inside the transaction. Invitation email delivery occurs after the issuance transaction; if the issuer is demoted during delivery, the API returns its last authorized invitation view and the stored delivery status may remain `PENDING`. A statement already running before revocation commits may use its earlier PostgreSQL snapshot; new authorization decisions after commit see the revocation.

## Database identities and transaction context

The migration owner applies Prisma migrations and owns the tables. `vaartiva_app` and `vaartiva_auth` are non-login grant groups provisioned separately by a PostgreSQL role administrator. Each API login belongs to exactly one group. `DATABASE_URL` uses the business group; `AUTH_DATABASE_URL` uses the authentication group; `MIGRATION_DATABASE_URL` uses the DDL owner. The auth pool can access Better Auth tables and users, but has no business-table grant. The business pool has selected user columns, rate limits, and protected business grants. Neither pool may own protected tables, inherit an elevated role, create schema objects, truncate business tables or bypass RLS. Startup checks the configured roles and RLS catalog before listening. Both pools close at shutdown.

`withAuthorizationContext` starts a Prisma interactive transaction, validates the verified principal or a narrow token bootstrap purpose, sets every `vaartiva.*` setting with parameterized `set_config(..., true)`, and passes only that transaction client to the callback. Empty values clear irrelevant principal fields. PostgreSQL discards these settings on commit or rollback; no request identity is stored at session level. The RLS helpers reject malformed UUIDs, missing or mixed contexts, and expired or revoked session records. Workspace and meeting IDs are requested scope, never evidence of membership. Tests reuse one connection after commit and rollback and run concurrent account contexts.

Custom settings are supplied by the trusted API. A process able to execute arbitrary SQL with its database credential can change them, so RLS limits accidental unscoped queries and enforces least privilege; it is not a sandbox for a compromised API process or a substitute for parameterized SQL.

## Table coverage

| Table | Runtime RLS and grants | Bootstrap or limit |
| --- | --- | --- |
| `workspaces` | RLS SELECT for active member, INSERT for verified owner provisioning, UPDATE name for OWNER/organization ADMIN; no DELETE | Pre-generated UUID and `workspace_create` scope permit Prisma `INSERT RETURNING` before owner membership exists. |
| `workspace_members` | RLS directory/own rows, initial OWNER or matching invitation INSERT, eligible role/removal UPDATE; no DELETE or tenant-column UPDATE | Current invitation recipient/issuer facts are checked by owner functions. Historical rows remain. |
| `workspace_invitations` | RLS manager or matching digest SELECT, role-limited manager INSERT/UPDATE, recipient-bound acceptance; no DELETE | Token inspection and acceptance use digest scope; recipient must be verified. A narrow owner function expires pending invitations for one email and returns only a conflict bit, so an ADMIN can replace an expired owner-issued ADMIN invitation without reading it. |
| `meetings` | RLS host or matching guest-token SELECT; no runtime INSERT/UPDATE/DELETE | Creation/lifecycle APIs are not implemented. A restricted lock function preserves host and redemption ordering. |
| `meeting_participants` | RLS host SELECT and admitted-guest PARTICIPANT INSERT; no UPDATE/DELETE | Existing registered roster records are retained. |
| `guest_invitations` | RLS host or matching digest SELECT, host INSERT/revoke, one-use token redemption UPDATE; no DELETE | Redemption requires a newly created guest identity and session in the same transaction. |
| `guest_identities` | RLS host, exact guest, or matching bootstrap token SELECT; token redemption INSERT; host admission UPDATE; no DELETE | A pre-generated guest UUID supports `INSERT RETURNING` before the row can be queried. |
| `guest_sessions` | RLS exact token/session SELECT, redemption INSERT, self sign-out UPDATE; no DELETE | Session verification precedes guest principal construction. |
| `access_audits` | RLS actor-scoped SELECT/INSERT; no UPDATE/DELETE | Existing append-only trigger remains. Raw secrets are not recorded. |
| `users` | No RLS; selected columns and profile fields are granted to business role; auth role has account access | Better Auth must register and verify before a principal exists. The business role can read permitted user columns across rows; API policy and field selection enforce account and directory privacy. A later field-specific database view may narrow this further. |
| `auth_sessions`, `auth_accounts`, `auth_verifications`, `auth_rate_limits` | No RLS; auth role owns native flows; business role gets `auth_accounts.user_id` existence and rate-limit DML only | Session validation helpers read auth/guest sessions as the migration owner. No browser or worker credential is granted. |

All nine protected business tables have command-specific policies. The runtime login is not a table owner, so it is subject to RLS. `FORCE ROW LEVEL SECURITY` is not used: reviewed owner functions and existing integrity triggers need full-row visibility to avoid recursive membership checks and to enforce deferred owner/roster constraints. The migrations fix their search path with `pg_temp` last and revoke PUBLIC execution. Callable privileged helpers return relationship booleans, lock a token-authorized workspace/meeting, or perform the exact-email invitation expiration and conflict check after verifying current manager authority. No helper returns arbitrary user rows or accepts dynamic SQL. PostgreSQL RLS remains row-level: API field selection controls columns, and R2/LiveKit need separate authorization.

## Rollout and recovery

Use a maintenance window so old API instances cannot issue context-free queries after RLS activates. Back up and inspect the target database. Provision non-login groups and separate login credentials through the role administrator, ensure the migration connection owns existing tables, and review grants/function ownership. Stop old API instances. Apply the forward Prisma migration with `MIGRATION_DATABASE_URL`, set the restricted `DATABASE_URL` and `AUTH_DATABASE_URL`, then start the new API. Its startup role/RLS check fails closed. Run restricted-role catalog and business smoke tests before reopening traffic. No migration runs on API startup.

For an existing local volume, run the role provisioning file explicitly; Docker initialization scripts do not rerun. `bun run db:test` provisions the groups only on a validated local `_test` server, creates random disposable databases and login roles, and checks actual restricted credentials. Never reset a populated volume to add roles. If rollout fails, keep the API stopped, inspect Prisma migration status and database logs, then use a reviewed forward fix or verified backup recovery. Do not switch ordinary traffic to the migration credential or disable RLS as a runtime workaround.

## API-owned repositories

The API's account repository selects the caller's profile and settings, updates only permitted
fields, and conditionally replaces avatar references. Its workspace repository looks up active
memberships by canonical user and workspace; the membership repository scopes target members to
the requested workspace. The callers still evaluate policy and coordinate transactions and locks.
Call these functions only with the transaction passed by `withAuthorizationContext`; neither an ID
nor a row returned by a repository proves permission. Never obtain the global Prisma client from a
protected repository. Invitation and guest flows retain their existing specialized persistence and
lock order.
