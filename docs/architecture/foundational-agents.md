# Foundational specialized agents — VRT-117–121

## Executive summary and status

The existing API and Python worker now implement private knowledge, advisory
analysis and asynchronous meeting-summary drafts through one versioned execution
boundary. PostgreSQL provides durable execution receipts, bounded claims and
retry fencing; no queue service or agent framework was added. Local execution is
an explicitly identified simulation. Production and real-provider activation,
transcript processing for these purposes and public output remain prohibited.

| Issue   | Delivered                                                                                                                                                 |
| ------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| VRT-117 | Immutable versioned definitions, allowlisted capabilities, controlled registry, generated shared manifests/schemas and authenticated listing              |
| VRT-118 | Body-bound service dispatch, authoritative API context, bounded Python inference, cancellation propagation, strict validation and durable API lifecycle   |
| VRT-119 | Existing RLS-backed lexical retrieval and exact evidence resolution, active-version/clean-run verification and private requester-only disclosure          |
| VRT-120 | Strict advisory candidate schema, evidence validation in both runtimes, no decision register mutations or approval authority                              |
| VRT-121 | Explicit asynchronous requests, durable source-revision identity, exclusive leases, bounded restart/retry recovery and atomic private summary persistence |

Merge verdict: **READY FOR REVIEW WITH KNOWN LIMITATIONS** for the disabled-by-default
foundation. This is not approval or release evidence for real inference or public
meeting summaries. Source limitations below are part of the product contract.

## Repository discovery

The initial worktree was clean. Inspected root AGENTS/README, worker README and
pyproject, ADRs 0001–0008, architecture index, interactive-assistant, knowledge,
service-authentication, knowledge-and-AI-access and cost-budget guidance;
Prisma schema/migration conventions, API authorization contexts and RLS helpers,
assistant dispatcher/runtime/provider contracts, knowledge retrieval/evidence,
embedding and ingestion processors, decision service/routes, shared contracts,
CI and database fixtures. Later discovery included retention/deletion guards,
restricted database startup assertions and local integration infrastructure.

README foundation statements are stale: authenticated processing and fenced
LiveKit dispatch already exist. Redis/BullMQ and LangGraph remain planning entries,
not installed general-purpose infrastructure. The implementation follows actual
code and accepted ADRs. No ADRs were rewritten; ADR-0003 changes only ownership.
Web-first development and native recovery/deferral remain intact.

The reusable infrastructure is API session authorization, RLS, advisory locks,
knowledge search/evidence, access audit, maintenance identity, Ed25519 worker tokens,
LanguageModel/generate and the existing local/production provider gates. Missing
infrastructure was a versioned registry, bounded specialized dispatch and durable
private draft executions. Existing embedding/ingestion jobs cannot represent a
requester-bound summary lifecycle, so a small API-owned execution model was added.

## Architecture and dependency order

```mermaid
sequenceDiagram
  participant U as Registered requester
  participant A as Express API / existing retrieval
  participant D as PostgreSQL / RLS
  participant J as API batch processor
  participant P as Python orchestrator
  U->>A: Explicit pinned private draft request
  A->>D: Membership, meeting role and source authorization
  A->>D: Idempotent queued receipt and source fingerprints
  J->>D: Narrow maintenance identity discovers job identifiers
  J->>D: Requester's current authority claims fenced lease
  J->>A: Resolve exact current sources and verify fingerprints
  J->>P: Short-lived, body-bound signed dispatch
  P->>P: Registry, capability, schema and resource checks
  P->>P: Existing provider adapter; strict structured validation
  P-->>J: Bound output and unknown-or-measured usage
  J->>A: Revalidate current authorization and source eligibility
  J->>D: Atomic lease/status/deadline compare-and-set plus audit
  U->>A: Read result under current source and requester authority
```

Implemented in dependency order: registry/contracts and focused tests; execution
core; scoped knowledge; advisory schemas; durable jobs and API transport; source
invalidation/cancellation; generated contracts; database and runtime regressions.

## Definitions, capabilities and versioning

