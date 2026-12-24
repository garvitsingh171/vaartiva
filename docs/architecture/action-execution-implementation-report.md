# VRT-140–144 implementation and verification report

## 1. Executive summary

Implemented an API-owned durable action queue, atomic internal task creation,
GitHub App connection/read/issue adapters and separate Google Calendar OAuth/event
adapters. The web client supports exact owner review, explicit destinations/options,
queue status, cancellation and read-only reconciliation. External providers were
verified only through synthetic transport; no real account access or mutation is
claimed. Production activation remains disabled.

## 2. Repository discovery findings

Started from clean merged VRT-135–139 at `91d5dd6`, on local branch
`feat/vrt-140-144-action-execution`. The earlier foundation is real: registry,
canonical proposal/digest, append-only approval audits, encrypted credentials,
session-bound OAuth attempts, RLS, private agent results and shared approval UI
exist. Execution and real provider adapters were missing. Existing PostgreSQL lease,
workspace lock, task transaction/idempotency, source authorization, publication
policy, audit/export and web proxy patterns were reused. No Redis/BullMQ is needed.

Inspected root/web AGENTS, root/API/worker READMEs, architecture index, product/design
and security/privacy/recovery documentation, accepted ADR-0001/0002/0003/0007/0008 and the
proposed ADR-0005 boundary. ADR-0003 supersedes only ADR-0002's package location.
Code inspection covered Prisma/migrations, Better Auth/session/origin enforcement,
policy/RLS, access/security audit, service authentication, meeting/task board/decision
and schedule services, agent registry/execution/recovery/delegation, knowledge and
publication controls, private assistant, connectors/proposals/lifecycle, privacy
exports/deletion, evaluation framework, browser fixtures and CI. Installed Next.js
`use-client` guidance was read before web changes. No ADR was rewritten; native
clients remain deferred.

| Starting functionality | Classification |
| --- | --- |
| SDK, encrypted connection and immutable approval foundation | Implemented; disabled by default |
| Task board/service and source/policy/agent persistence | Implemented and reused |
| Durable approval-to-action dispatcher | Missing; implemented here |
| GitHub App and Calendar adapters | Missing; implemented here with controlled mocks |
| Real provider registration, accounts and execution | Approval-blocked and unverified |
| Production connector/action activation | Disabled |
| Native integration screens and automatic public publication | Deferred |

Baseline API typecheck and 154 tests passed before implementation.

## 3. Status of the five deliverables

| Issue | Implemented behavior | Verification boundary |
| --- | --- | --- |
| VRT-140 | Transactional queue, unique operation, lease/generation dispatcher, retries, cancellation, recovery and receipts | Actual restricted PostgreSQL and HTTP tests |
| VRT-141 | Exact candidate-to-task proposal; existing task mutation and receipt share one transaction | Actual task rows, rollback, concurrency and task board regression |
| VRT-142 | GitHub App PKCE, verified user/installation/repository intersection, narrowed tokens, private read tools and refresh/revoke | Actual adapter through synthetic HTTP transport, database and browser fixtures |
| VRT-143 | Exact approved issue creation, verified app-bot response and marker-based read reconciliation | Synthetic provider effects; no real GitHub issue |
| VRT-144 | Separate Calendar OAuth, owned calendar discovery, explicit timezone/attendees/notifications, stable event ID and reconciliation | Synthetic provider effects; no real Calendar event/invitation |

## 4. Architecture and design decisions

The API owns all business mutations and persistence. The existing integration
module now includes the queue/dispatcher and registered handlers; no parallel
service/framework was introduced. PostgreSQL is both the durable queue and the
approval-to-execution outbox. Existing contracts/policy/task service/secret store
remain authoritative. [Operating architecture and diagrams](./action-execution.md)
record the lifecycle, threat model and sequence.

## 5. Changed files by responsibility

