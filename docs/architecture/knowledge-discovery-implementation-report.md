# Collaboration notifications and knowledge discovery (VRT-085, VRT-091–094)

## Discovery recorded before implementation

The working tree was clean on `main` at `9b5925f`, equal to freshly fetched
`origin/main`. Read-only inspection covered status, remotes, branches, the latest
25 commits and tracked files. PR #78 contains VRT-086–090; PR #76 contains the
collaborative workspace implementation. No competing feature implementation was
found in available branch references. Implementation uses an isolated feature
branch; no existing data, branches or applied migrations are replaced.

1. Runtime owners: Next.js in `apps/web`, Express/Prisma in `apps/api`, Hocuspocus
   in `services/collaboration`, Python/FastAPI in `services/ai-worker`.
2. Reusable code: `knowledge.service.ts`, `knowledge-processor.ts`, validation,
   authorization policy/context, membership repositories, audits, storage,
   worker authentication, task/file/comment services and shared contracts.
3. Collaboration events: occurrence-scoped process-local SSE invalidations;
   `comment_mentions` provides durable mentions, but no general inbox/activity.
4. Knowledge: workspace-bound PRIVATE/ORGANIZATION/MEETING scopes, scope grants,
   immutable uploaded versions, isolated quarantine/extraction, atomic READY
   chunk sets, exact-version citations, retention holds and deletion cleanup.
   Restricted guests have no knowledge access; administrators cannot override
   private ownership. READ/WRITE delegates do not possess management rights.
5. PostgreSQL: Compose pins PostgreSQL 17 with pgvector 0.8.7; vector extension
   initialization exists, but there are no vector columns or search routes.
6. Jobs: API-owned PostgreSQL leases and restricted maintenance functions are the
   deployed pattern. Redis/BullMQ is not an established business job dependency.
7. Providers: no embedding/LLM integration exists. The user selected an OpenAI
   adapter, disabled by default, with explicit processing approval and budgets.
8. Costs: USD planning envelopes and governance exist; no durable usage ledger,
   approved embedding price, or approved allocation exists. No live price is
   assumed and no provider call is authorized by installing the adapter.
9. Gaps: inbox/feed, provider adapter/approval, model identity, embeddings, budget
   reservations, search, publication revision/review/redaction and client UI.
   Meeting-contributor AI consent is not implemented: no meeting embedding egress
   may bypass that missing prerequisite.
10. Sequence: durable notifications; embedding adapter/ledger; authorized cosine
    retrieval; exact/lexical/semantic fusion; sanitized publication; integrated
    security and regression validation. Verify each stage before moving on.
11. Database plan: additive activity/recipient tables, model configuration,
    processing authorization, leased embedding work, exact usage reservations,
    chunk vectors and publication approval/provenance; reviewed RLS and indexes.
12. API plan: authenticated inbox/read-state/activity; scoped knowledge search,
    processing approval, usage summary, publication preview/review/withdrawal.
    Reuse existing version/content/citation/download endpoints for derivatives.
13. Risks: stale authority, metadata leaks, provider egress without approval,
    concurrent budget spending, uncertain charges, incompatible vectors,
    publication TOCTOU, hidden original content and stale job resurrection.
14. Validation: focused units, controlled provider HTTP contracts, real local
    restricted-role PostgreSQL/pgvector transactions and adversarial fixtures,
    existing Moto/scanner workflow, web accessibility/workflow checks, runtime
    lint/typecheck/build/contracts and Python checks. Real provider quality,
    R2 behavior and production load require separately identified evidence.

Reviewed guidance: root/web AGENTS, README and runtime manifests; ADR-0001–0004,
ADR-0006–0007; architecture knowledge and implementation report, database,
authorization/RLS, dependency rules, contracts, collaboration, trust boundaries,
service authentication and storage; PRD/MVP/release requirements; privacy consent,
retention/deletion and knowledge/AI access policy; operational budget/usage and
validation documents; design accessibility; Compose, CI and database test setup.
Some older architecture overview prose is stale; concrete merged implementation
and accepted ownership ADRs govern. Native development remains deferred.

