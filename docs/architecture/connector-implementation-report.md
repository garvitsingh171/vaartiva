# VRT-135–139 implementation and validation report

## 1. Executive summary

Implemented the authorized connector and universal approval framework across the
existing API, contracts and web runtimes. A clearly labelled synthetic provider
exercises authorization-code/PKCE exchange, encrypted credential management,
refresh/revocation, agent-derived immutable actions and owner review. It is disabled
by default and refuses production activation. No real provider account was connected,
no external action executed, and no production/shared migration or deployment ran.

## 2. Repository discovery

Initial worktree was clean. Inspected root/web AGENTS; root/API/worker READMEs and
runtime manifests; architecture index, ADR-0003 and proposed ADR-0005;
foundational agents, coordination report, authorization/RLS, service authentication,
dependency rules, product scope, retention/deletion and web-first guidance. Actual
Better Auth/Google sign-in, policy/context/audit, agent definitions/orchestrator/
execution, private assistant, schema/migrations, export processing, workspace
settings and DB/browser fixtures were read. Installed Next.js client-boundary
guidance was used. README/worker README contain older foundation statements;
existing fenced processing was reused. No ADR was rewritten.

## 3. Independent issue status

| Issue | Authorized implementation |
| --- | --- |
| VRT-135 | Typed versioned SDK, controlled schema registry, existing agent intersection, supported lifecycle interface and synthetic read/proposal connector |
| VRT-136 | Scoped connections, authenticated encryption, key ring/rotation, persisted refresh leases, stale-result fencing, local/provider revocation and privacy cleanup/export |
| VRT-137 | Synthetic code/PKCE authorization lifecycle, session/state/provider/redirect binding, safe management APIs and accessible responsive web connect/revoke/refresh UX |
| VRT-138 | Exact versioned envelopes, canonical digest, immutable persistence, scope/provenance FKs, idempotency and guarded proposal lifecycle |
| VRT-139 | Owner-only exact-digest decisions, universal review card, private-assistant candidate entry point, authoritative polling and future readiness validation |

Native UI remains deferred by accepted policy. Real providers, production key
infrastructure and external execution remain explicit approval/future-issue
boundaries; they are not represented as operational features.

## 4. Architecture decisions

The API owns durable state and authorization. Reuse Better Auth, policy evaluation,
transaction-scoped RLS, existing workspace locks, source/meeting/keyword authority,
agent definitions and append-only audit. Preserve worker/private/public boundaries.
Use existing Ajv and Node crypto; no orchestrator, queue, service or shared persistence
package was added. Separate registry/reference, crypto, transaction context,
connection lifecycle, credential lifecycle, canonical integrity, proposal service
and HTTP routing. See [the operating architecture](connectors-and-approvals.md).

## 5. Changed files by responsibility

| Responsibility | Files |
| --- | --- |
| SDK and synthetic adapter | `apps/api/src/modules/integration/registry.ts`, `reference.ts` |
| Credential protection and lifecycle | `credentials.ts`, `credential-lifecycle.ts` in that module |
| Context, connections and HTTP | `integration-context.ts`, `integration.service.ts`, `integration.routes.ts`; API `src/app.ts` |
| Action integrity/review | `integrity.ts`, `proposal.service.ts` |
| Existing authorization/audit/startup | API `authorization/policy.ts`, `modules/access/security-event.ts`, `database/client.ts` |
| Persistence | API Prisma schema and four new forward migration directories dated 20270220–20270223 |
| Private agent entry point | API `modules/meeting/private-assistant.service.ts`; web `private-assistant.tsx`, new `agent-action-proposal.tsx` |
| Web management/review | New `integration-management.tsx`; workspace settings page |
| Shared contracts | Contracts manifest, new `src/connectors.d.ts`, private-assistant JS/declarations, authored OpenAPI and generated HTTP types |
| Privacy/operations | API export processor/archive, cleanup script, package script and env example |
| Tests | New API unit/HTTP and DB connector tests; export archive test; new web browser/axe test and wrapper |
| Confidentiality gate | API evaluation runner; worker evaluation target type and synthetic dataset |
| Documentation | API/architecture READMEs, operating architecture and this report |

## 6. Connector and capability contracts

