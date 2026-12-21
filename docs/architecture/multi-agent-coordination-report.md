# VRT-127–131 implementation and review report

## 1. Executive summary

Implemented meeting-scoped logical AI identities and web roster, an authoritative
shared public speaking floor, explicit read-only delegation, recipient-private
whispers and durable versioned recovery checkpoints. Existing API authorization,
PostgreSQL/RLS, Python registry/orchestrator, provider adapters, public media and
private conversation streams remain authoritative. No new infrastructure or
package dependency was added. Processing stays synthetic/local and default off.

Public structured agents use the existing single canonical voice publisher,
explicitly disclosed in the UI. They are not separate simultaneous LiveKit bots.
Private audio, unattended representative attendance, autonomous actions and real
providers remain disabled. This report does not advertise those as operational.
No push, merge, production migration, deployment, paid call or real-data test ran.

## 2. Repository discovery

The initial worktree was clean. Inspected root/web AGENTS, monorepo ownership,
root/API/web/worker/collaboration/contracts READMEs, ADRs 0001–0008, PRD/MVP scope,
architecture index, authorization/RLS, trust boundaries, database and contracts,
service authentication, foundational agents, interactive assistant, proactive
facilitation, retention/cost policies and CI. Actual code included schema/migrations,
meeting/participant lifecycle, LiveKit identities/tokens, SDK publication controls,
turns/barge-in/consent/attribution, Python registry/orchestrator/adapters, specialized
execution receipts, private history/SSE/evidence, web participant state and fixtures.
The installed Next.js client guide was read. Existing code exceeds some stale
foundation descriptions in root README. Roadmap queue/orchestration frameworks
were not treated as installed infrastructure. ADR-0003 changes only package
ownership; native development remains deferred under ADR-0001.

Baseline validation executed 146 API, 64 web and 17 contract tests plus 248 Python
tests. An automatic permission-review timeout on the first baseline command was
resolved with the permitted retry; it was not treated as successful execution.

## 3. Independent issue status

| Issue | Implemented and validated scope | Boundary |
| --- | --- | --- |
| VRT-127 | Server-issued stable scoped identities, pinned definitions, visibility, revision control, public roster and private/background isolation | Public rule agents share existing media; no extra human records/connections |
| VRT-128 | Existing transactional queue plus logical generation/lease, current voice control/publication fences, expiry/quarantine, explicit priority and bounded FIFO | Local mock/SDK acceptance; independent multi-publisher SFU deployment not introduced |
| VRT-129 | Owner-created, scoped, pinned, expiring and revocable read-only grants; current-authority intersection, audit and cancellation | No unattended attendance, public impersonation, approval/vote/commitment/mutation |
| VRT-130 | Explicit private whisper destination using existing conversation messages, execution, evidence, SSE and UI | Self-recipient text only; private audio disabled; no public fallback |
| VRT-131 | Versioned stage checkpoints in existing receipts, ownership generations, signed binding, original-budget safe reconstruction | Public speech is cancelled rather than replayed; inference is at least once |

The separate plans and sequence/architecture diagram are in the
[operating contract](./multi-agent-coordination.md).

## 4. Architecture and design decisions

API/Prisma remain in `apps/api`; web presentation in `apps/web`; Python inference
and media in `services/ai-worker`; contracts only in `packages/contracts`.
Hocuspocus ownership and behavior are unchanged. No parallel orchestrator, consent
engine, private chat service, speaking queue, storage service or mutation workflow
was created. Public deterministic rule identities adapt the existing facilitator
path. Private definitions reuse the existing Python versioned registry/manifest.
The existing single publisher relays authorized structured logical turns, avoiding
new media identities/infrastructure and preserving its least-privilege permissions.

## 5. Changed files by responsibility

- Identity/delegation/API: `meeting-agents.service.ts`, `meeting-agents.routes.ts`,
  app mounting, environment validation/examples and protected-role checks.
- Coordination/media: additive floor SQL functions plus existing
  `assistant.service.ts`, `assistant.routes.ts`, `assistant-voice.ts` fences.
- Private routing/recovery: existing private service/routes, agent context,
  execution service, signed worker transport and Python `routes/agents.py`.
- Persistence: Prisma schema and eight forward migration directories dated
  `20270212`–`20270219` (scope/identity, floor, activity, publication binding,
  legacy projection, lock order, deletion and stale voice-control fences).
