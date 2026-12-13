# Governed knowledge and memory: VRT-095–100

> Historical initial-stage report. Transcript limitations and acceptance statuses
> below describe the first implementation checkpoint. The user subsequently
> approved finalized transcript ingestion and kept native development deferred.
> [The completion report and manual runbook](./transcript-knowledge-completion.md)
> supersede those limitations, counts and current acceptance conclusions.

## Discovery before implementation

The checkout was clean on `main` at `2483a1c` (PR #80), equal to the locally
available `origin/main`. Inspected status, current/all branches, remotes, 30 commits,
tracked tree and merged PR history (#58–80). Fetch failed because `.git` is
read-only; `ls-remote` failed because GitHub DNS is unavailable. Remote freshness
is therefore unknown. No user changes were present. No commit, push or branch
mutation is authorized by this work.

1. **Owners:** Next.js/React in `apps/web`, Express business logic and Prisma in
   `apps/api`, Hocuspocus/Yjs in `services/collaboration`, bounded parsing/scanning
   and embedding HTTP processing in `services/ai-worker`. Shared packages contain
   contracts, tokens and TS presets. ADR-0003 supersedes only ADR-0002's location.
2. **Reusable modules:** `modules/knowledge/{knowledge.service,knowledge-processor,
   knowledge-validation,knowledge-retrieval,knowledge-search,knowledge-publication,
   publication-processor,embedding.service,embedding-processor}.ts`; authorization
   policy/context, workspace repositories, file storage, audits and privacy jobs.
3. **Knowledge foundations:** PRIVATE/ORGANIZATION/MEETING scopes, current-member
   grants, immutable uploads and historical versions, quarantine, actual scanner,
   deterministic Unicode chunks, exact citations, usage reservations, authorized
   pgvector/hybrid search and reviewed sanitized publication derivatives exist.
4. **Transcripts/consent:** no persisted transcript segments, ingestion events,
   speaker pipeline or meeting participant consent implementation exists. VRT-010
   defines versioned affirmative purposes and whole-room pause on uncertainty.
   Meeting embedding egress is currently deliberately blocked. Media attendance
   and recording/transcribing/indexing/memory are distinct permissions.
5. **Evidence:** existing `CitationReference` identifies version, ingestion run,
   block and half-open Unicode code-point range. Resolution reauthorizes current
   source access and permits exact eligible historical runs. Extend compatibly.
6. **Search/authorization:** typed deny-default policy and restricted app/auth/
   maintenance roles; RLS on 51 protected tables. All hybrid strategies share
   source predicates; exact/lexical/RRF ranking and bounded pages already exist.
7. **Memory:** no domain or agent execution infrastructure exists. Searchable
   documents, vectors and temporary context are not permanent agent memory.
8. **Deletion:** document tombstones synchronously cancel ingestion/remove chunks;
   embeddings cascade; publications withdraw; leased object cleanup retries.
   Holds, account closure, export and approved retention maintenance exist.
   Resource-level deletion receipts and memory dependencies are missing.
9. **Mobile:** ADR-0001 remains accepted; ADR-0005 is proposed and narrow. Existing
   native meeting source does not authorize new native library work. Preserve
   recovery docs and reusable HTTP contracts; VRT-095 native remains deferred.
10. **Missing prerequisites:** production STT/contributor attribution, approved
    indexing and memory retention/notice policies, live provider acceptance,
    representative performance evidence, automated backup deletion replay.
11. **Shared data design before migrations:** keep documents/versions/runs/chunks
    authoritative for source search. Transcript provenance must bind exact meeting
    occurrence/session, segment and immutable revision; consent generation fences
    must gate both consumption and publication. Memory must have immutable scope,
    explicit origin, policy revision, expiry and exact-source dependencies.
    Deletion uses existing tombstones/leases plus minimal status metadata, never
    a second object-store job system. Add only forward migrations with scoped
    relationships, constraints and restricted RLS/functions.
12. **API plan:** workspace library with server filtering/pagination/permissions;
    existing upload/details/sharing/publication; policy-controlled indexing status
    and decisions; typed evidence resolution; narrowing meeting search filters;
    explicit memory operations; authorized deletion receipts. Authenticated
    identity always comes from server sessions. No generic privileged agent API.
13. **Boundaries:** six sequential engineering stages, tests after each; reuse
    existing runtimes and jobs. No STT provider, full RAG, autonomous memory writer,
    personal-to-organization promotion, new queue, native scaffold or paid call.
14. **Risks:** stale consent/access, cross-tenant pointers, guest capture, historical
    evidence substitution, private source/meeting metadata in publications,
    memory scope promotion, source-dependent retention, stale worker resurrection,
    holds, duplicate cleanup, signed URL expiry and external/backup residuals.
15. **Validation:** targeted policy/contract tests each stage; real restricted-role
    DB fixtures and controlled concurrency, actual storage/scanner integration when
    available; browser workflows and accessibility; Bun runtime lint/typecheck/
    tests/build, contracts generation, schema/migration validation, uv Python
    regression. Report execution, failures and infrastructure blocks separately.

Inspected guidance: root and web AGENTS; root/runtime manifests and READMEs;
ADR-0001–0005; PRD, MVP scope and release gates; architecture knowledge and both
prior knowledge implementation reports, authorization/RLS, service authentication,
contracts/versioning; privacy AI consent, consent event contract, recording/
transcription, retention schedule and deletion requests; knowledge/AI and lifecycle
policies; security controls; cost budgets, release validation, mobile README and
recovery references; CI, Compose, Prisma schema/migrations, database fixtures,
knowledge routes/services/processors, policy, web workspace/discovery/API clients.
Read the installed Next.js `use client` guide before frontend edits. Earlier
overview docs contain historical descriptions; concrete merged code and accepted
ADRs govern current behavior.

## Implementation and verification record

The six stages were implemented in the existing API/web/contracts owners. Stage 1
was checked with unit/type/lint/build and a restricted-role library fixture before
adding governance. Evidence and meeting search were checked against current-access
fixtures; memory/deletion then added policy, source and concurrency fixtures.
Early checks exposed and corrected restricted-table reads in consent policy,
a PostgreSQL enum/text mismatch, Prisma adapter conflict normalization, a browser
global helper collision, a form label, and browser-test context setup. No security
assertion, lint rule or failing existing test was removed.

## A. Executive summary

Implemented an authorized web library, typed exact-source evidence, controlled
meeting search, explicit personal/organization memory and tracked deletion
propagation. Existing scanner, ingestion, embedding accounting, publication review,
RLS, audits and leases remain authoritative. This establishes useful governed
retrieval/memory boundaries for future agents without adding an agent framework.

The combined original acceptance scope is **partially complete**: there is no
production transcript producer, transcript segment/revision indexing or native
library. This is a reviewable implementation of the supported scopes, not a claim
that six launch-ready deliverables or the requested transcript E2E exist.

## B. Discovery and prerequisites

The numbered discovery above records architecture, inspected code/docs, Git and
missing prerequisites. Remote freshness could not be checked (read-only `.git`,
GitHub DNS unavailable). Local main was clean and equal to cached origin/main.
Approved retention schedules were missing. The user explicitly chose disabled
capabilities requiring operator-approved policy versions and explicit limits.
No approved policy, provider permission or retention duration was invented/seeded.

## C. Independent issue status and evidence

| Issue | Status against original request | Delivered | Remaining acceptance boundary |
| --- | --- | --- | --- |
| VRT-095 web | Complete for supported document/memory workflows | Unified library, server filters/pagination/capabilities, destinations, upload/progress/cancel/retry, details/history/preview/download, scope sharing, existing publication review, memory and deletion controls | No transcript-derived entries until a producer exists; manual assistive-technology/theme acceptance is not claimed |
| VRT-095 native | Partially complete (shared HTTP contracts only) | Compatible platform-neutral contracts preserved | Native screens, upload/lifecycle/device tests deferred under accepted ADR-0001 |
| VRT-096 | Partially complete | Versioned operator policy/limits, session intent/revision, own append-only separate-purpose consent, host restrictions, blocked status/UI | Real finalized transcript ingestion, attribution, participant-set consent enforcement, revisions/batching/retention and race A cannot be verified without a producer |
| VRT-097 | Partially complete against transcript-inclusive acceptance | Seven implemented source types, exact versions/revisions, bounded independent resolution, safe unavailable responses, viewer integration | Transcript-segment evidence and transcript-time navigation absent with the source domain |
| VRT-098 | Partially complete | Existing hybrid search reused; documents, meeting metadata, agendas, decisions, tasks and saved-note text; narrowing filters, metadata safety and evidence UI | No live transcripts; historical note snapshots without projections and unsaved notes are not keyword-searchable; representative scale/relevance acceptance remains |
| VRT-099 | Complete for explicit governed-memory foundations | Owner-only personal opt-in, manager-approved organization memory, categories/purposes, provenance, policy/expiry/revision rules, typed effective-user context and web management | No autonomous writer, semantic memory search, transcript-derived memory, promotion or provider processing is claimed |
| VRT-100 | Partially complete against transcript-inclusive acceptance | Document/memory immediate exclusion, dependency revocation, current-authorized receipts, verified cleanup/holds/retries/reconciliation, stale-worker fences and account integration | Transcript cleanup is absent because no transcript source exists; provider erasure/backup replay and large-graph production capacity are not verified |

Primary implementation files are the new API `knowledge-library.ts`,
`transcript-indexing.ts`, `evidence.ts`, `meeting-search.ts`, `agent-memory.ts` and
`knowledge-deletion.ts`; existing knowledge services/retrieval/processor command,
policy, startup catalog and notes checkpoint code are extended. The web uses
`knowledge-library.tsx`, `meeting-knowledge-search.tsx`, `agent-memory.tsx`,
`transcript-indexing.tsx`, `knowledge-deletion-status.tsx` and existing discovery.
Every issue's tests reside in focused units and `governed-knowledge.test.mjs`, with
a new actual Chromium component workflow and existing runtime regressions.

## D. Knowledge library

The existing `/workspaces/:workspaceId` experience contains all knowledge views;
there is no duplicate global dashboard. Categories derive from source authority:
owned-private, explicitly shared private, organization, meeting and published
copies. Memory is visibly separate from search indexes. Upload remains single-file
per existing contract, uses no storage credentials and distinguishes pending,
quarantined, available, failed and rejected server states. Destructive operations
require explicit confirmation. Details show immutable versions, extracted text,
current capabilities and authorized actions. Sharing explicitly warns that grants
cover every document in the destination. Native work was not undertaken.

## E. Transcript indexing

`KnowledgeGovernancePolicy`, `MeetingKnowledgeIndexing` and
`MeetingProcessingConsent` are API-owned. Policy restrictions precede meeting
intent; separate consent is subject/session/purpose/version bound. Host intent
never implies contributor consent, recording, external processing or memory.
No capture source is available, so requested indexing always stays BLOCKED.
Session termination rejects further mutations. Revision checks fence stale host
commands and consent requests are idempotent. No historical contribution receives
retrospective consent and no synthetic transcript enters production code.
Future contributor/revision/egress/cleanup obligations are documented in
[the operating contract](./knowledge.md#transcript-controls-and-prerequisite-boundary).

## F. Evidence

DOCUMENT_VERSION preserves the original CitationReference. KNOWLEDGE_CHUNK composes
its exact original span. NOTE_REVISION resolves immutable Yjs checkpoint text;
DECISION_REVISION, AGENDA_ITEM_REVISION, TASK_REVISION and MEETING_REVISION require
the requested current revision. Changed mutable artifacts become unavailable.
Coordinates are validated Unicode code points, not normalized/original offset
substitution. Resolution uses source-domain authorization and never traverses a
published derivative to its private original. Batch size is 1–10, response order
is stable, no cache exists, and inaccessible/missing resources expose no title,
excerpt or access internals. Statement-snapshot consistency is documented rather
than promising recall after response delivery.

## G. Cross-meeting search

Existing exact/lexical/cosine functions, approvals/budgets and RRF are reused.
Artifacts add authorized lexical representations; notes use real decoded snapshots.
All strategies narrow the current workspace/roster/source lifecycle before ranking.
Meeting IDs (up to ten), dates, type and scope never grant access. Query/limit/
offset bounds match existing search (512 chars/2,048 bytes, 20/page, offset ≤80,
100 ranked candidates). Dates refer to parent meeting timestamps, while exact
artifact evidence retains occurrence identity. RRF and deterministic type/UUID ties
deduplicate documents. Private original meeting metadata never appears through
organization publications. Missing semantic capability returns safe lexical
results. No LLM reranking, parallel vector store or new provider is introduced.

## H. Agent memory

Personal records require current owner identity, an owned PRIVATE scope, operator
policy and current explicit opt-in. Organization creation/update requires current
OWNER/ADMIN approval in an ORGANIZATION scope. Current authorized members may read
only organization-eligible records; private document delegates/admins do not gain
personal memory. Purpose/category/expiry are explicit, scope/ownership cannot be
promoted, and updates replace content under an expected revision without retaining
old sensitive bodies. User-supplied origin and up to ten exact same-scope document
citations provide provenance. Source changes/deletion revoke dependents.

A separately verified effective user session remains mandatory for internal agent
context retrieval. Agent ID, purpose and allowed scopes narrow to at most 20
currently eligible records. This returns untrusted data and no external-processing
capability. Policy/preference/source locks prevent stale finalization. Temporary
context never persists automatically. Current user approval is not represented
by an inferred fact, model instruction or generic service credential.

## I. Deletion propagation

Authoritative tombstones remove eligibility immediately; existing triggers clear
blocks/chunks/vectors and withdraw publications. New source dependencies revoke
copied memory. A minimal operation receipt is created in the same transaction,
including account-driven source closure. Memory deletion blocks reads even when a
hold retains bytes. Document holds retain the established refusal behavior.

Existing object leases verify DELETE through HEAD absence, respect outstanding
upload capability expiry/grace and stop after eight failed claims. Managers can
retry exhausted work; receipt status remains FAILED/held/pending until supported
cleanup is verified. Bounded SKIP LOCKED memory cleanup clears content/provenance;
reconciliation marks completion only after dependencies are cleaned. No shared
search/evidence/context caches are introduced. Identifier-only activity retains
current access checks and copies no new sensitive bodies. Own eligible personal
memory/consent receipts join privacy export; private memory holds join closure
gates. Organization memory remains independently owned after author departure.

No local cleanup can recall downloaded copies or already transmitted provider
input. Existing signed download TTLs remain. Production backup deletion replay
is an explicit unimplemented operator/release obligation. The dependency matrix,
retry procedure and online-completion meaning are in the operating contract.

```mermaid
flowchart LR
  U[Verified user] --> API[Express authorization and policy]
  API --> DB[(PostgreSQL RLS and exact sources)]
  DB --> R[Bounded search / evidence / explicit memory]
  U --> D[Confirmed deletion]
  D --> T[Transactional tombstone and operation]
  T --> X[New reads and stale finalizers denied]
  T --> J[Existing leased maintenance]
  J --> H{Hold or cleanup failure?}
  H -->|yes| P[Restricted / failed / retryable]
  H -->|no| V[Verify bytes and dependencies removed]
  V --> C[Online cleanup completed]
```

## J. Database changes

Four additive, forward-only migrations follow the existing 46:

| Migration | Models and constraints |
| --- | --- |
| `20270114000000_knowledge_governance` | Workspace policy approval/positive retention checks, material-version guard; exact-session indexing FK/revision; consent subject/session/purpose/request uniqueness, sequence index and restricted receipt helpers |
| `20270115000000_meeting_knowledge_search` | Nullable immutable `DocumentVersion.searchText` projection, bounded length and GIN index; no guessed historical decoding |
| `20270116000000_governed_agent_memory` | Preference, memory and exact source relationships; composite same-workspace/scope/member/version/run FKs, purpose/category/expiry bounds, listing/dependency indexes, RLS and fixed-purpose atomic save/preference functions |
| `20270117000000_knowledge_deletion_propagation` | Minimal unique per-document/memory operation, current-manager RLS, source dependency triggers, bounded cleanup/retry/reconciliation, account export/holds, safe derivative presentation |

Seven protected tables increase startup coverage from 51 to 58. Ordinary roles
receive scoped SELECT and reviewed fixed-purpose functions, not unrestricted
memory/consent/policy DML. Auth/maintenance cannot directly read business tables.
Prisma remains the sole migration authority; Python owns no business schema.
No existing migration, user database, volume or migration history was reset.
Only random disposable databases and an isolated test container received migrations.
The isolated test container's own disposable database also verified deploy twice,
status and represented-schema drift.

## K. API changes

All paths below are relative to `/workspaces/:workspaceId/knowledge`; registered
active verified sessions, current resource authorization, private/no-store
responses and same-origin mutation checks apply. Existing knowledge rate limits
also protect the new routes; meeting search shares the 30/minute search limit and
cleanup retry is 5/minute. Inaccessible sources are 404 except typed resolution's
uniform unavailable element; input errors 400, revision/policy conflicts 409,
accepted deletion 202, safe unexpected failures 500.

| Method | Path | Purpose / additional authority |
| --- | --- | --- |
| GET | `/library` | Current document listing; filters narrow server-side |
| GET, PUT | `/meetings/:meetingId/indexing` | Own authorized meeting status; host/co-host intent with session/revision |
| POST | `/meetings/:meetingId/consent` | Subject-only separate-purpose append, immutable request identity |
| POST | `/evidence/resolve` | 1–10 independently authorized exact source references |
| POST | `/meeting-search` | Bounded current-meeting search with narrowing filters |
| GET | `/memory-policy` | Approved notice/limits and own preference |
| PUT | `/memory-preference` | Own versioned explicit opt-in/withdrawal |
| GET, POST | `/scopes/:scopeId/memories` | Current eligible list; owner/manager explicit approval create |
| PATCH | `/scopes/:scopeId/memories/:memoryId` | Expected-revision replacement without ownership/scope changes |
| GET, DELETE | `/memories/:memoryId` | Current eligible read or authorized deletion request |
| GET | `/deletions` | Current manager-authorized receipt pages |
| GET | `/deletions/:operationId` | Safe online cleanup status |
| POST | `/deletions/:operationId/retry` | Authorized exhausted object cleanup retry |
| DELETE | `/documents/:documentId` | Existing operation now returns durable operation ID; repeated requests are idempotent |

Existing scopes/details add server capabilities; library adds safe published-copy
presentation. Authored OpenAPI and generated HTTP types are updated. No Python
HTTP, realtime event, public agent-context or transcript-ingestion endpoint was
invented. Original document citations remain compatible.

## L. Security review and threat model

| Threats from requested review | Controls and evidence | Residual boundary |
| --- | --- | --- |
| 1–3: unauthorized/cross-tenant/historical library reads | Existing policy/RLS, explicit workspace/source filters, exact version services; real-role library/evidence tests | Already delivered content cannot be recalled |
| 4–8: missing/retroactive/new-joiner/withdrawn/external transcript consent | Separate immutable own decisions, host revision checks, no producer or meeting egress; blocked-state tests | Capture/job/finalization contributor enforcement is unimplemented, so activation stays blocked |
| 9–10: speaker/revision corruption | No fabricated segments or timestamps; unsupported source type rejects | Exact attributed segment domain still required |
| 11–13: evidence enumeration/bypass/deleted content | Strict typed refs, 10 bound, independent current services, exact mismatch denial, no cache; mixed/revoked/deleted and race C tests | Documented READ COMMITTED snapshots |
| 14–16: meeting titles/candidates leaked | Current roster/RLS before exact/lexical/vector ranking, destination metadata only, filters narrow; search/private-publication regressions | Production corpus/relevance not measured |
| 17–18: personal/cross-tenant memory leak | Personal owner-only and org policy/RLS, no delegate/admin override; real-role and agent-context tests | Human content minimization is still required |
| 19–22: temporary context/promotion/service/model privilege | No automatic writer/promotion, separately verified effective principal, finite purpose/scopes; policy and forged-context tests | No autonomous agent is implemented |
| 23: unsupported/stale memory | Explicit origin/exact sources/current policy/expiry, revision conflicts and source invalidation | Explicit human facts are not independently truth-verified |
| 24–26: arbitrary deletion/remaining vectors/stale resurrection | Server-owned identities/keys, transactional tombstones, existing vector fences, source locks; races B/D/E and cleanup fixtures | Large descendant graphs require production capacity evidence |
| 27–28: sensitive notifications/cached data | Identifier-only activity, current visibility, no shared result cache, client aborts and rechecks | Browser copies and signed capability TTLs remain |
| 29–30: provider/backup residuals | No new memory/transcript egress; clearly scoped online completion and restore obligations | External erasure APIs/backup replay are not implemented |
| 31–32: prompt injection/logging | Memory/context explicitly untrusted, no tool permissions from content, content-free audits/logs, escaped browser rendering | Future orchestration must preserve this boundary |

Reviewed backend/frontend/database/distributed/privacy/AI boundaries and complete
working diff. Holds, user scope, current membership and exact-source integrity are
not weakened for speed or tests. No secrets or real meeting content are used in
fixtures. A production enablement claim would require the remaining release gates.

## M. Verification results

See the final command/result table appended after validation. Early sandbox socket
failures were rerun with authorized local socket access. An automatic approval
review timed out once before a test started; its permitted retry succeeded.
Python has no configured standalone static type-checker target. Native and live
provider/R2 validation are explicitly not claimed.

## N. Configuration and local setup

No runtime dependency upgrades, new environment variables, new services, paid
calls or real provider permissions were introduced. Bun's frozen offline dependency
validation reported no changes. uv's locked offline sync used the existing worker
environment. PostgreSQL 17/pgvector 0.8.7, existing Moto and a disposable ClamAV
EICAR-only test engine supplied synthetic local verification. Those signatures
must never be used for real files. Production uses existing storage/scanner setup.

Apply the four forward migrations with the migration owner, regenerate Prisma,
deploy matching API/web/contracts, verify restricted startup coverage, and arrange
existing `knowledge:process --batch=10` maintenance. Operators must separately
approve policy versions, notices and explicit retention limits. No approval rows
are seeded. SQL-only memory cleanup needs only the restricted maintenance DB;
object cleanup needs storage and content processing needs worker configuration.
No native dependencies were added or upgraded, and no Metro/device work ran.

## O. Changed files by owner

- API persistence: Prisma schema, four new migration directories, startup restricted
  catalog; existing migrations unchanged.
- API knowledge: new library, governance controls, resolver, meeting search, memory,
  deletion services; shared authorized retrieval/ranking, route and source services.
- API collaboration/privacy: notes search projection, evidence's read-only agenda
  path, maintenance command, account export/holds and archive omission copy.
- Web: workspace integration, cohesive library/upload/details/sharing, meeting
  search, memory management, consent controls, deletion progress/history and exact
  evidence integration; one new browser workflow plus updated discovery fixture.
- Contracts: shared knowledge types, authored business OpenAPI and generated TS.
- Tests/docs: focused units, restricted-role governance/concurrency/storage fixtures,
  optional aged-upload synthetic fixture, knowledge operating guide and this report.

## P. Deferred work

Production finalized transcript events, consent-safe speaker capture, exact segment
revisions/time navigation and transcript deletion; native knowledge UI/device
validation; approved real retention/provider policies and live-provider quality;
historical-note projection migration if needed; representative search/deletion
capacity, richer observability/alerts, automated restore tombstone replay and
provider input erasure. Full RAG, autonomous agents, automatic memory extraction,
LLM answers, promotion and speculative frameworks remain outside this change.

## Q. Readiness verdict

The status matrix above is authoritative: web VRT-095 and the supported explicit
VRT-099 foundations are complete; native VRT-095 and transcript-inclusive
VRT-096/097/098/100 remain partially complete. The implemented supported scopes are
suitable for code review after the recorded checks pass. **Do not submit this as
six fully completed issues or enable production transcript indexing.** There is
no demonstration of the requested 25-step transcript-to-memory E2E, and no
production-ready native/provider/backup/performance claim. No commit, push, PR or
deployment was performed.

## Final verification ledger

Commands ran from the repository root unless a `--cwd`/`--directory` is explicit.
The temporary environment selected only isolated local PostgreSQL 17/pgvector,
local Moto and the synthetic ClamAV test engine. It contained no provider approval.

| Exact command | Observed outcome |
| --- | --- |
| `bun install --frozen-lockfile --offline` | Passed; 1,265 installs/1,336 packages checked, no changes; both lockfiles unchanged |
| `bun run check` | Passed formatting, boundaries, runtime lint/type checks, 202 JavaScript tests and all 3 builds |
| `bun run check > /tmp/vaartiva-final-check.log 2>&1` | Passed after capability correction: 202 tests, API/web builds executed, unchanged collaboration build cached |
| `bun run --cwd packages/contracts lint` | Both OpenAPI documents valid, no warnings after fixing inline discriminator usage |
| `bun run --cwd packages/contracts generate:check` | Generated HTTP types current |
| `bun --env-file=/tmp/vaartiva-governed-test.env run db:validate` | Prisma schema valid |
| `bun --env-file=/tmp/vaartiva-governed-test.env run db:migrate:deploy` (twice) | 50 migrations applied to isolated empty database; second invocation had no pending migrations |
| `bun --env-file=/tmp/vaartiva-governed-test.env run db:migrate:status` | Up to date |
| `bun --env-file=/tmp/vaartiva-governed-test.env run db:diff:check` | No represented schema difference |
| `bun --env-file=/tmp/vaartiva-governed-test.env run db:test` | 41/41 passed, zero skipped; actual Python scanner/worker, Moto, PostgreSQL/RLS and existing meeting/browser/collaboration/privacy regressions |
| `node --env-file=/tmp/vaartiva-governed-test.env --test apps/api/tests/database/governed-knowledge.test.mjs` | 10/10 passed; includes three later-added concurrency/storage/artifact cases beyond the first full DB run |
| `node --env-file=/tmp/vaartiva-governed-test.env --test --test-name-pattern='VRT-095\|concurrency B/C/D\|bounded storage failure' apps/api/tests/database/governed-knowledge.test.mjs` | Final 3/3 selected cases passed on freshly migrated databases, including NULL batch rejection, policy/source fencing and eight-attempt failure/retry |
| `node --env-file=/tmp/vaartiva-governed-test.env --test apps/api/tests/database/publication.test.mjs` | Final 3/3 passed, including safe published-copy label, destination-only library visibility and immutable-derivative write capability |
| `bun --env-file=/tmp/vaartiva-governed-test.env run storage:bootstrap` | Created only the dedicated local synthetic test bucket |
| `bun --env-file=/tmp/vaartiva-governed-test.env run storage:test` | 2/2 passed |
| `bun test --cwd apps/web tests/knowledge-library-browser.test.mjs` | Real Chromium, 390px viewport: upload bytes/checksum, explicit memory approval, source unavailability, separate indexing consent, destructive confirmation and honest cleanup states; 10 assertions and axe structural checks passed |
| `UV_CACHE_DIR=/tmp/vaartiva-uv-cache uv sync --directory services/ai-worker --locked --offline` | Passed, existing 50 installed packages checked |
| `UV_CACHE_DIR=/tmp/vaartiva-uv-cache uv run --directory services/ai-worker --locked --no-sync ruff check .` | Passed |
| `UV_CACHE_DIR=/tmp/vaartiva-uv-cache uv run --directory services/ai-worker --locked --no-sync ruff format --check .` | 24 files already formatted |
| `UV_CACHE_DIR=/tmp/vaartiva-uv-cache uv run --directory services/ai-worker --locked --no-sync python scripts/export_openapi.py --check` | Current |
| `UV_CACHE_DIR=/tmp/vaartiva-uv-cache uv run --directory services/ai-worker --locked --no-sync pytest` | 88/88 passed; one existing Starlette per-request-cookie deprecation warning |
| `git diff --check` | Passed |

JavaScript counts are API 119, web 53, contracts 16, collaboration 8, existing
native contract units 6 = 202. Root test targets actually executed (not cache
replays). API and web builds executed in the final run; unchanged collaboration
build may replay its earlier successful build. Some unchanged lint/type targets
use Turbo cache; earlier execution and final changed-target checks are recorded.
The database commands overlap: 41 plus 10 plus 3 are **not** additive unique-test
counts. Ten focused cases include all seven from the full run and three new cases;
publication's three tests were already part of the full run and later strengthened.

The new component test initially found a helper/browser-global name collision and
an ambiguous destination label; both were fixed. A full-suite Bun native bundler
EBADF was resolved by building this browser fixture in its own child process.
No assertion was skipped to obtain a pass. Axe's color-contrast rule is excluded
only in the stylesheet-free component harness, matching the existing harness;
full-app visual contrast/manual assistive-device acceptance is not claimed.

Concurrency A cannot be executed without a transcript producer; effective indexing
is instead verified blocked. Race B deletes a source inside the controlled provider
invocation before successful vectors return; zero vectors/chunks survive. Race C
revokes access between initial source checks and the exact-source read, which
returns unavailable. Race D holds and changes the operator policy while a memory
finalizer waits, and verifies no record commits. Race E concurrently cleans the
same memory under SKIP LOCKED and verifies exactly one cleanup. Existing publication
and ingestion regressions exercise stale/duplicate leases and withdrawal fences.

Actual local measurements from the full regression's existing retrieval fixture:
513 inaccessible vectors/one authorized vector; EXPLAIN execution 69.837 ms;
five end-to-end samples 127.79–150.63 ms under parallel test load. Notification
fan-out processed 107 memberships/106 recipients in two batches, 139.15 ms. These
are small synthetic local measurements, not production SLO, cross-meeting corpus
quality, transcript throughput or large dependency-graph capacity evidence.
No live provider call, R2 cloud smoke, backup restoration drill, native build,
manual screen-reader/theme sign-off or 25-step transcript E2E was executed.

Final review also checked that parsed pre-existing OpenAPI paths/schemas remain
present: only the existing document-detail/delete response and KnowledgeScope
schema change additively, alongside the new operations/schemas. No unrelated
contract was silently rewritten. Generated Next environment references are
restored to their checked-in form after verification. The two temporary PostgreSQL/ClamAV containers, dedicated synthetic Moto bucket,
task test environment and contract-edit helper files were removed before handoff.
Existing local application services remain untouched.