Pinned definition/capability versions, supported ownership/authentication,
availability, input/output schemas, scopes, agent capability/purpose, effect,
owner approval, execution mode and risk are explicit. Browser-safe connection
views include only account metadata, status, scopes, available capabilities and
expiry. Credentials are absent from SDK definitions and public views.

## 7. Registry behavior

Code registration only; no dynamic import, arbitrary URL, plugin installation or
runtime tool discovery. Duplicate IDs, unsupported versions, unknown/disabled
capabilities and invalid schemas fail closed. Ajv uses closed objects without
coercion. Non-read operations are owner-approved/proposal-only. Definitions are
copied on registration and retrieval. No connector is authorized merely by being
registered. Future MCP adapters must use the same controls.

## 8. Agent integration

The existing advisory agent produces validated decision candidates. An explicit
human selection supplies an owned connection, execution ID, candidate index and
idempotency UUID. The API derives exact note parameters from stored output and
rechecks current execution/source/meeting/consent authority. Agent identity,
version, purpose, payload and approval policy are never trusted browser claims.
Delegated representatives cannot create connector proposals. The private-assistant
snapshot exposes an optional validated execution reference; its UI shares the
universal approval card. No credential or code is passed to Python/model context.

## 9. Connection model

User-owned, workspace-scoped connections hold pinned connector version, provider
account metadata, scopes, state, authorization revision, credential version,
expiry, refresh lease/deadline, separate provider-revocation outcome and sealed
credential JSON. Organization membership does not authorize organization sharing.
Connected → reauthorization required/revoked; reauthorization required → revoked.
Reconnect creates a new connection, never revives revoked data. Token expiry is
independent of local revocation.

## 10. Encryption strategy

Node AES-256-GCM, 32-byte keys, random 12-byte nonces, 16-byte tags, format/key IDs
and AAD binding workspace, owner, connection, connector, credential version and
purpose. Only trusted API lifecycle/read code decrypts. No plaintext persistence,
frontend token response, model credential, secret cache or ordinary secret logging.
Decryption failure is sanitized and does not silently discard ciphertext.

## 11. Key management and rotation

Local configuration supports a single separate hex key or an active key ID plus
bounded key-ring JSON. Missing/invalid configuration fails closed. Owner-authorized
rotation opens recorded old-key material and reseals with the active key and a new
credential version; refresh leases and audit protect the operation. Tests exercise
rotation, retained old keys, wrong context/tampering and unavailable keys. Production
key sourcing/KMS, real rotation and provider activation were not introduced or run.
Old keys must remain until active records and backup recovery no longer need them.

## 12. Authorization initiation and callback

Random state/code hashes, requesting session/user/workspace, connector/version,
exact synthetic redirect, five-minute expiry and encrypted S256 verifier bind the
attempt. Synthetic grant issues one code. Callback consumes state once, erases its
secrets and exchanges code/verifier entirely on the server under a bounded provider
deadline. Denial/failure cannot replay. Actual granted scopes and credential shape
are validated before atomic connection/audit persistence. Google sign-in is separate
and unchanged. No external OAuth application or real endpoint was configured.
The design references RFC 7636 and RFC 9700, linked in the operating architecture.

## 13. Management APIs

Authenticated workspace routes list definitions/connections, initiate, issue a
synthetic code, complete/deny, refresh and revoke. Proposal routes construct from a
candidate, list current private views and make exact-digest decisions. Existing
origin, no-store, error, request-validation and rate-limit infrastructure is reused.
No API accepts arbitrary endpoint/redirect, user-selected owner, policy override or
action payload override. The read capability is an internal authorized API function.

## 14. Web and native status

Workspace settings provides honest simulation labels, requested/granted permission
information, status/expiry, connect/cancel, refresh, revoke confirmation and loading/
empty/error states. Private-assistant candidate controls create exact proposals and
reuse the owner review card. Polling is private, current-authority checked and
server-authoritative; settings drops out-of-order responses and errors clear stale
private data. Browser tests cover workflow, responsive overflow and axe findings.
Native development and CI were not reactivated. Future clients must reuse trusted
server exchange and approved exact redirects/deep links.

## 15. Action proposal schema