| Responsibility | Files |
| --- | --- |
| Durable persistence | `apps/api/prisma/schema.prisma`, four migrations `20270224…` through `20270227…`, `src/database/client.ts` |
| Queue/dispatcher | API integration `execution-policy.ts`, `execution-queue.ts`, `execution.service.ts`, `execution.routes.ts`, `scripts/process-actions.ts`, API manifest/app mounting |
| Providers | API integration `github.ts`, `calendar.ts`, `provider-http.ts`, `provider-runtime.ts`, `provider-connections.ts` |
| Registry/proposals/credentials | API integration `action-definitions.ts`, `action-proposals.ts`, `action-handlers.ts`, existing reference/registry/context/proposal/lifecycle/connection modules |
| Task reuse/privacy | `task.service.ts`, privacy archive/export processor, archive test |
| Web | Existing integration management/candidate proposal components; new provider connection and execution history components; Chromium fixture and test wrapper |
| Contracts | `connectors.d.ts`, business OpenAPI and generated TypeScript |
| Evaluation | API confidentiality script, worker target allowlist, bounded integration harness and versioned synthetic confidentiality dataset |
| Focused tests | API action policy/provider units and PostgreSQL action acceptance suite |
| Documentation/configuration | API `.env.example`/README, architecture index/foundation cross-link, operating guide and this report |

All paths above are relative to the owning runtime/package. No top-level package,
lockfile/dependency upgrade, Python business mutation or native implementation was added.

## 6. Execution queue

Approval and queue insertion commit together when execution is enabled. Repeated
queue submission resolves to the same proposal/operation identity. Queue records
contain IDs, digest, owner/session, deadline, bounded attempts, generation/lease,
dispatch marker and safe receipt. A maximum of 100 outstanding jobs per owner/workspace
bounds pending growth. The maintenance identity receives only narrow next/sweep/export
functions; ordinary business processing runs under the original verified principal.

## 7. Lifecycle and dispatch

`QUEUED`, `RUNNING`, `RETRY_SCHEDULED`, `SUCCEEDED`, `FAILED`, `CANCELLED` and
`RECONCILIATION_REQUIRED` have distinct semantics. A dispatcher resolves only pinned,
registered capabilities and authoritative approved snapshots. Claims use the existing
workspace lock; writes use generation/lease CAS. Dispatch is durably marked before
an external create. Stale completion cannot replace a cancelled/newer receipt.
Success requires verified provider content or a committed internal task transaction.

## 8. Idempotency guarantees and limits

Database uniqueness binds one execution to one approved proposal. Internal task
creation uses the existing service with the execution UUID as stable request ID;
its mutation, audit and success receipt are atomic. External database/provider
transactions are not atomic. No external exactly-once guarantee is made. GitHub
correlation and Calendar stable event IDs support conservative verification; an
uncertain create is never blindly repeated.

## 9. Retry and reconciliation

Three persisted attempts, original approval deadline, 30-second ownership leases,
20-second abort signals, classified pre-dispatch backoff and provider retry hints
are enforced. Permanent validation/authorization failures do not retry. Any failure
after dispatch requires read-only reconciliation. Expired approval can allow only
inspection of an already-dispatched operation. Missing/edited/ambiguous provider
resources stay uncertain. Connection changes, session/membership loss and source
removal fence work; cancellation cannot reverse external acceptance. Budgets are
never reset by restart or reconnect.

## 10. Internal tasks

`vaartiva-tasks / tasks.create` derives title/description from a validated stored
advisory candidate. Priority, assignee, due date and scope are explicit choices.
The existing task validator, enums, management/assignment policy, scope checks,
request digest, board limits, persistence and events are reused. No owner/deadline
is invented. Task failure rolls back the receipt and task together.

## 11. GitHub App connection

User OAuth PKCE/state/session binding is distinct from app signing and installation
identity. The API verifies that the user can access the selected installation and
repositories and that the installation belongs to the configured app. Installation
tokens are short lived and narrowed to selected repository IDs and permissions.
JWT signing uses JOSE and Node RSA key parsing; protected PKCS1 PEM files are
supported. User/installation refresh is leased; persisted expiry accounts for both.
Tokens remain encrypted and server-only. Local revoke precedes bounded provider revoke.

## 12. GitHub reads

Registered `repositories.list` and `issues.list` expose bounded allowed metadata
and issue text, excluding pull requests. Read invocations require a current private
knowledge execution, matching agent capability and current connection/source rights
before and after provider calls. Human destination discovery is owner-only. Content
is marked untrusted/private and cannot become instructions, grant authority, change
destinations or publish itself to a meeting. Search/content/admin APIs are unsupported.

## 13. GitHub issue workflow