- Contracts: `meeting-agents.js/.d.ts`, private message optional fields, business
  OpenAPI, exported worker OpenAPI, generated TypeScript and package export.
- Web: `meeting-agent-roster.tsx`, `agent-delegation-controls.tsx`, existing
  participant panel/private assistant; roster browser fixture and enhanced whisper
  browser coverage.
- Tests/docs: API unit and three new DB fixtures, Python recovery binding fixture,
  architecture index, API/worker README, operating contract and this report.

## 6. Agent identity and roster

Logical identity, definition/version, execution, delegation and runtime participant
are distinct. Server UUIDs and scope/definition/visibility/owner identity keys
prevent concurrent duplicate registration and cross-meeting reuse. Public roles
are Agenda facilitator and Decision facilitator, pinned 1.0.0 structured rules.
Private specialists/summary remain existing definitions. Unknown identifiers,
prototype names, unsupported versions and mismatched visibility fail closed.

The public roster exposes only curated public names, AI labels, definition/version,
status/revision and shared transport. Private identity, conversation, delegation,
checkpoint, source and token data never enter it. Host/co-host controls public
registration and stop/re-enable; private owners control their own identities.
Human attendance/roster counts are unchanged. Re-enabling preserves the logical ID
but does not revive cancelled/deleted executions. Full snapshot validation,
five-second reconciliation, focus/offline invalidation and cleanup prevent duplicate
entries or old scope state. Chromium covers host controls and access loss at 390px
with Axe. No claim of multiple independent SFU participants is made.

## 7. Speaking-floor coordination

PostgreSQL media-session row locks and the existing single active interaction
remain the distributed coordinator. Logical speech additionally binds request,
instance, monotonically increasing floor generation and short lease to the existing
publisher owner/dispatch/generation. SQL gates are consulted by the real API voice
permission path, not merely recorded as metadata. The floor view also represents
legacy explicit Ask reservations. No second queue/state machine competes with
existing turn ownership.

Explicit Ask/keyword requests retain priority over queued proactive work. Host
structured reminders remain the proactive class; FIFO applies within it. Existing
four-request queue and 90-second original deadline, per-instance 60-second
suppression and source-event idempotency prevent unbounded waiting or agent loops.
Consent, source relevance, current meeting and complete fresh authorized human-turn
proof are independent of floor ownership and rechecked. Private text never takes
this floor.

Expired ownership cancels old work and clears partial output. A one-second drain
interval exceeds existing half-second publication permits/short SDK control calls
before reassignment. Old logical cleanup cannot alter replacement publisher
permissions. Human activity, revoke, stop, termination, disconnected owner and
runtime disable fence further output. Current chunk permits and local deadlines
remain necessary. These tests establish the shared-publisher mechanism, not a
new exactly-once or independently qualified production media guarantee.

## 8. Delegation permission model

Explicit owner grants bind one private pinned instance, exact workspace/meeting/
occurrence, private audience and one definition-approved read-only capability.
Current owner permissions, definition capability, grant, source ACL, purpose,
audience and separate action approval must all permit execution. Limits are ten
active grants, maximum one-hour validity; UI explicitly requests 15 minutes.
Creation serializes the count/idempotency check. Expiry bounds execution deadline;
revocation is final and audited. Stop/revoke deletes dependent receipts and clears
saved derived output before best-effort signed cancellation. Failed cancellation
cannot bypass committed fences. Lock order matches execution completion/deletion.

The UI discloses “AI representative for you (read-only).” It does not represent a
human's presence or clone identity/voice. Voting, approval, contractual/financial
commitments, assignment, moderation, external communication, subdelegation and
unattended joining are rejected/unavailable. Grants cannot be reconstructed from
free-form model instructions or restored by checkpoints.

## 9. Private whisper delivery

`PRIVATE_WHISPER_TEXT` is a distinct destination on existing message/execution
records. The server derives the recipient from the authenticated conversation
owner; recipient injection and public/private destination substitution reject.
SQL binds destination, instance and grant to the execution. UUID retries preserve
one ordered private message. Context uses existing ACL-before-ranking retrieval,
evidence and output validation. Private inference retains its separate budget.

Existing owner-only lifecycle SSE handles completion, reconnection, cancellation,
permission checks and identity cleanup. Web adds a clear private whisper indicator
and optional read-only representative selection. No private payload reaches public
Ask, chat, captions, summaries, activity content, media or another owner's cache.
Failures stay private and visible; no public fallback exists. Private audio is
explicitly unavailable, so no new media infrastructure, TTS or capture is implied.

