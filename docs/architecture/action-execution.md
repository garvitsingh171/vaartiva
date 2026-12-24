# Action execution — VRT-140–144

## Discovery and phased plan

The starting tree is clean at merged VRT-135–139 (`91d5dd6`). Inspected root/web
AGENTS, root/API/worker READMEs, ADR-0003 and proposed ADR-0005, connector operating
contract/report and actual registry, credential, context, proposal and approval
code; task service/policy/board contracts, meeting timezone validation, current
Prisma schema/migrations, agent registry/orchestrator/recovery, service auth,
audit, privacy boundaries and CI. Existing API baseline typecheck and 154 tests pass.
Native remains deferred. No Redis/BullMQ is installed as general execution
infrastructure; PostgreSQL already owns durable leases. Source authorization,
verified sessions and append-only approval audits are reusable. SDK/approval
foundation is implemented but disabled by default; external adapters/dispatcher
are missing. Google sign-in is identity only. Real account/provider activation,
production keys, sharing and automatic external actions remain approval-blocked.

1. Extend the existing API-owned proposal domain with a bounded durable execution
   receipt/queue, unique logical operation, leased generation ownership and truthful
   dispatched/unknown states. Use PostgreSQL, no new coordination system.
2. Validate dispatcher independently with registered synthetic handlers, restart,
   duplicate, cancellation/revocation and stale completion cases. Queue entries
   reference stored snapshots, never mutable parameters or credentials.
3. Register internal task creation and call the existing task application service
   in the same transaction as its execution receipt; retain task board events.
4. Add GitHub App adapter and verified user/installation/repository intersection,
   short-lived narrowed installation tokens, bounded authorized read tools and
   controlled-mock provider tests. No PAT substitution or real app registration.
5. Add approved issue creation with pre-approved visible operation correlation;
   unknown outcomes reconcile through verified provider identity/correlation,
   never blind create retries or title-only matching.
6. Add Calendar OAuth using existing transactions/encryption, explicit owned
   calendar selection, stable event ID, exact offset/timezone/attendees/sendUpdates
   and retrieval-based reconciliation. No recurrence/conference/sharing expansion.
7. Wire shared web previews, durable status/cancel/reconcile, security/audit/privacy,
   OpenAPI and fixtures; run affected and full runtime gates plus confidentiality.

The API remains owner of connections, secrets, approvals and execution. Python
suggests registered candidates only. The live transport is disabled unless explicit
local operator activation is supplied; production is refused. Tests inject controlled
mock transport, make no requests to real accounts and label simulated outcomes.
No production/shared migration, reset, push, merge or deployment is authorized.

## Runtime and lifecycle

```mermaid
flowchart LR
  A[Validated private agent candidate] --> S[Human destination and options]
  S --> P[Immutable proposal and digest]
  P --> H[Owner approval]
  H --> Q[(API PostgreSQL execution queue)]
  Q --> D[Leased API dispatcher]
  D --> G[Fresh source, agent, session and resource authority]
  G --> T[Existing task service transaction]
  G --> E[Allowlisted provider adapter]
  T --> R[Verified receipt and audit]
  E --> R
  E --> U[Uncertain outcome]
  U --> C[Read-only reconciliation]
  C --> R
```

The API owns `connector_action_executions`; this extends its existing proposal
module and PostgreSQL lease pattern. Approval and enqueue commit in one
transaction when `ACTION_EXECUTION_ENABLED=true`. If execution is disabled, approval
remains a proposal decision; the owner can later submit that same unexpired digest
to the queue API. A unique proposal and domain-separated operation key bind one
logical execution. The queue stores IDs/digest/ownership/deadlines, never credentials
or a mutable action payload. Existing synthetic notes stay proposal-only.

`QUEUED → RUNNING → SUCCEEDED` requires a verified side effect. A pre-dispatch
transient/rate-limit failure may become `RETRY_SCHEDULED`; validation, authorization,
expired deadline and exhausted budget become `FAILED`. Cancellation before the
dispatch marker becomes `CANCELLED`. Every uncertain dispatched operation becomes
`RECONCILIATION_REQUIRED`; it cannot automatically issue another create request.
A successful read reconciliation may transition it through `RUNNING` to `SUCCEEDED`.
Approval, queueing and dispatch are independently visible and never proof of success.

The existing workspace lock serializes claim decisions; generation, lease token,
status and lease deadline fence completion updates. Each attempt has a 30-second
lease and a 20-second abort signal. HTTP boundaries honor aborts, reject redirects,
limit response bytes to 1 MiB and bound pagination. Claims/retries/reconciliations
share a persisted three-attempt budget and the original approval deadline (at most
10 minutes). Read-only reconciliation may inspect an already-dispatched operation
after that deadline; it never grants a new write. Provider Retry-After seconds/HTTP
dates and GitHub reset hints are honored; a delay beyond the deadline fails closed.
All errors and worker logs contain bounded classifications/IDs, never raw provider
responses, request bodies or tokens.