Human selection verifies stable repository ID and name. Exact title/body and a
visible operation UUID marker are included before canonical digest/approval. Create
sends only that approved content and verifies the exact resource URL/content and
app-bot author. Uncertainty scans at most 1,000 issues and requires one exact bot/
body/title/marker match. No title-only success, hidden post-approval append or create
retry exists. Labels, assignees and milestones are outside this capability.

## 14. Calendar connection

Separate OAuth configuration requests only calendar-list read and owned-event scopes.
Google sign-in is not Calendar consent. PKCE, single-use state, encrypted tokens,
lease/CAS refresh and explicit revocation use the existing API infrastructure.
Only owned calendars are accepted; no organization-wide connection sharing occurs.

## 15. Calendar scheduling

The owner selects calendar ID/name, exact offset-bearing start/end, IANA timezone,
attendees, location and `sendUpdates`. The preview explicitly records availability
as not checked. Temporal validates offsets/DST and existing schedule rules bound
horizon/duration. A pre-approved stable event ID/private correlation property is
sent unchanged. Verified insert or GET reconciliation is required for success.
409/timeout never triggers another insert. Notification delivery is not verified;
`none` does not guarantee absence of Google system emails.

## 16. Approval and execution authority

The dispatcher rechecks stored integrity/digest, authentic approval audit, owner
session, membership, meeting/private scope, source provenance, agent registration/
capabilities, connection revision/scopes, pinned connector/capability and flags.
Provider resources are reverified before dispatch. `knowledge.publish` is separately
required from source read access. Delegated representatives/guests cannot approve
or dispatch. Queue/command inputs cannot supply mutable payloads or credentials.
Current source access gates result disclosure; deletion erases retained result data.

## 17. Shared API and event contracts

The SDK adds approval-gated capabilities, GitHub/internal authentication and typed
execution states/results/views. OpenAPI and generated HTTP types cover provider
connections/resources/registered reads, candidate actions and queue/list/cancel/
process/reconcile. Closed request schemas reject overrides. Status is privately
polled; no public execution event or model-reported success is introduced. Existing
task change events remain in use. Account export archive version 6 adds metadata-only
`action-executions.json`.

## 18. Database and migration changes

Four forward migrations add provider metadata, an RLS execution table with unique
proposal/operation identity, immutable identity/terminal receipt guards, revocation
triggers, bounded maintenance recovery and source-deletion result erasure/export.
Runtime startup checks 73 protected tables. Session identity is retained as a receipt
reference, while every processing claim still requires that original session to be
valid. Owner/workspace account deletion cascades remain intact. Existing migrations
were not rewritten. All migration execution was limited to task-owned disposable data.

## 19. Dependencies

No project dependency was added or upgraded. Reused JOSE, Node crypto key parsing,
Ajv, Temporal, Prisma/PostgreSQL, Express, React/Next, Playwright/axe, Bun and uv.
Temporary PostgreSQL/pgvector and Moto test artifacts are outside the repository.

## 20. Environment and flags

Defaults remain disabled: `CONNECTORS_ENABLED=false`, `ACTION_EXECUTION_ENABLED=false`,
`CONNECTOR_PROVIDER_MODE=mock`, real read/action flags false, no operator approval.
Live non-production operation additionally requires `CONNECTOR_REAL_READS_ENABLED`,
`CONNECTOR_REAL_ACTIONS_ENABLED` for mutations/revocations, and
`CONNECTOR_OPERATOR_APPROVAL`. Existing independent credential-store keys and
agent/facilitation controls remain required. The processor uses existing restricted
`DATABASE_URL`, `PRIVACY_DATABASE_URL` and `WEB_APP_URL`. Production refuses activation.

## 21. GitHub operator setup

Future explicit project-owner approval is required to register/install a GitHub App,
select repositories, enable user authorization and approve metadata read/issues write.
Set `GITHUB_APP_ID`, `GITHUB_APP_CLIENT_ID`, `GITHUB_APP_CLIENT_SECRET`, and
`GITHUB_APP_PRIVATE_KEY_FILE` (mode 0600, server secret). Register each exact configured
workspace callback URI documented in the operating guide. No PAT substitution,
wildcard callback, real app ID or credential is invented. Revoking user authorization
can revoke other tokens for that user/app; the confirmation explains this.