Python's code registry is authoritative. `scripts/export_agents.py` exports
`agents.definitions.json` and `agents.schema.json`; CI verifies both. Shared JS and
TypeScript expose these without introducing shared persistence. The authenticated
listing returns names, responsibilities, versions, prompt version, purpose,
capabilities, context scopes, lifecycle, provider requirement, execution mode,
input/output schemas, timeout and byte/call ceilings. Listing does not authorize
execution. Unknown identifiers, duplicate registrations, disabled definitions,
unknown versions and unsupported capabilities fail closed. No dynamic imports,
marketplace, agent delegation or user-controlled tools exist.

| Agent/version              | Purpose                       | Capabilities                             |
| -------------------------- | ----------------------------- | ---------------------------------------- |
| knowledge-specialist/1.0.0 | Evidence-backed answers       | knowledge_retrieval, evidence_resolution |
| decision-analyst/1.0.0     | Unconfirmed advisory analysis | evidence_resolution, structured_analysis |
| meeting-summary/1.0.0      | Private document-backed draft | evidence_resolution, draft_summary       |

Prompt revision 1, schemas and execution semantics are pinned to definition 1.0.0.
Semantic prompt/schema/limit changes require a new definition version. Purely
descriptive metadata changes may be compatible. Deprecated versions can resolve
pinned work but disappear from enabled listings; disabled versions reject pinned
work. Retries never resolve to latest. The API currently accepts only 1.0.0;
adding another version requires its explicit shared manifest and API acceptance.

## Execution lifecycle and limits

All requests become durable `QUEUED` rows. A processor claims `PROCESSING` using an
atomic conditional update and unique lease token, then commits one of `COMPLETED`,
`FAILED`, `CANCELLED` or `TIMED_OUT`. Completion is a compare-and-set against status,
lease token, lease expiry and original deadline. Late callbacks cannot overwrite
terminal results. Summary generation never runs in meeting termination/media paths.

Limits are four excerpts, 2,000 source characters each before serialized adapter
limits, 16 KB aggregate inference input, 16 KB validated output, one provider call
per attempt, two attempts per durable execution, 30-second inference,
35-second lease and 120-second original job deadline. Worker concurrency is two;
waiting for capacity consumes the original deadline. API requests use the existing
rate limiter at 20 requests per requester/workspace/day. Worker replay receipts
and cancellation tombstones are bounded to 128 entries and expire after 60 seconds.

Only normalized provider-unavailable failures retry, at most twice and only with
35 seconds left. Invalid output/input/evidence, unsupported versions, authorization,
processing-disabled and cancellation outcomes do not retry. Restart can reclaim
an expired lease; maintenance marks expired deadlines and exhausted leases terminal.
Attempt reservations persist before invocation, so a crash can consume a reserved
attempt without falsely reporting zero usage. Processing is at least once; provider
calls can repeat after uncertain failure, while the database stores one result.

Cancellation first commits the API fence, then sends a body-bound worker cancel.
The worker preserves cancellation arriving before dispatch and propagates it to
inference. If cancel delivery is unavailable, metadata-only telemetry records it;
the committed database fence still prevents persistence. In-flight provider abort
cannot be guaranteed for every adapter. Existing real-time LiveKit cancellation
and dispatch remain separate.

## Knowledge authorization, source eligibility and privacy

Only registered, verified users with active sessions and workspace membership may
request or read drafts. Meeting analysis additionally requires current durable
meeting access, validates workspace ownership and uses existing occurrence checks.
Guests cannot use these routes. The caller cannot supply roles, context excerpts,
capabilities, arbitrary scopes, source versions or approval claims.

Retrieval reuses `retrieveLexical`, `authorizedKnowledgeChunks`, `candidateEvidence`
and `resolveEvidence`; no worker database or parallel retrieval pipeline exists.
Each execution pins exact document/version/run coordinates and text fingerprints.
Current ACLs, active version, clean status, source text and non-transcript provenance
are checked before disclosure, after inference and on result reads. The database
stores evidence and text fingerprints, not excerpt bodies. No shared conversation
memory or cross-user context cache is introduced.