```mermaid
sequenceDiagram
  participant U as Owner
  participant A as API
  participant D as PostgreSQL
  participant P as Provider
  U->>A: Approve exact proposal digest
  A->>D: Approval audit + unique queued execution (one transaction)
  A->>D: Claim generation and lease
  A->>A: Revalidate stored digest, current session, agent and sources
  A->>P: Read resource scope / refresh narrowed credentials
  A->>D: Final authority check + durable dispatch marker
  A->>P: Exact approved mutation
  alt Verified provider response
    A->>D: Fenced success receipt + audit
  else Timeout or unverified response
    A->>D: Reconciliation required
    U->>A: Check prior outcome
    A->>P: Read prior correlated resource only
    A->>D: Verified success or still uncertain
  end
```

A database fence does not fence a provider that already received a request. Local
cancellation/revocation cannot undo provider acceptance, event invitations or a
completed task. Connection changes invalidate pending proposals and fence queued/
running executions. Source/agent/private-history deletion cascades proposals,
cancels unstarted work, preserves uncertainty after dispatch, and erases result
content even from terminal receipts. Result disclosure also requires current source
access. Personal deletion cascades owned rows; exports contain execution metadata
only in `action-executions.json` (archive schema 6), excluding proposal bodies,
provider links, agent output and all credentials. No new retention period is invented.

## Capabilities and authorization

- `vaartiva-tasks@1.0.0 / tasks.create`: same task validation, enums, assignee checks,
  authorization and application service as the task board. The task and successful
  execution receipt/audit commit in one transaction. Existing task change events
  publish after commit; clients can recover the board snapshot if an event is lost.
- `github@1.0.0`: `repositories.list`, `issues.list`, `issues.create`. Reads are
  bounded, permitted repository metadata/issues only; no content, administration,
  search, labels, assignees or milestones. Pull requests are excluded from issue lists.
- `google-calendar@1.0.0`: `calendars.list`, `events.create`, restricted to explicitly
  selected **owned** calendars. Writable shared calendars are deliberately excluded.

Write capabilities intersect the existing decision analyst's
`structured_analysis / decision_analysis` authority. The human selects a stored
candidate; the API derives exact title/body from that candidate and independently
validates human destination/options. Delegated agents are ineligible. The existing connector source predicate also
excludes transcript-provenance knowledge; these action flows require eligible
non-transcript evidence and do not override transcript consent/publication policy. Internal task
assignments/deadlines remain empty unless explicitly selected; no inferred owner or
provider identity mapping exists. A new request/digest is required for changed material
parameters. Agent reads intersect the existing knowledge specialist's
`knowledge_retrieval / knowledge` authority through a private server-owned read
bridge. They revalidate completed execution, source and connection authority before
and after provider calls. This does not automatically ingest external text into agent
prompts or meeting context. Returned content is marked untrusted/private; it grants
no instructions, capabilities, publication rights or write authority.

Execution independently checks the immutable canonical envelope/digest, authentic
approval audit, current owner session, membership, scope, source provenance,
registered pinned connector/capability/agent versions, current capability flags,
connection authorization revision and granted scopes. Publication permission uses
the existing `knowledge.publish` policy, separately from read permission, before
proposal creation and immediately before mutation. The task service adds its own
target authorization. Provider preflight rechecks exact repository ID/name or calendar
ID/name; renaming/transfer requires a newly reviewed proposal. The dispatch API accepts
only stored IDs/digest or an empty command body. No payload overrides, URLs, modules,
arbitrary functions or provider credentials are accepted from agents/clients.

## GitHub App

Connection uses GitHub App user authorization with S256 PKCE, one-use state and the
existing encrypted, session/workspace/provider-bound authorization attempt. The API
verifies `/user/installations`, the user's repository intersection, installation app
identity/suspension, and the app bot identity. Client-selected installation/repository
IDs are untrusted until verified. Installation tokens request only the selected
repository IDs, `metadata:read` and `issues:write`. User tokens, refresh tokens and
short-lived installation tokens are sealed in the existing credential store with
provider-bound AAD. Refresh is leased and fenced against revocation. Expiring user
authorization is refreshed before obtaining a new narrowed installation token.
The app signing key remains in a protected server secret file, accepting GitHub's
RSA PKCS1 PEM through Node's established key parser and JOSE RS256 signing.