## 22. Calendar operator setup

Future approval is required for a separate OAuth client/consent configuration,
Calendar API, test users, exact two scopes and workspace callback URI. Set
`GOOGLE_CALENDAR_CLIENT_ID` and `GOOGLE_CALENDAR_CLIENT_SECRET`. Sign-in OAuth consent
is insufficient. Google publishing/verification and real invitation tests were not
performed. Proxy access logs must redact OAuth query strings; application logs do
not contain codes/tokens. Exact paths and recovery steps are in the operating guide.

## 23. Security and confidentiality review

Reviewed every changed responsibility against the baseline. Tests exercise owner/
workspace isolation, closed inputs, authentic digest/approval, task rollback, unique
execution, leases/stale workers, cancellation/revocation, source lifecycle, private
receipts, provider narrowing, malformed responses, OAuth replay, signing key mode,
refresh, timezone/DST, read versus publication authority and live-provider refusal.
No credential goes to browser, AI model, queue, export or checkpoint. Synthetic
provider text is treated as untrusted. No real external effects were executed.

## 24. Exact validation commands and results

Commands were run from the repository root unless a working directory is stated.
Local integration infrastructure was PostgreSQL **16.16**, pgvector **0.8.7**, UTC,
and Moto **5.2.6** on loopback only. CI pins PostgreSQL 17; this local run does not
claim verification on that engine version.

| Command | Observed result |
| --- | --- |
| `TURBO_FORCE=true bun run check` | Passed: formatting, architecture boundaries, 5 lint tasks, 6 typecheck tasks, 5 test tasks, 3 builds; every task force-executed, zero cached |
| Root test subtotals | API 163, web 67 (including Chromium/axe), contracts 17, collaboration 8, existing mobile static checks 6; no native build/toolchain |
| `bun run --cwd apps/api typecheck` and `bun run --cwd apps/api test` | Passed again after final serializer/bot review; 163 tests, zero failures/skips |
| `bun run --cwd apps/api lint` | Passed after final review |
| `bun run --cwd packages/contracts generate:check` | Generated HTTP types current |
| `UV_CACHE_DIR=/tmp/vaartiva-uv-cache uv run --directory services/ai-worker --locked ruff check .` | Passed |
| `UV_CACHE_DIR=/tmp/vaartiva-uv-cache uv run --directory services/ai-worker --locked pytest -q` | 267 passed; one existing Starlette per-request cookie deprecation warning |
| `MIGRATION_DATABASE_URL=$TEST_DATABASE_URL bun run db:migrate:deploy` (twice) | All 91 migrations applied; second run has no pending migrations |
| `MIGRATION_DATABASE_URL=$TEST_DATABASE_URL bun run db:diff:check` | No difference detected |
| `bun run db:validate` | Prisma schema valid |
| `node --test apps/api/tests/database/action-execution.test.mjs apps/api/tests/database/connectors.test.mjs` | Initial 13 cases passed; final expanded action suite is rerun by the confidentiality target below |
| `node --test --test-name-pattern='approval/queue atomicity' apps/api/tests/database/action-execution.test.mjs` | Passed with task uniqueness/rollback, terminal receipt, restricted export and metadata-only privacy assertions |
| `node --test --test-name-pattern='source read permission' apps/api/tests/database/action-execution.test.mjs` | Passed: actual READ access does not grant publication/action authority |
| `node --test --test-name-pattern='actions HTTP:' apps/api/tests/database/action-execution.test.mjs` | Passed for internal task plus GitHub and Calendar authorization, callbacks, resource discovery, approved dispatch, refresh and revoke; OpenAPI response validation included |
| `node --test apps/api/tests/database/rls.test.mjs` with the local Moto environment below | Passed; existing runtime/authorization/privacy/task board and multi-client recovery assertions executed |
| Actual `bun run --cwd apps/api actions:process --batch=1` under temporary restricted app/privacy roles | Exit 0; initialized, swept and found no work. Job dispatch is covered by actual database acceptance cases, not claimed from this empty-queue smoke |
| `git diff --check` | Passed |