Versioned immutable identity, workspace/requester, connection/provider account and
authorization revision, connector/capability/agent versions, source execution,
purpose, approval/effect/risk/scopes, private audience, exact payload, creation and
expiry. Scope-bound connection and execution foreign keys prevent cross-owner
substitution. Source execution deletion cascades derivative proposal content.

## 16. Canonicalization and digest

Supported JSON is plain objects sorted by UTF-16 keys, ordered arrays, well-formed
Unicode strings without normalization, booleans, null and finite safe integers.
Negative zero becomes zero. Undefined, sparse arrays, fractions, unsafe/non-finite
numbers, non-JSON objects and depth above 32 are rejected. Dates are explicit
server ISO UTC strings. Payload is bounded to 16,384 bytes; envelope to 20,000.
Digest is `sha256:v1:<hex>` over the domain `vaartiva.action-proposal.v1`, a zero
byte, then canonical UTF-8 JSON using Node SHA-256. The API is the sole verifier;
no separate Python canonicalizer is required. Hashing is not authorization.

## 17. Immutability

Runtime column grants and DB triggers protect snapshots and terminal decisions;
proposal inserts start pending. Envelope identity checks and scoped provenance
FKs bind stored context. Reusing an idempotency UUID with changed action contents
fails. Material changes create a distinct pending proposal/digest/approval. Owners
of the database retain normal administrative powers; no tamper-proof claim is made
against a privileged database administrator.

## 18. Universal approval lifecycle

Pending → approved, rejected, expired or invalidated. Decisions bind the exact
shown digest and current owner/session, agent/version/purpose, capability effect/
risk/scopes/approval, provider account/revision and source/consent/meeting authority.
The final conditional SQL mutation rechecks execution and connection eligibility.
Concurrent approval/rejection yields one decision; repeats conflict. Existing
append-only actor audits plus protected decision status/time and immutable digest
are the authoritative record. Expiry and revocation invalidation are audited.
Generic denial evidence discloses no inaccessible resource details.

## 19. Approval-to-execution boundary

All responses explicitly say `executed: false`. `validateApprovedProposal` requires
current source/connection/capability eligibility and actual approval audit evidence.
It is a fresh readiness check, never a reusable execution grant. No external
executor, automatic consequential action or public proposal publication exists.
A future executor requires its own fresh authorization, lease/idempotency and
outcome receipt. PostgreSQL statement-snapshot semantics remain explicit.

## 20. Shared API/event contracts

OpenAPI and generated HTTP types cover every new route. The types-only SDK export
contains definitions, safe connections and action envelopes. Private-assistant
contracts validate optional execution IDs and reject other unknown fields. No
public approval event is introduced; private polling avoids cross-recipient event
leakage. The VRT-134 dataset adds a real API/PostgreSQL connector boundary target.

## 21. Database changes and migrations

Four forward-only migrations establish three RLS tables, ownership/indexes,
protected snapshots/decisions, credential leases and secret erasure, narrow privacy
cleanup/export functions, scope-bound execution provenance and creation guards.
Existing migration history was unchanged. Runtime startup inventory now includes
all 72 protected tables. Migrations have run only inside random disposable test
databases. No reset or migration targeted existing shared/production data.

## 22. Dependencies

No repository dependency was added or upgraded. Existing Ajv, Node crypto, Prisma,
Express and React suffice. To unblock validation without Docker, installed the
repository's pinned Moto version into an isolated `/tmp` uv environment and
extracted pgvector into a relocatable temporary PostgreSQL runtime. These are local
test tools, not new application dependencies or production infrastructure.

## 23. Configuration and feature flags

`CONNECTORS_ENABLED=false` by default. Local credentials require
`CONNECTOR_CREDENTIAL_KEY`, or both `CONNECTOR_CREDENTIAL_ACTIVE_KEY_ID` and
`CONNECTOR_CREDENTIAL_KEYS`. Production connector activation refuses all flags.
`connectors:cleanup` uses existing `PRIVACY_DATABASE_URL`; it removes at most 1,000
consumed/expired attempts. No new client-visible secret or real provider setting.

## 24. Security review findings and fixes