Only document excerpts are eligible. Transcript segments and public output fail
closed in both API and worker. Summary/analysis output does not establish live
attendance, consensus, commitments or occurrence-specific outcomes. Shared meeting
documents can span recurring occurrences; occurrence identity is propagated and
persisted, but those documents cannot prove events in a specific occurrence.
Source limitations are returned alongside every result. Missing eligible context
returns `INSUFFICIENT_CONTEXT` rather than fabricating a summary.

Document/version/scope/grant/membership/meeting changes conservatively invalidate
all execution receipts in the affected workspace. User lifecycle changes purge the
requester's receipts; session/workspace/meeting/occurrence foreign keys cascade
receipts when their owning resource is removed. This prevents a stale job from
recreating output. Invalidated work must be explicitly requested again. Broad
workspace invalidation is intentionally conservative and may cancel unrelated
work; workspace indexes support it. No age-based deletion or retention duration
was enabled, and existing source deletion/hold guards remain authoritative.

## Advisory decisions and summary persistence

Decision candidates distinguish topics, proposals, recommendations, disputed and
unresolved discussion. Evidence is mandatory. Approval is always `unconfirmed`;
owner is null and deadlines/extra fields are rejected. There is no decision-register
write path, task assignment, notification or autonomous mutation. Existing accepted
decisions remain under the existing human-controlled domain workflow.

Summary drafts contain a title, evidence-backed overview/discussion, proposed
decisions, suggested actions, unresolved questions and explicit source limitations.
Confirmed decisions and existing assignments remain empty because free-form
source text cannot establish domain approval. The API response adds meeting,
occurrence, pinned version, source references and generation timestamps.
Results are private execution artifacts, not automatically published knowledge.

Stable identity includes workspace, requester, meeting, occurrence, purpose,
audience, version, question and exact source revision/text snapshot. Concurrent
identical requests reuse one receipt. Output persistence and completion audit are
atomic in that receipt. A crash after commit but before acknowledgement cannot
create a second artifact. Repeated requests return the existing status/result;
source changes invalidate it. No exactly-once provider-call guarantee is claimed.

## Database, contracts and dependencies

Two additive migrations create `agent_executions`, foreign keys, bounds, RLS,
queue/ownership indexes, narrow metadata-only maintenance discovery and lifecycle
invalidation. No existing migration was rewritten after validation. Restricted
runtime checks now include the new protected table. All migrations were validated
on a new disposable PostgreSQL 17/pgvector container; no existing or production
schema was changed. A first attempt used the repository's default migration URL
and failed to connect before applying anything; subsequent commands used the
explicit `MIGRATION_DATABASE_URL` test override.

API and worker HTTP contracts and generated TypeScript were updated from their
sources. AJV moved from API development dependencies to runtime at its existing
locked version for strict cross-runtime output validation. No new dependency,
provider SDK, framework, database or queue service was added.

## API and local development

All business routes require existing verified session authentication; mutations
also require the existing same-origin/native-bearer policy and return no-store.

- `GET /workspaces/:workspaceId/agents`: definitions and truthful availability.
- `POST /workspaces/:workspaceId/agent-executions`: explicit request with agentId,
  version `1.0.0`, audience `private`, question and optional meetingId/occurrenceId.
  Meeting context is mandatory for analysis and summary.
- `GET /workspaces/:workspaceId/agent-executions/:executionId`: current-authority result.
- `POST /workspaces/:workspaceId/agent-executions/:executionId/cancel`: cancel active work.
- Worker `/internal/agents/execute` and `/internal/agents/cancel` require the new
  `agents:execute` allowlisted service capability and exact SHA-256 body binding.

`AGENTS_ENABLED=false` defaults in both `.env.example` files. For synthetic local
use only, opt into `AGENTS_ENABLED=true` and `ASSISTANT_PROVIDER=mock` in both
runtimes with existing internal URL, signing keys and restricted database settings.
Apply migrations to an isolated development database before exercising these paths.
Run `bun run --cwd apps/api agents:process --batch=10` through the existing bounded
batch-job operational model. The processor uses `PRIVACY_DATABASE_URL` only for
identifier discovery and the restricted `DATABASE_URL` for requester-scoped work.
It validates the maintenance identity and holds no Python business DB credential.
No scheduler or deployment was provisioned by this change.