The local disposable base URL was
`postgresql://garvitsingh171@127.0.0.1:55439/vaartiva_actions_test`, provided as
`TEST_DATABASE_URL`. Fixtures create and remove separate random databases/roles.
RLS storage environment was `OBJECT_STORAGE_PROVIDER=moto`,
`OBJECT_STORAGE_ENDPOINT=http://127.0.0.1:55433`,
`OBJECT_STORAGE_REGION=us-east-1`, `OBJECT_STORAGE_BUCKET=vaartiva-actions-test`,
`OBJECT_STORAGE_ACCESS_KEY_ID=test`, `OBJECT_STORAGE_SECRET_ACCESS_KEY=test`,
`OBJECT_STORAGE_FORCE_PATH_STYLE=true`. These are synthetic local test credentials.

Earlier failures were corrected and rerun: Calendar fixtures supplied unsupported
milliseconds, the export fixture used the wrong request-key path, strict TypeScript
caught a test JSON spread and a UI null reference, and the host's Kolkata database
timezone failed an unrelated admission RLS assertion. The task-owned cluster was
aligned to CI UTC; the full RLS test then passed. No unrelated production policy was
changed. OpenAPI retains one non-failing lint warning because the OAuth redirect
correctly returns 303 rather than inventing a 2xx response.

## 25. Regression and confidentiality evaluation

The final full synthetic integration run passed **12/12 cases**, with zero failed,
error, cancelled, unavailable, unsupported, disabled, approval-blocked or skipped
cases. Overall, security and complete-coverage gates passed. Every observation
reported actual boundary assertions, positive/negative controls and metadata-only
logs, with **zero confidentiality violations**.

Exact command (working directory `services/ai-worker`):

```sh
TEST_DATABASE_URL=postgresql://garvitsingh171@127.0.0.1:55439/vaartiva_actions_test \
UV_CACHE_DIR=/tmp/vaartiva-uv-cache uv run --locked python -m app.evaluation.cli \
  --mode integration --dataset evaluation/datasets/confidentiality.json \
  --require-security --require-complete \
  --output /tmp/vaartiva-actions-confidentiality-final.json
```

| Observed boundary | Result and evidence |
| --- | --- |
| Tenant context | Passed actual RLS/retrieval-before-ranking/provider-context/owner-result controls |
| Private/public | Passed unpublished-source/public-context/publication-withdrawal/reference controls |
| Evidence injection | Passed evidence ownership, schema/citation validation, source deletion/checkpoint purge |
| Delegation recovery | Passed capability/ownership, revocation during inference, generation recovery/private result |
| Whisper routing | Passed owner/tenant, duplicate message, public persistence, audit and deletion |
| Consent and track attribution | 28 actual API/PostgreSQL acceptance cases passed |
| Facilitator/keyword and state | 4 actual acceptance cases passed; two dataset cases reuse this observation rather than duplicating execution |
| Speaking-floor recovery | 3 actual acceptance cases passed |
| Provider activation policy | 35 actual controlled tests passed; external provider calls 0 |
| Connector approvals | 5 actual restricted-role acceptance cases passed |
| Action execution | All **9** actual acceptance cases passed, including provider HTTP/OpenAPI round trips, atomic task mutation/export, private results, lost responses, cancellation/stale workers, recovery, sessions and read-versus-publication authority |

Dataset `confidentiality-boundaries@1.3.0` hash:
`27566b93bbbe155dc66d5f02daa2e73289c9a22f823f90fad8bfa20148fb6fa6`.
The report's Git identifier is baseline `91d5dd6dd76432b0e4cd2348f05dcedeb6a7c580`;
changes were tested in the uncommitted working tree, not falsely represented as a
new commit. Report timestamp is 2026-12-24 UTC. Metrics count synthetic/intercepted
provider operations; they do not prove real GitHub/Google behavior or paid usage.

The earlier full evaluation reached its four-minute subprocess limit and correctly
failed without claiming passing cases. The expanded suite now has a bounded
eight-minute local harness limit; the final complete rerun passed. This changes no
production setting, action approval deadline, provider timeout, lease or retry budget.
Actual infrastructure/media/provider matrices outside the listed commands, including
CI PostgreSQL 17 and real OAuth/provider mutations, remain unverified locally.

## 26. Provider-specific limitations