## 10. Checkpoint schema and persistence

Checkpoint JSON has exactly `schemaVersion: 1`, an allowed durable `stage`, and
`generation`. The existing execution row already holds scope, owner/session,
instance/grant, definition/version, source references/fingerprints, original
budget/deadline, lease and response identifiers. Duplicating these into JSON would
create conflicting authority. SQL/shared/worker schemas reject extra memory,
unsupported versions/stages/types and unbound generations. No Python object,
provider state, credential, source-body copy or prompt copy is checkpointed.

Boundaries: ACCEPTED → CONTEXT_READY → INVOKING → RESULT_VALIDATED → COMPLETED,
or TERMINAL. Stage updates require current lease token/generation/status and
original deadline. Claims atomically increment ownership generation and reserve
an attempt. Terminal metadata is normalized by SQL. Writes occur at stages, not
per token. Existing deletion/retention propagation removes checkpoint-bearing
receipts; terminal checkpoint JSON contains no sensitive references or memory.

## 11. Restart behavior

The existing restricted `agents:process` processor discovers eligible queued or
expired-lease work. It rechecks current identity, scope, source ACL/version/hash,
instance/grant, processing gates, destination, pinned version and original deadline.
At most two durable attempt reservations are available. Context is reconstructed
from current eligible sources; authority is never inherited from checkpoint JSON.
Signed dispatch binds checkpoint/generation/instance/private destination, and Python
validates it. Legacy callers remain accepted; legacy attempts may precede generation
tracking without receiving any additional budget.

Concurrent recovery has one successful claim/commit. Old providers cannot overwrite
new ownership. Public speech does not resume a stale floor or replay partial audio.
Deleted conversations, removed sources, stopped identities and revoked/expired grants
remain unavailable. Unsupported checkpoint metadata fails closed. Operational
recovery is restart the existing worker and run bounded existing processor batches;
never reset deadlines/attempts or manually replay public output.

## 12. Side effects and idempotency

Stable scope/instance/request/source identities suppress duplicate registration,
message and structured speech requests. One conditional completion transaction
persists the validated execution, saved private response and audit. A crash after
commit does not create a new artifact. Inference may repeat after uncertain failure
within the original two-attempt budget; no exactly-once provider guarantee is made.
Late chunks/cleanup/commits are fenced. There are no new autonomous application
mutations or external communications to replay; existing human approval and action
idempotency remain unchanged. Cancellation transport failure is metadata-only and
does not restore an execution.

## 13. APIs and events

Business routes under `/meetings/:meetingId/agents` cover roster/registration,
`/instances/:instanceId` state, instance `/speech` request, owner `/delegations`
list/create/revoke, and `/floor?sessionId=...` on-demand inspection. Existing private
message submission adds optional destination/grant; old requests remain supported.
Private snapshots add optional routing/disclosure fields. Shared validators reject
private roster expansion and malformed output. Optional signed worker recovery
fields are backward compatible with legacy callers. Auth, same-origin mutations,
no-store responses, bounded IDs/input and existing rate limits are reused.
No private content is broadcast and no separate event bus or floor polling loop
was added. OpenAPI and generated types are current.

## 14. Database and migrations

Two justified domain tables hold scoped instances and explicit grants. Existing
execution/message/interaction/session tables gain references and bounded checkpoint,
destination or floor metadata. Composite scope FKs, unique identity keys, indexes,
forced RLS, column grants, server guards and lifecycle triggers preserve isolation.
Runtime startup validates 69 protected tables. Instance deletion cancels public
work before detaching retained interaction references, avoiding a new account/tenant
deletion blocker. Source/conversation/session/account cleanup and historical
interaction retention keep their existing policy boundaries.

Eight migrations were validated on randomly created disposable local PostgreSQL
17/pgvector databases. Each subsequent review fix was forward-only after earlier
migrations had been tested. No applied migration was rewritten, no shared database
was reset, and no production schema changed. Fresh deployment/schema-drift checks
are part of the existing assistant fixture. Reviewed deployment must apply schema
and deploy the worker accepting optional fields before the API emits them.

## 15. Dependencies

No new runtime/development dependency or lockfile upgrade. Bun and uv remain the
package tools. No new database, broker, queue, microservice, model or provider.