Local simulations return `simulation: true` and explicit development limitations.
Knowledge simulation quotes an authorized excerpt; decision simulation produces no
candidates; summary simulation quotes context. None pretends to be model analysis.
Tests additionally inject deterministic structured providers for nonempty advisory
outputs. Configuring Google is not permission to execute these agents: real and
production activation is rejected. This preserves ADR-0008 and the original task's
approval requirements.

## Security review, observability and remaining risks

Reviewed tenant isolation, guest denial, confused-deputy risks, body tampering,
version pinning, fabricated references, output size/type/enum bounds, source deletion,
revocation, lease races, retries and cancellation. Metadata telemetry includes
execution/correlation IDs, agent/version, duration, provider call count, outcome
and validation failures; durable receipts retain attempts, context-assembly and
dispatch/total durations, retry count, invocation upper bounds and normalized token
usage. Unknown usage stays null. No raw prompts, source text, outputs or secrets
are logged. Cost is not claimed known; byte/call ceilings bound current simulations.
Real processing requires separately approved cost/pricing/reservation policy.

Evidence-subset checks do not prove semantic entailment. A legitimate reference
could still accompany an unsupported model claim; human review remains necessary.
Prompt instructions are defense in depth, not proof of injection resistance.
Provider input is untrusted data and agents have no tool or mutation surface.
The new foundation does not enable public summaries, transcript-derived content,
real-provider calls, official decision confirmation or automatic lifecycle triggers.
Those are explicit policy boundaries, not hidden synthetic production behavior.

No real provider or media smoke/load test was performed. Existing LiveKit transport
was not changed. Production capacity, real-provider token/cost reservations,
semantic quality and public audience publication require separate activation and
validation. Private document-only drafts are the implemented operating scope.

## Changed files by responsibility

- API: `agent-context.ts`, `agent-worker.ts`, `agent-execution.service.ts`,
  `agent-execution.routes.ts`, app registration and existing service-token signer.
- Persistence: Prisma schema, two additive migrations, restricted runtime assertions.
- Operations: `scripts/process-agents.ts`, API script entry and runtime AJV dependency.
- Worker: registry, contracts, orchestrator, structured local mock, authenticated routes,
  app state/lifecycle wiring, settings and service capability allowlist.
- Contracts: authored business OpenAPI, exported worker OpenAPI, generated HTTP types,
  exported agent manifests/schemas and JS/TypeScript entry point.
- Tests: Python core/dispatch/security tests, API schema tests, isolated database scenario
  and its synthetic Python transport; updated exact-route contract assertion.
- Documentation/configuration: architecture index/report, worker README, environment
  examples and CI contract-export verification. Bun lockfile reflects AJV promotion only.

## Acceptance checklists

### VRT-117

- [x] Three typed definitions with stable identifier/version and prompt/schema linkage.
- [x] Controlled registry, startup validation, duplicate/disabled/unknown version rejection.
- [x] Explicit allowlisted capabilities; registration grants no runtime permissions.
- [x] Generated shared schemas/manifests and authorized availability listing.
- [x] Registration, invalid definitions, pinning and capability rejection tests.

### VRT-118

- [x] Typed execution context and body-bound authenticated dispatch.
- [x] Durable lifecycle and terminal-state fencing in the API.
- [x] Bounded concurrency, deadlines, retries, input/output/call budgets and cancellation.
- [x] Existing provider interface reuse; no direct SDK coupling or production fallback.
- [x] Metadata telemetry, strict output validation and unknown usage preservation.
- [x] Timeout, cancellation, denial, malformed output and duplicate-dispatch tests.

### VRT-119

- [x] Existing authorized retrieval and exact evidence resolution.
- [x] Tenant/user/meeting boundaries, active-version and clean-source checks.
- [x] Private-only output and transcript rejection.
- [x] Missing context, fabricated references and post-inference revocation tests.
- [x] Revalidation on every read; source invalidation prevents stale persistence.