Actual DB tests found a timezone bug: Prisma timestamp parameters inherited a
non-UTC DB session, making fresh proposals expired to SQL. Connector transactions
now pin UTC; this was exercised with the original non-UTC test server. Review also
fixed the startup RLS table inventory, private snapshot optional-field validation,
source/proposal cascade, stale private UI data, missing decision/expiry/denial
audits, heading hierarchy and render-time clock impurity. Provider calls moved
outside credential/read transaction locks, with final authorization before results
are returned. Refresh CAS prevents revocation resurrection. Creation guards reject
pre-approved inserts and invalid reconnect transitions. No real secrets or private
source text are placed in telemetry.

## 25. Validation evidence

See the exact command table below. The initial sandbox blocked loopback listeners;
HTTP/browser checks passed outside it. Docker was unavailable, so validation used
an owned `/tmp` PostgreSQL server on port 55439 and Moto on 55433. Migration and
restricted-role tests create/drop only random isolated databases. Earlier fixture
failures were corrected to respect current account-deletion/last-owner constraints;
no production policy or assertion was disabled to pass tests.

## 26. Known limitations

This is a synthetic reference implementation, not evidence for Gmail/GitHub/Slack/
Calendar or any other real integration. Real provider adapters/configuration and
production key infrastructure require separate approved work and interoperability
validation. Native integration UX remains deferred. Organization sharing and
unrestricted MCP execution are unsupported. Approval does not execute anything.
No production rollout, paid provider call or real credential rotation was tested.
Production content-retention durations remain governed by existing approval policy.

## 27. Operator setup

Review migrations before applying them to an intended development target. Use
restricted runtime identities; never migration-owner credentials for ordinary
traffic. Supply a separate generated local encryption key, enable the local fixture
explicitly and connect through workspace settings. Run DB tests against a guarded
loopback `_test` server with pgvector and Moto, then exercise the private-assistant
candidate/review flow. Retain old keys through approved recovery requirements.
Private-assistant processing also uses its existing local mock flags
(`AGENTS_ENABLED=true`, `ASSISTANT_PROVIDER=mock`, `FACILITATION_ENABLED=true`),
existing worker dispatch configuration and agent processor; see
[the foundational-agent operating guide](foundational-agents.md). This PR does not
activate production inference. Schedule the narrow attempt cleanup command with
the existing operator mechanism.
No real provider setup is required for tests or local synthetic operation.

## 28. Pending owner approvals

Real OAuth applications/accounts/broader scopes; production key infrastructure and
connector/provider activation; organization-wide integration sharing; native
expansion; arbitrary MCP servers; and automatic consequential external actions.
None was inferred from the issue descriptions. Existing production AI/provider,
retention, publication and mobile boundaries remain unchanged.

## 29. Merge-readiness assessment

The authorized synthetic implementation is complete, subject to the validation
results below and the explicit activation boundaries above. It is suitable for
review as a disabled-by-default foundation; it does not authorize production use.

## Exact validation commands and results

All JavaScript commands use Bun 1.3.14. HTTP/browser commands ran outside the
network sandbox so their loopback test listeners could bind. The root gate ran
formatting, source boundaries, lint, typechecks, tests and builds; its existing
mobile static checks ran without activating Android/iOS builds. A final API-only
gate ran sequentially after the last callback/schema hardening, avoiding concurrent
Prisma generation during tests.

| Command | Actual result |
| --- | --- |
| `git status --short` before implementation | Clean |
| `bun run check` | Passed all stages; tests include API 154, web 66, contracts 17, collaboration 8 and existing mobile static tests 6 |
| `bun run --cwd apps/api lint` | Passed |
| `bun run --cwd apps/api typecheck` | Passed |
| `bun run --cwd apps/api build` | Passed |
| `bun run --cwd apps/api test` | 154 passed; final sequential rerun recorded separately below |
| `bun run --cwd apps/api validate` | Prisma schema valid |
| `bun run --cwd apps/web lint` | Passed |
| `bun run --cwd apps/web typecheck` | Passed |
| `bun run --cwd apps/web build` | Passed |
| `bun run --cwd apps/web test` | 66 passed, including new responsive browser/axe workflow |
| `bun run --cwd packages/contracts generate` | Generated HTTP types updated |
| `bun run --cwd packages/contracts generate:check` | Current |
| `bun run --cwd packages/contracts lint` | Both OpenAPI descriptions valid, no warnings in final run |
| `bun run --cwd packages/contracts typecheck` | Passed |
| `bun run --cwd packages/contracts test` | Passed; unsandboxed root run reports 17 assertions/tests |
| `bun run architecture:check` | Source boundaries pass |
| `git diff --check` | Passed |
| In worker: `UV_CACHE_DIR=/tmp/vaartiva-uv-cache uv run --locked pytest` | 267 passed; one existing Starlette per-request-cookie deprecation warning |
| In worker: `UV_CACHE_DIR=/tmp/vaartiva-uv-cache uv run --locked ruff check .` | All checks passed |
| In worker: `UV_CACHE_DIR=/tmp/vaartiva-uv-cache uv run --locked ruff format --check .` | 84 files already formatted |
| In worker: `UV_CACHE_DIR=/tmp/vaartiva-uv-cache uv run --locked python scripts/export_openapi.py --check` | Current |