## A. Executive summary

Implemented a recipient-specific collaboration inbox/activity feed, approved
external embedding processing with exact usage reservations, authorization-first
pgvector and hybrid search, and immutable human-reviewed sanitized publications.
The web provides notifications, privacy choices, ranked search/citations, exact
historical source selection, redaction preview, review, status and withdrawal.
All durable state and authorization remain API-owned; external processing is off
by default. No commit, push, pull request, deployment, paid account or real provider
call was made. Branch: `feat/vrt-085-091-094-knowledge-discovery`.

## B. Repository discovery findings

The pre-implementation discovery above records the inspected docs, code, history,
ownership and missing prerequisites. Existing PostgreSQL leased maintenance jobs,
RLS, Prisma, audits, storage, service authentication and source provenance were
extended. No Redis queue, new runtime, shared persistence package or external
search service was introduced. Meeting-contributor external-AI consent remains
absent; meeting embedding egress therefore remains explicitly blocked.

## C. Issue-by-issue implementation

| Issue | Main implementation | Verification | Remaining boundary |
| --- | --- | --- | --- |
| VRT-085 | Activity outbox/domain triggers, recipient deduplication, current-access RLS, inbox/count/read/bulk/feed/SSE and web bell | Cursor units; real-role assignment, mentions, pagination/counts, cross-user denial, concurrent reads, revocation, account cleanup, 107-member bounded fan-out, reconnect; browser flow | Periodic reconciliation rather than immediate broker push; no guest inbox/email/push preference system; existing guest restrictions apply |
| VRT-091 | Python OpenAI adapter, body-bound capability, explicit operator/source/query approvals, durable leases/vector identity, exact price snapshots, global/workspace budget reservations and usage/status APIs | Controlled provider success/errors/dimensions/usage/input limits; worker capability binding; real concurrent reservations, ambiguous cost retention, reapproval/deduplication, stale jobs and permanent failures | No live-provider smoke or invoice guarantee; provider/privacy/pricing approval is intentionally not seeded; meeting processing blocked |
| VRT-092 | Shared current-source candidate predicate, parameterized pgvector cosine search over authorized active versions, compatible model identity and exact citations | Closer unauthorized vectors excluded; cross-tenant/private/revoked denial, thresholds, invalid dimensions, safe citation resolution, 513-inaccessible-vector fixture and real EXPLAIN ANALYZE | Exact search only; large production-corpus latency/throughput and ANN evaluation remain unmeasured |
| VRT-093 | Exact names/identifiers, simple multilingual FTS, deterministic reciprocal-rank fusion, one current-version result/document, safe degradation and bounded pages, accessible web UI | Identifier/title/English/Hindi/phrase fixtures, deterministic fusion, SQL-safe values, filters, outage/budget fallback, revocation during query processing, browser cancellation/escaped text | No transliteration/stemming/typo search; live pages may shift after changes; real-model semantic relevance is not established by fake vectors |
| VRT-094 | Immutable source/version/run/destination/config fingerprint, current-head review fence, Unicode redactions, actual text artifact, separate scanned derivative, readiness gates, history, withdrawal/holds/deletion | Actual private upload → real ClamAV/Python → ledger/search → approved sanitized artifact → destination-only retrieval → source update → withdrawal; marker exclusion across downloads/content/search/citations/inbox/feed/provider inputs; historical selection and failure/permission/stale-lease tests | Text derivatives only; existing signed-download TTL/copy limits remain; no separate-reviewer rule is invented where current policy allows the same eligible human |

Important files: `apps/api/src/modules/activity/activity.routes.ts`,
`apps/api/src/modules/knowledge/{embedding-processor,embedding.service,knowledge-retrieval,knowledge-search,knowledge-publication,publication-processor}.ts`,
`services/ai-worker/app/{embeddings.py,routes/embeddings.py}` and web
`notification-center.tsx` / `knowledge-discovery.tsx`.

## D. Database changes

Four additive migrations, ordered after VRT-086–090:

- `20270110000000_collaboration_notifications`: CollaborationActivity and
  UserNotification, same-transaction producers, fixed-purpose fan-out, first-read
  preservation, account cleanup and current-resource RLS.
- `20270111000000_embedding_processing`: EmbeddingConfiguration,
  EmbeddingWorkspacePolicy, EmbeddingProcessingApproval, EmbeddingQueryApproval,
  KnowledgeEmbeddingJob, EmbeddingUsage, KnowledgeEmbedding; approvals, reservations,
  claim/finalize/retry/cleanup functions and RLS.
- `20270112000000_knowledge_search`: GIN simple-text body/title indexes and a
  lower-title exact index; no approximate vector index.
- `20270113000000_knowledge_publication`: KnowledgePublication with exact source,
  observed head, destination, review, fingerprint, processing config and derivative
  relationships; immutability/readiness/withdrawal/hold-release guards, publication
  visibility and protection against mutable titles or unreviewed reprocessing.

Ten new protected tables bring the startup catalog to 51. Composite source-version,
run-version, destination-workspace and membership-workspace relationships prevent
cross-resource pointers. Notification event/recipient, embedding chunk/config and
publication request uniqueness support idempotency. Vectors are `vector(1536)` with
cosine distance and a nonzero constraint. Monetary values are integer micro-USD;
pricing is snapshotted per usage. Historical knowledge has no automatic paid
embedding backfill. Existing migrations and populated developer databases were
not reset or rewritten. New migration development used only disposable databases.

## E. API changes

All business routes require a verified active registered session, current RLS
context, private/no-store responses and existing origin checks for mutations.
Knowledge routes retain persistent rate limits. Missing/inaccessible source and
publication resources return 404; validation is 400, conflicts 409, unavailable
processing 503/409 as appropriate, excessive requests 429 and sanitized failures
500. Search dependency failures generally return lexical results with degradation.

| Method | Route | Purpose and authority |
| --- | --- | --- |
| GET | `/me/notifications` | Own currently visible inbox, optional unread filter, authoritative unread count, keyset page |
| POST | `/me/notifications/read` | Own visible IDs or all; idempotent individual/bulk read state |
| GET | `/me/notifications/events` | Live-session SSE reconciliation without resource payloads |
| GET | `/workspaces/:workspaceId/activity` | Current workspace/optional meeting feed |
| POST | `/workspaces/:workspaceId/knowledge/search` | Authorized exact/lexical/semantic retrieval; filters only narrow access |
| GET | `.../knowledge/processing-policy` | Approved notice and own query-processing decision |
| PUT | `.../knowledge/query-processing` | Own grant/withdrawal under enabled operator/workspace policy |
| GET, PUT | `.../knowledge/documents/:documentId/versions/:versionId/external-processing` | Source-authorized safe status; management-only grant/withdrawal and eligible retry |
| GET | `.../knowledge/embedding-usage` | Owner/admin estimates, workspace allocation/consumption and currently visible job counts |
| GET, POST | `.../knowledge/documents/:documentId/publications` | Current source/destination managers list/create immutable revisions |
| GET | `.../knowledge/publications/:publicationId` | Exact authorized sanitized preview/status |
| POST | `.../knowledge/publications/:publicationId/review` | Request review, approve/reject, withdraw exact fingerprint |
| POST | `/internal/knowledge/embed` (worker) | Restricted Ed25519/body-bound `knowledge:embed` capability; enabled matching approved policy only |

Existing source version/content/citation/download APIs serve derivative resources
under their own current ACL. All new DTOs are documented in OpenAPI; FastAPI export
and TypeScript generation are checked. Parsed comparisons confirmed existing HTTP
paths/schemas retained their prior semantics despite YAML anchor formatting changes.

## F. Notification architecture