### VRT-120

- [x] Strict advisory candidate schema and evidence-subset checks in both runtimes.
- [x] Explicit disputed/unresolved/proposed semantics; no approval/owner invention.
- [x] No duplicate decision register or business-domain write surface.
- [x] Invalid enum, fabricated evidence, malformed/oversized output and approval tests.

### VRT-121

- [x] Asynchronous API-owned jobs, narrow identity and explicit requester initiation.
- [x] Private document-only source policy and explicit insufficient-context behavior.
- [x] Meeting/occurrence/version/source-snapshot identity and strict summary structure.
- [x] Durable leases, restart recovery, bounded attempts and atomic result receipt.
- [x] Duplicate/concurrent work, cancellation, provider failure and deletion tests.
- [x] Signed API-to-Python summary acceptance with deterministic simulation.
- [x] Source deletion/revocation invalidation and private read reauthorization.

## Validation evidence

The default sandbox blocked FastAPI/Supertest socket operations and uv's default
cache. Tests were rerun with an explicit temporary uv cache and reviewed local
execution permissions. The full suites then ran normally; these were not accepted
as unexplained pre-existing test failures. An exact-route OpenAPI assertion was
updated for the two new routes, and generated contracts were refreshed from source.

Commands run from repository root unless a working directory is stated:

| Command                                                                                                                                                                                                  | Final result                                                                         |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| `UV_CACHE_DIR=/tmp/vaartiva-uv-cache uv run --locked pytest -q` (worker)                                                                                                                                 | 244 passed; one existing Starlette per-request-cookie deprecation warning            |
| `UV_CACHE_DIR=/tmp/vaartiva-uv-cache uv run --locked pytest tests/test_agents.py -q` (worker)                                                                                                            | 23 passed                                                                            |
| `UV_CACHE_DIR=/tmp/vaartiva-uv-cache uv run --locked ruff check .` (worker)                                                                                                                              | Passed                                                                               |
| `UV_CACHE_DIR=/tmp/vaartiva-uv-cache uv run --locked ruff format --check .` (worker)                                                                                                                     | 66 files formatted; passed                                                           |
| `UV_CACHE_DIR=/tmp/vaartiva-uv-cache uv run --locked python scripts/export_agents.py --check` (worker)                                                                                                   | Current                                                                              |
| `UV_CACHE_DIR=/tmp/vaartiva-uv-cache uv run --locked python scripts/export_openapi.py --check` (worker)                                                                                                  | Current                                                                              |
| `bun run --cwd apps/api test`                                                                                                                                                                            | 136 passed                                                                           |
| `bun run --cwd apps/api lint`                                                                                                                                                                            | Passed                                                                               |
| `bun run --cwd apps/api typecheck`                                                                                                                                                                       | Passed; Prisma generation executed                                                   |
| `bun run --cwd apps/api build`                                                                                                                                                                           | Passed; Prisma generation and TypeScript build executed                              |
| `bun run --cwd packages/contracts test`                                                                                                                                                                  | 2 test files passed                                                                  |
| `bun run --cwd packages/contracts lint`                                                                                                                                                                  | Both OpenAPI documents valid                                                         |
| `bun run --cwd packages/contracts typecheck`                                                                                                                                                             | Passed                                                                               |
| `bun run --cwd packages/contracts generate:check`                                                                                                                                                        | Generated TypeScript current                                                         |
| `bun run architecture:check`                                                                                                                                                                             | Passed                                                                               |
| `git diff --check`                                                                                                                                                                                       | Passed                                                                               |
| `bunx prettier --check apps/api/src/modules/meeting/agent-*.ts apps/api/scripts/process-agents.ts apps/api/tests/agents.test.ts apps/api/tests/database/agents.test.mjs packages/contracts/src/agents.*` | Passed                                                                               |
| `MIGRATION_DATABASE_URL=postgresql://vaartiva_test:agents-test-only@127.0.0.1:56432/vaartiva_test bun run db:migrate:deploy`                                                                             | 65 migrations applied to disposable database; repeated run had no pending migrations |
| `MIGRATION_DATABASE_URL=postgresql://vaartiva_test:agents-test-only@127.0.0.1:56432/vaartiva_test bun run db:diff:check`                                                                                 | No difference detected                                                               |
| `bun run db:validate`                                                                                                                                                                                    | Prisma schema valid                                                                  |