The exact affected database regression command was:

```bash
TEST_DATABASE_URL=postgresql://garvitsingh171@127.0.0.1:55439/vaartiva_connectors_test \
OBJECT_STORAGE_PROVIDER=moto \
OBJECT_STORAGE_ENDPOINT=http://127.0.0.1:55433 \
OBJECT_STORAGE_REGION=us-east-1 \
OBJECT_STORAGE_BUCKET=vaartiva-connectors-test \
OBJECT_STORAGE_ACCESS_KEY_ID=synthetic-test \
OBJECT_STORAGE_SECRET_ACCESS_KEY=synthetic-test \
OBJECT_STORAGE_FORCE_PATH_STYLE=true \
node --test --test-concurrency=2 \
  apps/api/tests/database/connectors.test.mjs \
  apps/api/tests/database/rls.test.mjs \
  apps/api/tests/database/discovery.test.mjs \
  apps/api/tests/database/meeting-agents.test.mjs \
  apps/api/tests/database/auth.test.mjs \
  apps/api/tests/database/workspace.test.mjs \
  apps/api/tests/database/private-assistant-http.test.mjs \
  apps/api/tests/database/agents.test.mjs \
  apps/api/tests/database/database.test.mjs
```

**Result: 20 passed, zero failures, zero skips.** This includes five connector
acceptance scenarios plus existing authentication, RLS/storage, workspace,
knowledge/notifications, agent/delegation/recovery, private HTTP and migration
regressions. The five connector scenarios were rerun against the final connector
builder/envelope: **5 passed, zero failures, zero skips**. They include complete
HTTP code exchange → validated agent candidate → immutable proposal → exact human
decision, private conversation integration, revocation, source cascade, key rotation,
refresh races, provider failures, expiry, audit and safe leased export.

The final focused command was:

```bash
TEST_DATABASE_URL=postgresql://garvitsingh171@127.0.0.1:55439/vaartiva_connectors_test \
node --test apps/api/tests/database/connectors.test.mjs
```

The full confidentiality evaluation command, run from `services/ai-worker`, was:

```bash
TEST_DATABASE_URL=postgresql://garvitsingh171@127.0.0.1:55439/vaartiva_connectors_test \
UV_CACHE_DIR=/tmp/vaartiva-uv-cache \
uv run --locked python -m app.evaluation.cli \
  --mode integration \
  --dataset evaluation/datasets/confidentiality.json \
  --require-security --require-complete \
  --output /tmp/vaartiva-final-confidentiality-report.json
```

**Result: 11 passed, zero failed/unavailable/skipped; security PASSED; coverage
PASSED.** The focused API command
`TEST_DATABASE_URL=postgresql://garvitsingh171@127.0.0.1:55439/vaartiva_connectors_test node apps/api/scripts/evaluate-confidentiality.mjs --targets connector-approval`
also passed with actual positive/negative boundary assertions, metadata-only logs
and zero reported confidentiality violations. All fixtures are synthetic.

Validation used PostgreSQL **16.16** with pgvector **1.0.0** from an isolated `/tmp`
runtime because Docker was unavailable. The repository's pinned Compose image is
PostgreSQL 17/pgvector 0.8.7; its CI environment should retain its own validation.
The temporary validation environment is not a replacement deployment topology.
The complete all-files DB suite was not claimed; the affected regression set above
is explicit. No real provider/device/production validation is claimed.