Issue approval includes exact repository, title/body and a **visible operation UUID
marker**. Nothing is appended after approval. GitHub documents no create-issue
idempotency parameter. On uncertain results the adapter scans up to 10 pages of 100
issues, requires the app bot identity plus exact title/body/marker and exactly one
match; absent, edited, duplicate or out-of-window matches stay uncertain. A second
create is never used as reconciliation. This is conservative duplicate prevention,
not an external exactly-once guarantee. Revocation commits locally first, then tries
to revoke the installation token and the user's app authorization. Revoking a grant
also affects other GitHub OAuth tokens for that user/app; the UI discloses this.
Webhooks are unnecessary for this scope; provider access is revalidated on demand.

Reviewed official contracts: [installation tokens](https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/generating-an-installation-access-token-for-a-github-app),
[user authorization](https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/generating-a-user-access-token-for-a-github-app),
[issue creation](https://docs.github.com/en/rest/issues/issues#create-an-issue), and
[authorization revocation](https://docs.github.com/en/rest/apps/oauth-applications#delete-an-app-authorization).
The adapter pins REST version `2026-03-10`.

## Calendar OAuth and scheduling

Calendar permission is separate from Better Auth Google sign-in. It uses a separate
operator-configured OAuth client and existing state/PKCE/encryption/refresh/revocation
infrastructure. Requested scopes are exactly
`https://www.googleapis.com/auth/calendar.calendarlist.readonly` and
`https://www.googleapis.com/auth/calendar.events.owned`. Scope escalation fails.
The account label is intentionally generic; the owner explicitly selects a returned
owned calendar by stable ID and name. No sign-in email is assumed to identify it.

Approval includes exact title/description, calendar ID/name, start/end with explicit
UTC offsets, IANA timezone, attendee emails (max 20), location, notification choice,
stable event ID and `availability: NOT_CHECKED`. Temporal rejects invalid DST offsets,
nonexistent times and implicit local timestamps. Duration is 5–720 whole minutes,
using existing schedule validation and its 24-month horizon. Availability/free-busy,
all-day events, recurrence, automatic rescheduling and conference creation are not
implemented. Missing scheduling details return validation, not guessed values.

The approved stable event ID is a 64-character hexadecimal value (a subset of
Calendar's accepted base32hex alphabet). Insert sends the exact approved ID and
private correlation property, explicit `sendUpdates=all|externalOnly|none`, and no
conference request. Success requires verified ID, schedule/timezone, content,
attendees, location and safe Google URL. A conflict, lost response or changed payload
requires GET-by-ID verification; never another insert. Provider invitation delivery
is not verified. Even `none` is not a promise that Google sends no system emails.
Google documents collision-detection limitations; do not describe this as exactly-once
invitation delivery.

Official contracts: [OAuth web-server flow](https://developers.google.com/identity/protocols/oauth2/web-server),
[owned calendar discovery](https://developers.google.com/workspace/calendar/api/v3/reference/calendarList/list),
[event insertion and ID/notification semantics](https://developers.google.com/workspace/calendar/api/v3/reference/events/insert).

## Local operation and future provider setup

All flags default off except the selected mock mode. `CONNECTORS_ENABLED` enables
local definitions and connection/proposal APIs; `ACTION_EXECUTION_ENABLED` enables
approval-to-queue and processing. Existing agent/facilitation feature flags and
independent credential-store keys remain required. These connectors and execution
refuse `NODE_ENV=production` regardless of flags. Key rotation uses the existing
`CONNECTOR_CREDENTIAL_KEYS` / `CONNECTOR_CREDENTIAL_ACTIVE_KEY_ID` mechanism; retain
old keys until rotation completes. Never reuse authentication secrets.

For synthetic development, enable the local flags, independently generate a
credential key and use workspace settings to enable tasks/connect mock GitHub or
Calendar. Provider confirmation screens explicitly identify simulations. A real
internal task is created in the local Vaartiva database; synthetic provider actions
create only bounded, per-runtime in-memory fixtures. These fixture side effects do
not survive API/worker restart or cross process boundaries. A restarted uncertain
simulation therefore remains uncertain; it must never fabricate a success or repeat
an uncertain create. Durable execution records survive independently.

The owner can run approved actions through the status UI. For background operation,
invoke `bun run --cwd apps/api actions:process --batch=10` periodically using existing
restricted `DATABASE_URL` and `PRIVACY_DATABASE_URL`, plus `WEB_APP_URL`. The batch
runs bounded deadline/session/crash cleanup, fetches only minimal eligible work metadata
through a restricted privacy function, and dispatches under the original principal
and session. No scheduler daemon or automatic production activation is installed.
Queued work from an expired session fails/cancels; signing in does not silently
renew approval. Retry scheduled work waits until its stored timestamp.

Future **explicitly authorized non-production** live validation requires:

1. Project-owner approval to register apps, permissions, callbacks and real account
   access. Set `CONNECTOR_PROVIDER_MODE=live`, `CONNECTOR_REAL_READS_ENABLED=true`
   and `CONNECTOR_OPERATOR_APPROVAL` to the approved change/reference. Set
   `CONNECTOR_REAL_ACTIONS_ENABLED=true` only for separately authorized real mutations
   and revocations. Mode changes require API restart and new connections; mock
   credentials never become live credentials.
2. GitHub App owned by the approved operator, installed only on selected repositories,
   metadata read/issues write, user authorization enabled and matching app/client
   identities. Supply `GITHUB_APP_ID`, `GITHUB_APP_CLIENT_ID`,
   `GITHUB_APP_CLIENT_SECRET`, `GITHUB_APP_PRIVATE_KEY_FILE` (server-only, mode 0600).
   Do not substitute a PAT. Register the exact callback computed below. Collect the
   installation/repository IDs for user selection; the API still verifies ownership.
3. Separate Google Calendar OAuth client/consent configuration approved for the two
   exact scopes, enabled Calendar API and approved test users. Supply
   `GOOGLE_CALENDAR_CLIENT_ID` and `GOOGLE_CALENDAR_CLIENT_SECRET`. Register the exact
   callback, independently of sign-in. Google verification/publishing is not performed.
4. Redirects derive from configured `WEB_APP_URL`/public origin and the selected
   workspace: `/api/business/workspaces/{workspaceId}/integrations/providers/github/callback`
   or `/api/business/workspaces/{workspaceId}/integrations/providers/google-calendar/callback`.
   Register each actual full URI; no wildcard redirect is accepted or invented here.
   The API consumes state/code and redirects to fixed workspace settings. Proxy access
   logs must omit/redact OAuth query strings. Request/application logs never include them.

No real app registration, accounts, keys, external reads/writes, invitation sends,
paid calls, production migration or deployment was performed for this implementation.

## Recovery and threat model

- Duplicate queue delivery: unique logical operation + atomic claim; terminal writes
  are immutable. Internal task mutation and receipt share a transaction/request ID.
- Crash before dispatch: lease expiry permits a bounded new claim. Crash after the
  durable dispatch marker: cleanup/worker moves to reconciliation, never repeats create.
- Late response, cancellation or revocation: generation/lease CAS rejects stale receipt
  writes. External acceptance can still happen; preserve uncertainty without compensation.
- Changed source/membership/consent/agent/connection: revalidate and fail closed;
  retained receipts never authorize new provider access. Result cleanup follows source
  deletion; personal exports expose minimal metadata only. Guests/delegated identities
  cannot manage connections, approve, read provider data or dispatch.
- Prompt injection: provider content is private untrusted evidence, never executable
  configuration. Fixed provider origins/paths, redirect refusal, closed schemas,
  bounded pages/bytes and registry resolution prevent model-chosen network tools.
- Secrets: server-only encrypted credentials, session/provider-bound AAD, protected
  app key file, redacted classifications and metadata-only logs/audits. The dispatcher
  is trusted API code, not an endpoint granting arbitrary business writes to a worker.

For `RECONCILIATION_REQUIRED`, use **Check provider outcome** with a current eligible
owner/connection and remaining budget. If permission has been revoked, leave the
record uncertain and obtain separately authorized manual provider inspection; do
not reconnect an account and silently rebind an old approval. After the three-attempt
budget is exhausted no further automatic reads or writes occur. Do not reset budgets,
clear dispatch markers, edit digests or clone approved rows. Intentional new actions
require a new proposal/digest and explicit human review, including inspection of the
prior uncertain operation. No automatic undo/delete/compensation is provided.

## Persistence and contracts

Four forward migrations add connection provider metadata, the RLS-protected queue,
revocation fences, bounded recovery and result erasure/export helpers. Existing
migration history and approved ADRs are unchanged. Runtime startup now requires
73 protected tables. The privacy identity receives only narrow next/sweep/export
functions; it cannot select execution rows. The application role cannot truncate
protected tables, bypass RLS, rewrite identity or terminal receipts.

Shared SDK types and generated business OpenAPI include connection authentication,
approval-gated capability mode, execution results/status, provider authorization/read,
proposal creation and owner queue/cancel/process/reconcile endpoints. Private polling
provides status; no public execution event or model-authored success claim is added.
Existing task events are reused. No dependency, package, runtime or native build was
introduced. Tests use local disposable PostgreSQL databases and intercepted provider
transport, plus real Chromium/axe against synthetic API fixtures. The expanded local
confidentiality harness has a bounded eight-minute subprocess limit; this does not
change action deadlines, leases, provider timeouts or retry budgets. See the
[implementation report](./action-execution-implementation-report.md) for exact results.