Database commands below ran from `apps/api` with
`TEST_DATABASE_URL=postgresql://vaartiva_test:agents-test-only@127.0.0.1:56432/vaartiva_test`.
These are disposable test-only credentials. Storage-dependent tests additionally
used `OBJECT_STORAGE_PROVIDER=moto`, `OBJECT_STORAGE_ENDPOINT=http://127.0.0.1:56433`,
`OBJECT_STORAGE_REGION=us-east-1`, `OBJECT_STORAGE_BUCKET=vaartiva-ci`,
`OBJECT_STORAGE_ACCESS_KEY_ID=test`, `OBJECT_STORAGE_SECRET_ACCESS_KEY=test` and
`OBJECT_STORAGE_FORCE_PATH_STYLE=true`. The dedicated bucket was created using
`bun run storage:bootstrap` with those same fixture variables.

| Exact database test command                                                                                                                                                                                | Result                                                                                                                                                                                                                                                   |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `node --test tests/database/agents.test.mjs`                                                                                                                                                               | Passed, including signed API/Python summary dispatch, duplicate/concurrent processing, restart, permanent invalid-output failure, timeout state, bounded retries, cancellation, deletion, private isolation, advisory no-write and revocation assertions |
| `node --test tests/database/assistant-context.test.mjs tests/database/assistant.test.mjs tests/database/consent.test.mjs tests/database/governed-knowledge.test.mjs tests/database/transcription.test.mjs` | 31 passed initially; one storage-dependent case failed because the fixture was unconfigured                                                                                                                                                              |
| `node --test tests/database/governed-knowledge.test.mjs` (storage fixture configured)                                                                                                                      | All 10 passed, resolving that failure                                                                                                                                                                                                                    |
| `node --test tests/database/agents.test.mjs tests/database/rls.test.mjs tests/database/database.test.mjs tests/database/auth.test.mjs tests/database/guest.test.mjs tests/database/rate-limit.test.mjs`    | 8 passed initially; RLS case required the storage fixture                                                                                                                                                                                                |
| `node --test tests/database/rls.test.mjs` (storage fixture configured)                                                                                                                                     | Passed, including restricted runtime assertions, guest/tenant boundaries and real browser decision/notes recovery checks                                                                                                                                 |

Earlier test-fixture failures attempted to restore a deleted source and remove the
last active workspace owner. Fixtures were corrected to use the existing authorized
deletion flow, create a new source and preserve another owner; existing guards were
not weakened. The final agent scenario passed after these corrections. A generated
OpenAPI mismatch and nested schema-reference issue were also corrected at source.
An E501 lint error introduced during final prompt review was corrected and lint rerun.

The complete root `bun run check`, every database scenario, official LiveKit SFU
acceptance and deployment/load/provider tests were not run. Affected runtime checks,
contract checks, database constraints/security scenarios and the RLS browser
regression did execute. No migrations, tests or resets targeted existing user data.
The dedicated PostgreSQL and Moto containers were removed after validation.

## Future extension and activation decisions

Add a strict schema and immutable definition in Python, export/check the shared
artifacts, register its API purpose/version explicitly, add authorization/source
policy and deterministic security/concurrency tests, then expose it through the
existing execution boundary. Do not add arbitrary tool dispatch or code loading.
New provider execution must first satisfy approved activation, region, model,
cost reservation, notice and retention requirements. Public output needs an
independently verified publication policy. New transcript purposes require explicit
consent/owner approval; document-only context cannot be used to bypass that gate.
No manual user action is required to finish this implementation. Deployment,
production migrations and scheduling were deliberately not performed.

**READY FOR REVIEW WITH KNOWN LIMITATIONS**