## 16. Flags and operations

`MULTI_AGENT_ENABLED=false` is the new API default; exact boolean validation and
production rejection apply. Enabled local execution also requires
`ASSISTANT_PROVIDER=mock`. Existing AGENTS/FACILITATION/REMINDER/worker switches and
policy/host/participant gates remain independently required where applicable.
Private audio, unattended attendance and real providers remain off.

Existing `bun run --cwd apps/api agents:process --batch=10` is the bounded recovery
batch command with existing restricted maintenance and signed worker credentials.
See the operating contract for rollout order, recovery inspection and deletion
limits. New authorization expiry is not a guessed production retention schedule.

## 17. Security review

Reviewed impersonation, BOLA/tenant/occurrence scope, guest restrictions, capability
escalation, recipient injection, shared caches, delegated disclosure, floor/content
separation, stale release/lease/worker ownership, source and permission revocation,
prompt/evidence injection, checkpoint tampering, replay, duplicate effects and cost
bounds. RLS/guards supplement API authorization; neither a foreign key, display
name, grant nor floor grants independent source or audience rights. Sources/model
output remain untrusted and agents retain no mutation tools. Observability uses
existing audit/usage plus category/ID/reason counters only, never raw private
messages, microphone audio, source bodies, tokens or prompts.

Review fixes include strict prototype/visibility validation, grant-count locking,
expiry-bound deadlines, execution-before-message revocation order, destination
binding, retained public-reference deletion fencing, legacy floor projection,
legacy attempt compatibility and stale voice-control isolation. SDK permission tests
also verify runtime disable revokes publication rather than leaving it enabled.

## 18. Exact validation commands and results

Commands are from repository root except where noted. Database commands use the
explicit disposable local `TEST_DATABASE_URL`; fixture code requires loopback and
an `_test` database and creates/drops random databases and restricted roles.

| Command | Result |
| --- | --- |
| `bun run test --filter=@vaartiva/api --filter=@vaartiva/web --filter=@vaartiva/contracts` | Passed: 148 API, 65 web, 17 contract tests. Real Node/Chromium child assertions executed. |
| `bun test tests/meeting-agents-browser.test.mjs tests/private-assistant-browser.test.mjs` (web) | Both Chromium workflows pass after fixes, including mobile width/Axe, host controls, access cleanup, private whisper/evidence/cancel/delete/identity paths. |
| `bun run lint --filter=@vaartiva/api --filter=@vaartiva/web --filter=@vaartiva/contracts` | Passed; OpenAPI ambiguity warnings resolved through explicit instance paths. |
| `bun run typecheck --filter=@vaartiva/api --filter=@vaartiva/web --filter=@vaartiva/contracts` | Passed, all four graph targets including design tokens. |
| `bun run build --filter=@vaartiva/api --filter=@vaartiva/web` | Passed, both runtime builds executed. Final API build also verifies voice-permission review change. |
| `bun run --cwd packages/contracts generate:check` | Passed. |
| `bun run db:validate`; `bun run architecture:check`; `git diff --check` | Passed. |
| `bun run format:check` | Passed. |
| `node --test --test-concurrency=3 tests/database/{assistant,agent-floor,meeting-agents,meeting-agents-http,private-assistant,private-assistant-http,agents,assistant-context,assistant-voice,assistant-barge,assistant-turns,consent,attribution,transcription,facilitation-controls,facilitator,assistant-pipeline}.test.mjs` (API) | Passed: 44 tests, no skips/failures. Includes migration drift, RLS roles, signed API/Python mock, actual HTTP/SSE and concurrent ownership. |
| `node --test tests/database/agent-floor.test.mjs tests/database/assistant-voice.test.mjs` (API) | Passed: 2 tests, with actual SDK permission-call assertions. |
| `UV_CACHE_DIR=/tmp/vaartiva-uv-cache uv run --locked pytest -q` (worker) | 249 passed; one pre-existing Starlette cookie deprecation warning. |
| `uv run --locked ruff check .`; `uv run --locked ruff format --check .` (worker with temporary cache) | Passed. |
| `uv run --locked python scripts/export_openapi.py --check`; `uv run --locked python scripts/export_agents.py --check` (worker with temporary cache) | Passed. |