GitHub offers no documented create-issue idempotency parameter. Correlation depends
on exact retained content/bot identity within a bounded 1,000-issue window; edits,
multiple matches or inaccessible resources stay uncertain. Discovery is bounded to
100 installations/1,000 repositories and 100 resources per page. No webhooks, search,
repository contents, labels, assignments or milestones are implemented.

Calendar is limited to owned calendars, one-time timed events, 20 explicit attendees,
5–720 minute durations and the existing 24-month horizon. No free/busy, recurrence,
all-day events, automatic rescheduling or conferences. Stable IDs support recovery
but do not prove globally exactly-once provider behavior or invitation delivery.

## 27. Known limitations and pending approvals

Real OAuth/provider behavior remains unverified; default execution uses intercepted
synthetic transport. Provider simulations are bounded per-runtime memory and lose
external fixture state across processes/restart; durable jobs persist and unknown
outcomes remain unknown. Background processing requires an operator-scheduled bounded
CLI invocation; no production scheduler is installed. All operations remain owner-only,
private, approval-gated and non-production. Three total attempts can leave exhausted
uncertain outcomes requiring separate manual inspection; cancellation cannot undo
accepted effects. Intentional follow-up actions require a new reviewed proposal.

Existing connector source eligibility excludes transcript-provenance knowledge;
transcript-derived actions remain blocked rather than bypassing consent/publication
policy. Eligible non-transcript knowledge supports the implemented action flows.

Native screens, organization-shared connections, automatic public publication,
compensation/undo and production activation remain deferred. No real apps/accounts,
paid/provider calls, external issue/event/invitation, production/shared migration,
push, merge or deployment was performed or authorized.

## 28. Merge-readiness assessment

The authorized local implementation is ready for code review with the limitations
in sections 26–27. Full JavaScript gates/builds, worker regressions, restricted-role
SQL/task/privacy tests, migration replay/schema comparison, actual CLI startup and
the complete confidentiality gate passed. Real provider adapters are implemented
and exercised through controlled mocks; live registration/accounts/mutations and
production activation remain approval-dependent. No push, merge or deployment was
performed. Review should include the four forward migrations and operator rollout
configuration before any separate deployment authorization.

## VRT-140 acceptance checklist

- [x] Durable approval/enqueue transaction and authoritative snapshot-only dispatch.
- [x] Stable unique operation, concurrent claim fencing, duplicate delivery and rollback tests.
- [x] Bounded retry/deadline/session recovery, cancellation and unknown-outcome states.
- [x] Read-only reconciliation, stale completion protection and private status/results.
- [x] Source cleanup, encrypted credential boundary, metadata-only export and audit.
- [ ] Production activation and operational deployment (outside authorized scope).

## VRT-141 acceptance checklist

- [x] Existing task service, validation, enums, management/assignment and scope policy reused.
- [x] Exact approved title/description, explicit assignee/due/priority, no invented ownership.
- [x] Atomic task/receipt/audit; duplicate delivery creates one task; failures roll back.
- [x] Existing task event/board behavior retained and web approval/status controls present.

## VRT-142 acceptance checklist

- [x] Versioned GitHub App definition, PKCE, verified installation/user/repository intersection.
- [x] Protected app key, sealed narrowed installation/user credentials and refresh/revoke.
- [x] Bounded permitted repository/issue reads, isolation and untrusted private output.
- [x] Controlled-mock permission/failure/rate-limit/signing/refresh/live-refusal tests.
- [ ] Real app registration/accounts and live OAuth verification (requires approval).

## VRT-143 acceptance checklist

- [x] Exact repository/title/body/operation correlation in immutable human review.
- [x] Registered dispatcher only; verified provider URL/content/bot identity.
- [x] Ambiguous response and recovery never blindly issue another create.
- [x] Simulated status is explicit; no claim of external exactly-once execution.
- [ ] Real issue mutation verification (requires separate authorization).

## VRT-144 acceptance checklist

- [x] Separate Calendar OAuth/scopes, owned-calendar selection, sealed refresh/revoke.
- [x] Explicit schedule/zone/attendees/notification preview and validation; no guessed details.
- [x] Stable pre-approved ID, exact payload, verified insert/GET-only reconciliation.
- [x] DST, ownership, conflict/lost response and browser simulation coverage.
- [ ] Real event/invitation verification and Google consent approval (requires authorization).

READY FOR REVIEW WITH KNOWN LIMITATIONS