See the [event taxonomy, recipient rules and sequence](./knowledge.md#activities-and-notifications).
Domain triggers persist identifier-only activity atomically; the activity itself
is the outbox. Maintenance processes at most 100 memberships/event/invocation.
Recipient uniqueness/cursor advancement commit together. Read/count/write queries
filter current resource authority; historical delivery never grants future access.
SSE reconnect and online/polling refetch persisted state across API replicas.

## G. Embedding architecture

See [provider processing and costs](./knowledge.md#embedding-processing-and-cost-policy).
One fixed real adapter supports OpenAI small/1536 and both document/query purposes.
The API authenticates/authorizes/minimizes; Python communicates with the approved
provider. Claims reserve exact budget exposure; tokens reconcile estimates and
ambiguous failures retain reservations. Leases, bounded batches, deadlines, three
attempts, jitter and source/config rechecks fence duplicate/stale work. No
cross-tenant hash reuse or production fake fallback exists. Model changes require
reviewed forward schema/configuration changes and authorized re-embedding.

## H. Retrieval architecture

See [authorized retrieval and ranking](./knowledge.md#authorized-retrieval-and-hybrid-ranking).
Exact/lexical/vector strategies share current RLS/source lifecycle predicates.
Vectors are compatible and authorized before cosine ranking. Exact priority and
reciprocal ranks have deterministic UUID ties; document deduplication preserves
one exact-version citation. Source navigation reauthorizes. No shared result
cache or unrestricted global top-K exists; policy/budget/outage falls back safely.

## I. Publication architecture

See [publication lifecycle and sequence](./knowledge.md#publication-review-and-withdrawal).
A revision stores selected historical-or-current version/run, separately observed
current head, sanitized title/text/ranges, destination and pipeline fingerprint.
Review cannot mutate that revision; head/permission changes fence activation.
Only approved text creates a separate immutable stored/scanned derivative, chunks,
embeddings and citations. Withdrawal is final, cancels work and hides retained
content even under a hold. Releasing the final hold resumes existing deletion
cleanup. Already issued signed capabilities/downloaded copies have the documented
bounded/recovery limits.

## J. Security review

Reviewed authentication, tenant/resource authorization, guest denial, scoped
workers, transaction/outbox consistency, idempotency, budget concurrency,
unknown-charge accounting, model provenance, exact/lexical/vector equivalence,
publication approval integrity, actual redaction, source privacy, holds/deletion,
stale jobs, content-free logs and repository ownership. Real-role and synthetic
marker tests verify the critical boundaries. Browser tests verify escaped content,
explicit processing notice/approval and publication review; axe excludes contrast
because its isolated component harness deliberately has no application stylesheet.

The final full regression exposed a pre-existing noncanonical base64url signature
alias in collaboration grants. The API now requires canonical signature encoding;
the existing tampering test has an additional deterministic equivalent-bytes
fixture. Issued grants retain their format. No security test was disabled.

Residual boundaries: no live-provider semantic/invoice evidence, no approved
meeting-contributor external-processing policy, no large-corpus production load
claim, no manual assistive-technology/physical-device acceptance and no R2 smoke
without approved credentials. Existing signed download expiry and downloaded copies
cannot be recalled. These are explicit rollout/supported-scope limits.

## K. Verification results

Validation was staged (108 API tests initially; then provider, real-role budgets,
retrieval, lexical search, publication, integrated scanner/storage and web checks).
Initial test/setup failures were corrected: inactive DB port, fixture SQL/identity,
RLS INSERT-return visibility, SQL argument ambiguity, microsecond cursor mismatch,
react hook ordering, browser harness/binary setup, and the canonical grant defect.
No failing assertion or lint rule was removed or suppressed.

Executed commands (from repository root unless a working directory is shown):

| Command | Result |
| --- | --- |
| `bun install --frozen-lockfile` | Passed; Bun 1.3.14; no JS dependency upgrades |
| `bun run check` | Passed formatting, boundaries, lint, typechecks, 194 JavaScript tests (API 112, web 52, contracts 16, collaboration 8, existing mobile 6), and API/web/collaboration builds |
| `bun run --cwd packages/contracts generate:check` | Passed; generated HTTP types current |
| `bun run --cwd packages/contracts lint` | Passed both OpenAPI documents |
| `bun --env-file=/tmp/vaartiva-pg17-tests.env run db:validate` | Passed Prisma validation |
| `bun --env-file=/tmp/vaartiva-pg17-tests.env run db:migrate:deploy` (twice) | 46 migrations applied to a fresh disposable database; second call had no pending migrations |
| `bun --env-file=/tmp/vaartiva-pg17-tests.env run db:migrate:status` | Up to date |
| `bun --env-file=/tmp/vaartiva-pg17-tests.env run db:diff:check` | No represented schema difference |
| `bun --env-file=/tmp/vaartiva-pg17-tests.env run db:test` | 34/34 passed, no skipped tests; real PostgreSQL 17, pgvector 0.8.7, Moto, ClamAV and actual Python worker |
| `node --env-file=/tmp/vaartiva-pg17-tests.env --test apps/api/tests/database/knowledge.test.mjs` | 12/12 passed including the complete integrated workflow, actual Python worker/Moto and real ClamAV test engine |
| `bun --env-file=/tmp/vaartiva-pg17-tests.env run storage:bootstrap` and `... run storage:test` | 2/2 passed against existing Moto |
| `bun test --cwd apps/web tests/knowledge-discovery-browser.test.mjs` | Passed actual Chromium component workflow at 390px width plus axe structural checks |
| `uv sync --directory services/ai-worker --locked` | Passed locked dependencies |
| `uv run --directory services/ai-worker --locked ruff check .` | Passed |
| `uv run --directory services/ai-worker --locked ruff format --check .` | Passed, 24 Python files |
| `uv run --directory services/ai-worker --locked python scripts/export_openapi.py --check` | Current |
| `uv run --directory services/ai-worker --locked pytest` | 88/88 passed; one existing Starlette per-request-cookie deprecation warning |
| `git diff --check` | Passed |

Root Turbo tests and all three builds actually executed in the final passing run;
unchanged lint/typecheck dependencies can be cache hits. Python has no configured
static type-checker target. R2 smoke/live OpenAI validation and physical native
builds were not run (credentials/approval or deferred scope); no fake-provider
result is labeled real semantic quality. The Chromium harness uses real component
code and controlled HTTP responses; the separate API E2E uses actual restricted
roles, scanner, worker and storage.

EXPLAIN ANALYZE on the selective fixture returned one authorized row; an isolated
sample took 16.551 ms in the database, with ordinary end-to-end calls spanning
23.41–24.99 ms over five samples. Under parallel regression load, calls were
60.32–185.83 ms. These are tiny synthetic local measurements, not SLO evidence.
The plan uses materialized authorized rows, nested/index/bitmap joins and sort/
unique; it uses no approximate vector scan. Fan-out tests verify 107 memberships
are handled in two bounded scans with 106 non-self recipients (80.77 ms locally).
The final parallel regression measured 39.70–55.11 ms for five retrieval calls,
with EXPLAIN execution 39.456 ms; measurements vary with concurrent workload. Production corpus
size, query mix, notification volume, price/budget contention and language quality
remain separate acceptance measurements.

The test env file
contains only local test infrastructure credentials, was not committed and does
not authorize production access. PostgreSQL 16 was checked first; final migrations
and regressions use the repository-pinned PostgreSQL 17/pgvector 0.8.7 image.
Real ClamAV 1.5.5 uses EICAR-only CI test signatures, not production malware coverage.

## L. Configuration and operational changes

- API `EMBEDDING_ENABLED=false` by default; existing worker URL/Ed25519 credentials
  apply. Worker `EMBEDDING_ENABLED=false`, `EMBEDDING_OPENAI_API_KEY`,
  `EMBEDDING_APPROVED_POLICY_VERSION`, `EMBEDDING_TIMEOUT_SECONDS=20` (1–30).
- Operator-owned embedding configuration records approved provider policy/notice,
  price version/effective date/source, micro-USD per million tokens, global daily/
  monthly limits. Workspace policy records approval/query eligibility/allocations.
  Source and query approvals are separate API-owned decisions. None are seeded.
- Limits are explicit: 1536 dimensions, 16 items/batch, 8,000 UTF-8 bytes/input,
  32,000 bytes/batch, two reservations/calls, two-minute leases, three attempts;
  search 100 candidates/strategy, 20/page, offset ≤80; publication 1 MB/200,000
  characters and at most 100 revisions/source. Inbox 20/page, fan-out 100/batch.
- Run the matching four forward migrations/Prisma generation before the new API.
  Schedule `activity:process --batch=10` and existing `knowledge:process --batch=10`
  under restricted maintenance credentials; the API starts no scheduler.
- Existing R2/Moto, ClamAV and PostgreSQL are reused. `httpx` moved from Python dev
  to runtime without a version upgrade. No JavaScript runtime dependency changed.
- CI's web job installs Chromium for the new real-browser component test.
  No automatic native work or unapproved retention duration was introduced.

## M. Files changed

- API persistence: Prisma schema, four new migrations, restricted startup catalog,
  activity command and extended knowledge maintenance command.
- API domains: activity routes; embedding adapter bridge/status/usage; authorized
  retrieval/search; publication/redaction/snapshot processing; knowledge routing
  and publish policy; canonical collaboration-grant validation; environment flag.
- Python: provider module/route/config/auth capability, app registration, runtime
  `httpx` classification/lockfile, provider/auth/contracts tests and env/README.
- Web: notification center/activity, knowledge discovery/privacy/publication UI,
  workspace integration, notification forwarding, SSR/browser tests.
- Contracts: authored API paths/DTOs, FastAPI export, generated TS HTTP types and
  shared knowledge client shapes.
- Verification/docs: focused units and DB assertions, existing knowledge E2E
  extension, CI browser prerequisite; knowledge/RLS/database/cost operating docs,
  env examples and this report. Generated Next environment paths are restored to
  their checked-in form after validation.

## N. Future work

Future RAG can consume authorized retrieval/citations as untrusted evidence;
LLM-generated answers, agent orchestration/actions, AI speech and automatic
publication remain out of scope. Meeting external processing needs separately
implemented contributor consent before enablement. Production scale may justify
measured ANN indexing, snapshot search pagination, richer language relevance,
distributed immediate push or provider billing reconciliation. None may bypass
current authorization, review or budget controls.

## O. Final readiness verdict

| Issue | Status | Acceptance scope |
| --- | --- | --- |
| VRT-085 | Complete | Registered-user in-app notifications and current-permission activity with durable bounded delivery and web reconciliation |
| VRT-091 | Complete | One real adapter implementation, explicit policy/approval gates, source/query usage and exact budget enforcement; provider calls disabled pending operator setup |
| VRT-092 | Complete | Current-authorization exact cosine retrieval in the supported compatible model space; policy-ineligible content is excluded |
| VRT-093 | Complete | Exact/lexical/semantic fusion with multilingual lexical behavior, document citations, bounded pages and explicit degradation |
| VRT-094 | Complete | Exact historical/current source, immutable review, actual sanitized text derivative, isolated processing/citations and final withdrawal |

The combined implementation is ready for code review. The final database
regression passed all 34 tests without skips. This verdict covers the documented supported scope;
production enablement requires approved provider/region/retention terms, real
pricing and allocations, safe credentials, scheduled maintenance, R2 acceptance,
manual accessibility and representative load/relevance evidence. Meeting
embeddings remain unavailable until contributor consent is implemented. No
mandatory unsafe bypass or fabricated provider success is used to complete a
workflow. No deployment is implied by local tests.


Final recorded validation: 194 JavaScript tests, 34 database integration tests,
88 Python tests and 2 storage tests passed. The component workflow passed in real
Chromium; the knowledge workflow passed with the real ClamAV test engine. No live
OpenAI call, R2 smoke, production load or manual native/assistive-device acceptance
is claimed. Transient PostgreSQL 17/ClamAV test containers and secret-bearing local
test env files were removed after checks; existing development services were left
running. Changes remain uncommitted on the feature branch for review.