Initial failures and resolutions: sandbox loopback restrictions were resolved by
unsandboxed local tests; missing Docker by temporary local PostgreSQL/Moto; fixture
scope/ownership mistakes by valid fixtures; a timezone approval defect and startup
RLS inventory omission by code fixes; browser heading/formatting findings by fixes.
One follow-up API run had a file-level failure during concurrent Prisma generation;
the serialized final run passed. No test, RLS check, provider restriction or approved
policy was disabled as a runtime workaround.

The final API gate ran without overlapping generation:

```bash
bun run --cwd apps/api lint &&
bun run --cwd apps/api typecheck &&
bun run --cwd apps/api build &&
bun run --cwd apps/api test
```

All four commands passed; the last test run reports **154 passed, zero failures,
zero skips**. This includes the final callback-shape validation and synchronous-
schema enforcement. The preceding root gate passed all stages, and the affected
API gate was repeated after these final API-only changes.

## Separate acceptance checklists

These checklists cover the authorized synthetic foundation. Real external provider
activation, native implementation and automatic execution remain outside scope.

### VRT-135 — SDK and registry

- [x] Versioned protocol-independent definitions, explicit effects/risks/scopes and closed schemas.
- [x] Controlled registry rejects duplicates, unknown/unsupported/disabled capabilities and asynchronous schemas.
- [x] Existing agent capability/version/purpose intersects current owned connection and scopes.
- [x] Registered connector-owned action builder keeps the core agent orchestrator unchanged.
- [x] Authorized synthetic read and consequential proposal paths, with provider/schema failures and direct-invocation denial coverage.
- [x] No dynamic MCP/tool loading or mutation execution authority.

### VRT-136 — Connections and encrypted credentials

- [x] User/workspace ownership, current authorization, tenant isolation and safe metadata views.
- [x] Authenticated encryption, unique nonces, context/key versions, tamper/wrong-context/missing-key tests.
- [x] Key-ring reads and owner-authorized resealing/rotation with no plaintext files or logs.
- [x] Persisted refresh leases, token preservation/rotation, concurrent refresh rejection and stale-result/revocation fencing.
- [x] Transient/permanent failure handling and independent local/provider revocation outcome.
- [x] Account/membership secret destruction, execution/source cascade, attempt cleanup and leased metadata export.

### VRT-137 — Authorization and web management

- [x] Synthetic one-use authorization code, S256 PKCE and server-only exchange.
- [x] State/session/user/workspace/provider/redirect binding; expiration, replay, denial and wrong-session tests.
- [x] Actual granted-scope validation and failure/partial-persistence-safe connection publication.
- [x] Accessible responsive web allow/deny/connect/status/refresh/revoke workflow with safe state recovery.
- [x] Google sign-in remains separate; unsupported real integrations have no functional-looking controls.
- [x] Shared contracts implemented; native development remains explicitly deferred.

### VRT-138 — Immutable actions and digest

- [x] Exact versioned envelope binds principal, tenant, account, agent/connector/capability, risk/effect/scopes, payload and expiry.
- [x] Bounded canonical JSON and domain-separated SHA-256 with deterministic unit checks.
- [x] Protected insert/snapshot/terminal-state semantics and scope-bound connection/execution provenance.
- [x] Idempotent duplicate creation; changed content requires a new pending proposal and digest.
- [x] Database immutability, concurrent decisions, expiry, revocation and source deletion exercised under restricted runtime roles.

### VRT-139 — Universal approval

- [x] Exact-digest owner-only decisions; unauthorized principals and policy/payload overrides fail closed.
- [x] Reusable full-detail review card in settings and private-assistant action selection.
- [x] Current source/consent/meeting/connection/capability rechecks and one authoritative terminal decision.
- [x] Private history and polling, inaccessible-detail removal, stale/error recovery and no public proposal event stream.
- [x] Attempts/decisions/mismatch/expiry/invalidation/denial audit evidence with no secret/payload logging.
- [x] Fresh approved-readiness boundary; every response remains `executed: false`.
- [x] Full confidentiality dataset and browser/axe flow pass with synthetic fixtures.

READY FOR REVIEW WITH KNOWN LIMITATIONS