Failures corrected rather than hidden: local runner permission/cache restrictions,
new browser bundle escaping and heading fixture/hierarchy, React ref inference on
rendered mapped registration callbacks, ambiguous OpenAPI instance paths, test
attempt to remove a sole workspace owner, and legacy attempt/generation semantics.
A final SDK regression initially loaded old compiled output while an API build was still running; the rerun after build completion passed. No tests, lint/security checks or production gates were disabled.

## 19. Performance and concurrency evidence

The new DB fixture submits two independent logical-agent requests and concurrent
transactional claims; exactly one obtains ownership. Expiring that lease rejects
old publication, enforces the drain interval, advances generation on replacement
and prevents stale SDK release. Human activity removes eligibility. Recovery
simulates an interrupted provider, expires ownership, races two takeover callers,
then releases the old result; one new completion remains, with attempts/deadline
preserved and one visible private message. Revocation during inference prevents
late delivery. These are deterministic local transaction/SDK tests, not production
load or separate-SFU latency measurements.

Bounds remain 12 scoped logical identities (only two public definitions), ten
active grants, four queued public turns, original deadlines/two private attempts,
existing private request budgets and stage-only checkpoint writes. No floor
background polling or extra RTC connection was added. No production scalability,
acoustic accuracy or real-provider cost claim is made.

## 20. Known limitations and approvals

Public identities are logical and share the canonical publisher; this does not
implement independently connected general-purpose public model agents. Public
specialized output is restricted to structured rules. Private representation is
read-only for its owner, not unattended attendance or public human impersonation.
Private audio remains unavailable. Whisper streaming delivers validated lifecycle
snapshots, not raw model tokens. Existing short leases/poll windows bound new
publication/delivery; already received content cannot be recalled. Provider abort
is best effort; durable persistence/delivery fences remain authoritative.

The complete real-media SFU/provider loop and production capacity have not been
qualified for multiple agents. Deterministic SDK transports and mock Python
providers are the evidence here. Native development stays deferred. New retention
periods, providers/model/region changes, paid/real-data tests, private media,
unattended attendance, mutation privileges and production migration/deployment
require separate approval. No such approval was inferred or requested merely to
complete the local implementation.

## 21. Independent acceptance and review readiness

### VRT-127

- [x] Stable server-issued scoped identity, pinned definition and duplicate suppression.
- [x] Multiple public logical roles, private/background isolation and host control.
- [x] No human impersonation, fake attendance or broad media grants.
- [x] Actual RLS/HTTP and responsive accessible roster browser validation.
- [ ] Independent simultaneous LiveKit agent connections: not introduced; shared transport is disclosed.

### VRT-128

- [x] Database-authoritative single active public turn and logical floor generation/lease.
- [x] Existing priority, bounded FIFO/deadline, source/consent/human-turn gates.
- [x] Concurrent claims, expiry/takeover, quarantine, interruption and stale release tests.
- [x] Effective SDK voice-control/publication gate and feature-disable validation.
- [ ] Production multi-publisher/SFU qualification: outside this shared-publisher scope.

### VRT-129

- [x] Explicit owner/scope/version/capability/audience/expiry grants with audit.
- [x] Revoke/stop/current permission checks, bounded deadline and late-response fences.
- [x] Foreign scope/user and excessive approval/voting/external/subdelegation rejection.
- [x] Clearly disclosed private read-only representative behavior.
- [ ] Unattended attendance/autonomous commitments: prohibited without separate approval.

### VRT-130

- [x] Explicit self-recipient private destination and SQL execution/message binding.
- [x] Existing authorized SSE, stable message IDs, cancellation and private evidence.
- [x] Actual HTTP/DB negative subscription and no-public-fallback assertions.
- [x] Browser whisper label, identity/navigation cleanup and accessible mobile surface.
- [ ] Private audio: explicitly disabled; no new media infrastructure authorized.

### VRT-131

- [x] Minimal versioned schema, stage boundaries, durable lease/generation CAS.
- [x] Current eligibility/source/grant checks and original retry/deadline budget.
- [x] Concurrent takeover/late provider, revoke, deletion and signed worker metadata tests.
- [x] No public speech replay, duplicate private artifact or automatic action approval.
- [x] Legacy dispatch compatibility and documented restart/deletion procedure.
- [ ] Exactly-once provider calls or incremental live audio resume: deliberately not promised.

The authorized local implementation is suitable for review with these explicit
limits. This is not deployment authorization or evidence of production activation.
