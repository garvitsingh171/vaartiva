# Knowledge ingestion (VRT-086–090)

## Discovery and implementation boundaries

The clean discovery checkout was `main` at `dbe510c`, equal to freshly fetched
`origin/main`. Merged PRs #40–76 establish account, workspace, guest, policy/RLS,
privacy, meetings and collaborative artifacts. Reviewed sources: PRD, MVP scope,
release gates, classification/authorization/retention policies, AI consent policy,
ADRs 0001–0004, database architecture, authorization/RLS, storage, service
authentication, collaborative workspace and recovery documents; corresponding
Prisma migrations, file services/storage, policy engine, privacy processors,
worker authentication, contracts, Compose and database tests.

The API owns the knowledge domain and all durable state. The Python worker owns
bounded scanning/extraction/normalization/chunking, with no business database or
object-store credential. Existing attachment permissions cannot represent private
knowledge: attachment rows are visible to workspace members and have neither scan
state nor versions. Knowledge therefore has separate logical metadata, reusing
the same S3 client, storage primitives, authorization engine, transaction context,
audit tables and restricted maintenance role. No frontend or native work is needed.

The planned additive schema contains scopes, grants, documents, immutable content
versions, ingestion executions and chunks. Composite foreign keys constrain scope
ownership. API endpoints cover scopes/grants, documents/versions, upload completion,
status, downloads, extracted blocks, citations, retry and deletion. PostgreSQL is
the durable queue, following existing leased maintenance jobs; there is no second
queue publication whose failure could strand a committed upload.

Focused tests cover policy and validation first, storage snapshot integrity next,
then worker failure/format limits and deterministic provenance. Restricted-role
PostgreSQL and Moto tests exercise the complete workflow, revocation, immutability,
concurrency, recovery and deletion. Existing regression targets remain required.

## Authority and consent

`PRIVATE` scopes belong to an active membership in a named workspace, including
the user's personal workspace. They do not inherit administrator/host visibility.
Explicit READ/WRITE grants delegate only to active memberships in that workspace.
`ORGANIZATION` scopes inherit current organization membership; `MEETING` scopes
also require a current registered meeting role. Guests have no knowledge access.
Public publishing is disabled. Joining another scope changes no private ACL.
All knowledge is CONFIDENTIAL. Grants cannot cross tenants or grant administration.
Knowledge processing is local deterministic document ingestion, never AI consent.
There is no agent principal, retrieval route, embedding or external model call.

## Authorization matrix and APIs

Every route is under `/workspaces/:workspaceId/knowledge`, requires a verified
registered session, and uses transaction-local identity plus current scope facts.
Unknown ownership fields and object keys in requests are rejected. Anti-enumeration
responses use 404 for inaccessible sources, including citations and history.

| Permission | PRIVATE | ORGANIZATION | MEETING |
| --- | --- | --- | --- |
| List/read metadata, originals, blocks, citations | Active owner or READ/WRITE delegate | Current member | Current workspace member with meeting role |
| Create documents and versions | Active owner or WRITE delegate | Current member | Current workspace member with meeting role |
| Manage ACL, delete, retry processing | Active owner | OWNER/ADMIN | HOST/CO_HOST |
| Implicit administrator/host access to private data | Never | Not applicable | Never |
| Guest, agent, anonymous or internet-public access | Denied | Denied | Denied |

Only private scopes have explicit grants; READ/WRITE never delegates management.
Grant targets must be active memberships in the same workspace. A personal
workspace cannot silently acquire other members. Private sharing with an existing
organization member is modeled by a private scope in that organization. No
cross-tenant private sharing or new public audience is introduced.

| Method | Relative route | Purpose |
| --- | --- | --- |
| GET, POST | `/scopes` | Paginated discovery; authorized explicit creation |
| GET | `/scopes/:scopeId/grants` | Paginated management view |
| PUT, DELETE | `/scopes/:scopeId/grants/:membershipId` | Grant/update or revoke |
| GET, POST | `/scopes/:scopeId/documents` | Paginated list; logical document creation |
| GET, DELETE | `/documents/:documentId` | Metadata/history; deletion request |
| POST | `/documents/:documentId/versions/uploads` | Version reservation and private staging capability |
| POST | `/documents/:documentId/versions/from-file` | Explicit ingestion of an authorized existing workspace attachment |
| POST | `/documents/:documentId/versions/:versionId/complete` | Verify, snapshot and enqueue |
| GET | `/documents/:documentId/versions/:versionId` | Processing status and safe failure codes |
| GET | `/documents/:documentId/versions/:versionId/download` | Authorize a private signed GET |
| GET | `/documents/:documentId/versions/:versionId/content` | Published source blocks, 20 per page |
| POST | `/documents/:documentId/versions/:versionId/retry` | Retry failed work or process changed server configuration |
| POST | `/documents/:documentId/citations/resolve` | Exact-version source resolution |

Lists return 20 rows, with bounded offset pagination. Status includes the latest
20 executions. Existing request correlation, origin checks, error envelopes and
persistent rate limits apply. General knowledge requests allow 120/minute/account;
uploads 20/minute/account; manual processing retries 5/minute/account. Versions are
limited to 100/document, scopes to 100/creator/workspace, and live documents to
1000/scope. File and knowledge reservations share the existing workspace byte
quota and advisory lock. Tombstones and failed objects consume reservations until
verified object cleanup completes. RLS helpers return quota eligibility, never
private per-document sizes across scopes.

## Data model and immutable storage

The additive `20270109000000_knowledge_ingestion` Prisma migration creates six
RLS-protected tables. The API startup catalog now requires all 41 protected tables.
The auth identity has no knowledge-table privilege; the maintenance identity has
fixed-purpose functions and no direct knowledge reads/writes.

- Scopes bind workspace, owner membership, optional meeting, visibility and CONFIDENTIAL sensitivity.
- Composite foreign keys constrain owner, meeting and grant memberships to the same workspace.
- Documents have immutable scope ownership and an active content-version pointer.
- Versions bind document, monotonic number, uploader, MIME, size, SHA-256, immutable keys and upload expiry.
- Runs bind version and configuration hash, with a unique `(version, configuration)` key, retry count and lease.
- Chunks bind a READY run; they inherit its parent's current ACL rather than carrying independent permissions.
- Composite active-version and published-run foreign keys prevent cross-document/run pointers.
- Unique request IDs make upload reservation retries safe; mismatched request payloads return conflict.
- Query indexes cover scope/document listing, version history, run dispatch and cleanup.

The upload capability permits only PUT to `knowledge/staging/<random-version-uuid>`.
It signs the content type and length and includes SHA metadata. Completion reads
bounded bytes and verifies the actual SHA, size and MIME metadata. It writes the
same bytes with conditional `If-None-Match: *` to a separate server-controlled
`knowledge/verified/<version-uuid>` key. Existing snapshot bytes must match on retry.
No client capability can write that key. Scanning, extraction and downloads all
use this immutable snapshot. Staging mutations cannot alter historical content.

Provider behavior differs: Moto proves actual-byte verification, snapshot and
conditional-write behavior, but does not enforce SigV4 signatures. The opt-in R2
smoke additionally verifies exact-key and signed-length rejection. It must pass
against a dedicated R2 test bucket before deployment; it provisions no resource.

Signed downloads require current ACL, nondeleted source, READY processing and
CLEAN scan state. They expire after 60 seconds by default (configurable 10–120).
**ACL revocation/deletion blocks new requests immediately; an already-issued link
can work until its expiry.** Downloaded copies cannot be retracted. Storage IAM
must restrict client-visible staging and API-controlled verified prefixes; never
publish this bucket. No signed URL is logged or persisted in business/audit rows.

## Processing and atomic publication

```mermaid
sequenceDiagram
  participant U as Registered user
  participant A as Business API
  participant D as PostgreSQL
  participant S as Private R2 or Moto
  participant W as Python worker
  participant C as Private ClamAV
  U->>A: Reserve exact version and staging PUT
  A->>D: Current scope authorization, quota and immutable intent
  A-->>U: Short-lived upload authorization
  U->>S: PUT staging bytes
  U->>A: Complete upload
  A->>S: Verify staging bytes; create immutable snapshot
  A->>D: Transaction: QUARANTINED plus QUEUED run
  A-->>U: Accepted; content unavailable
  A->>W: Signed readiness for processing, scanner and byte limit
  W->>C: PING without document bytes
  C-->>W: PONG
  W-->>A: Readiness for dispatch
  A->>D: Maintenance process claims run with lease
  A->>S: Read and verify immutable snapshot
  A->>W: Ed25519-authenticated, body-bound job with bounded bytes
  W->>C: INSTREAM scan of those exact bytes
  C-->>W: Explicit clean or failure
  W->>W: Bounded subprocess extraction, normalization and chunking
  W-->>A: Typed source blocks and chunks
  A->>A: Validate version, digest, hashes, ranges and source mapping
  A->>D: Transaction: complete chunk set, READY run/version, active pointer
  U->>A: Download or resolve exact historical citation
  A->>D: Recheck current source ACL and lifecycle
```

Content lifecycle is `UPLOAD_PENDING -> QUARANTINED -> READY`, or `FAILED`/
`REJECTED`; expired unfinished intents become `EXPIRED`. Scan status is separate:
PENDING/CLEAN/INFECTED. Runs have QUEUED/PROCESSING/READY/FAILED/REJECTED/CANCELLED
states. Only the API can complete intents, and only restricted maintenance
functions can claim/publish processing. Terminal format errors are rejected;
scanner outages, indeterminate replies and timeouts retry without trusting bytes.
A clean scan is necessary but is not proof that a file is harmless.

The database job is inserted in the same transaction as quarantine. There is no
nontransactional queue publication step or Redis persistence. Explicit bounded
maintenance invocations claim with `FOR UPDATE SKIP LOCKED`; duplicate dispatch
cannot claim an active run. Leases last five minutes, processing requests time out
after 100 seconds, and the worker has a 60-second default child deadline. Expired
leases are reclaimed; three attempts exhaust a run, with exponential retry delay.
Manual authorized retry is rate limited. A crashed dispatcher before/after network
I/O leaves a recoverable lease. Operators must schedule the maintenance command;
starting the API never starts a scheduler.

Publication validates the entire result and commits all chunks, source blocks,
CLEAN/READY state and active version together. Constraint failure rolls back the
whole set. Deleted sources and stale lease tokens cannot publish. Changed parser/
chunk configuration creates a new run on the same content version. Prior READY
runs remain immutable citation sources. A failed reprocessing attempt preserves a
previous good result; a later malware finding revokes that content version.
The active version is the highest numbered successfully processed version. A failed
replacement keeps the previous one; out-of-order completion cannot activate a lower
number over a higher published version.

## Formats, parsing and provenance

Allowlist: UTF-8 `.txt`, Markdown `.md`/`.markdown`, PDF `.pdf`, and DOCX `.docx`.
Declared type/extension is checked at initiation; actual bytes are validated inside
quarantine. There is no OCR, macro execution, remote resource fetching or trusted
HTML rendering. Plain text masquerading as PDF/ZIP/executable content is rejected.
PDF signatures, strict parser structure, encryption and page limits are checked.
DOCX processing checks ZIP metadata before reading members, rejects duplicate/path
traversal/deep/large/overcompressed entries, embedded active objects and external
relationships, and uses defusedxml without DTD/entity expansion. DOCX paragraphs
include table paragraphs in document order; headings are retained. Page numbers
are supplied only by PDF, never invented for text or DOCX.

All scanning and parsing occurs in a disposable Linux subprocess with 768 MiB
address-space, 40 CPU seconds, 32 descriptors, bounded input/output, discarded
stderr and a parent-enforced wall deadline. There are no persistent temporary
files; cancellation kills/reaps the child. Worker input is authenticated before
being read and streaming input is bounded, including chunked requests. Capacity
is two active jobs/process with a bounded admission wait. Deploy behind a private
network with ingress limits and restrict parser egress; Linux resource limits are
not a complete syscall sandbox. Native parser libraries and signature updates
still require security maintenance.

Limits: API default 10 MiB input (hard maximum 20 MiB); 2,000,000 extracted Unicode
code points; 10,000 blocks/chunks; 1,000 PDF pages/ZIP members; 8 MiB/member and
32 MiB total declared ZIP expansion; maximum compression ratio 100; depth 8;
worker response maximum 16 MB. These hard safety ceilings are versioned code
constants. Environment configuration may reduce input size and configure scan/
process deadlines and chunk sizes; it cannot raise the hard ceilings.

`vaartiva-text-v1` preserves Unicode code points, case, punctuation, numbers,
Hindi/English, code indentation and meaningful whitespace. It canonicalizes CRLF/
CR to LF and removes unsafe C0 controls and DEL. Unicode folding/composition is
intentionally avoided so citations preserve exact extracted source coordinates.
Blocks, paragraphs, Markdown fences/headings, sections and PDF page boundaries
are preserved. Chunks group related blocks, respect section/page boundaries, and
split oversized blocks at safe whitespace when practical. Overlap applies within
split oversized blocks, remains smaller than target size, and never crosses pages.

Sizing uses Unicode **characters**, not model tokens: defaults target 2048,
maximum 3072 and overlap 256. Approximate token relationships vary by language;
no exact token count is claimed. Chunk identity is `(runId, index)` plus a text
SHA, not a global content-hash lookup. Same input/extraction/configuration produces
equivalent ordered chunks and source spans. Each chunk's normalized text must
match its original source spans before persistence.

Citation shape: `{versionId, runId, block, start, end}` inside the exact document
route. Ranges are half-open Unicode code points into the immutable **extracted
block text**, not PDF byte offsets or normalized-text offsets. The API validates
version/run/document membership and source bounds, then returns at most 10,000
characters under the current ACL. Regenerating chunks does not move old citations;
deleted/inaccessible sources return 404, without substitution by the latest version.

## Retention, deletion, audits and operations

Document deletion removes API/RLS access, clears extracted blocks/chunks and
cancels processing in the same transaction. Originals and staging objects are
removed by verified, retry-safe maintenance cleanup. Cleanup waits until upload
expiry plus a five-minute in-flight-operation grace, and never removes a retained
original. Staging objects are removed after capabilities expire even for READY
versions. Failed completion objects have predetermined durable keys, so crashes
do not create untracked snapshots. Cleanup failures back off and remain retryable.
Private titles are scrubbed at deletion, filenames after verified object cleanup;
minimal identities, checksums and audit attribution remain as security metadata.

`KNOWLEDGE_DOCUMENT` retention holds prevent deletion/cleanup. Inserting a hold
while cleanup is active/complete is rejected. Account-deletion acceptance closes
owner-private documents and derived content; final account cleanup cannot claim
completion while their objects remain. Organization/meeting material is owned by
its shared scope and is not erased merely because an uploader closes an account.
The existing lease-authorized account export includes owner-private document
metadata and published extracted blocks, bounded to 8 MiB. Original binary files
are available through authorized document downloads; they are not bundled into
account archives. No automatic age purge is invented while retention periods remain
unapproved; authorized explicit deletion and abandoned-upload cleanup are active.
Backups and copies already exported remain subject to the existing privacy policy.

Scope/grant/upload/delete/download/retry changes use the existing append-only
access audit table and request correlation. Processing publication/failure uses
run IDs as correlation. Structured operational logs include only version/job IDs,
safe stage/failure codes, durations and chunk counts; never document text, raw
parser errors, signed links or credentials. Operators should alert on queued age,
exhausted runs, stale leases, repeated scanner failures and cleanup backlog by
querying these durable statuses using an approved operational identity.

## Local setup and validation

1. Use the existing PostgreSQL and storage profiles; never reset an existing volume.
2. Review/apply the forward Prisma migration with the DDL identity, regenerate the
   API client, and run API traffic with the restricted app/auth identities.
3. The optional `knowledge` Compose profile starts a full ClamAV instance; it is
   not part of default development. Reserve 4 GiB, allow signature initialization,
   monitor FreshClam updates/clamd reloads and alert on stale signatures. Keep TCP
   port private; the host binding is loopback-only. Never use CI's EICAR-only test
   database for real ingestion. See [ClamAV Docker operation](https://docs.clamav.net/manual/Installing/Docker.html)
   and [the INSTREAM protocol](https://docs.clamav.net/manual/Usage/ClamdProtocol.html).
4. Configure the worker's trusted API Ed25519 public key and scanner destination;
   set `KNOWLEDGE_PROCESSING_ENABLED=true`. The default is disabled and fail-closed.
5. Configure the API maintenance process's private signing key, internal worker
   origin, private storage and existing restricted `PRIVACY_DATABASE_URL`.
6. Schedule `bun run --cwd apps/api knowledge:process --batch=10`. This bounded
   command handles ingestion and cleanup; it does not provision cloud resources.
7. Run repository API/contracts/Python checks, `bun run db:test`, `bun run storage:test`
   and the gated R2 smoke before production release. CI starts a real ClamAV engine
   with only a safe EICAR test signature, bounded to 512 MiB, before DB tests. See
   the workflow for exact reproducible commands. Without the CI scanner port,
   knowledge DB tests use a clearly isolated socket double; report that distinction.

Configuration is in the owning `.env.example` files. `KNOWLEDGE_MAX_BYTES` must
match between API and worker. API variables configure upload/download TTL and
character sizes; worker variables configure enablement, scanner host/port and
scan/process timeout. Runtime dependency additions are `pypdf` and `defusedxml`,
locked with uv; the existing AWS SDK and Ed25519 authentication are reused.

## Threat model and residual limits

| Threat | Control and verification | Remaining boundary |
| --- | --- | --- |
| Another user's private document | Owner/grant policy and RLS; private-owner tests | Trusted API supplies DB identity |
| Cross-workspace access | Composite ownership FKs, tenant queries, negative HTTP/RLS tests | No cross-tenant grant feature |
| Guest escalation | Registered-only policy/routes and RLS; guest denial tests | Future guest sharing needs review |
| Meeting reveals private knowledge | Meeting role is separate from private scope grants; policy and DB tests | No implicit agent access |
| Unauthorized ACL edits | Management-only private grants; cross-tenant/unauthorized tests | Privileged DB owner remains trusted |
| Signed URL misuse | Exact key/method/type/length, short TTL, post-upload SHA verification | Moto does not enforce signatures; R2 gate required |
| Arbitrary object-key access | Server-generated UUID keys and strict input allowlist tests | Storage administrator remains privileged |
| Mutation after scan | Separate immutable conditional-write snapshot; staging mutation test | Production conditional PUT must pass smoke |
| Malware | Real INSTREAM integration; clean/EICAR engine tests; quarantine | AV does not prove safety; signatures need updates |
| Unsafe parser | Strict formats, defusedxml, no active content, isolated child tests | Resource limits are not a full OS sandbox |
| Oversize/decompression attacks | Input/ZIP/page/text/output/process limits; bomb/size/deadline tests | Maintain parser dependencies and host limits |
| Duplicate ingestion | Unique run/config, SKIP LOCKED claims, leases and rollback tests | At-least-once execution remains intentional |
| Historical bypass | Versions/runs/chunks derive current parent ACL; historical-revocation tests | Issued links live until TTL |
| Citation disclosure | Exact run/version/document and bounds validation; negative tests | Authorized snippets can be copied |
| Membership revocation | Fresh membership/meeting-role reads and RLS; removal tests | Already-running SQL uses its current snapshot |
| Stale policy decision | Reauthorization after storage I/O; no ACL cache | In-flight transaction semantics documented in RLS policy |
| Compromised Python worker | No DB/storage credentials; body-bound one-job input; binding tests | A compromised parser may forge output for that authorized job |
| Private logs | Sanitized scanner/parser errors, no body/URL logging; error tests | Deployment logs must follow the same policy |
| Deleted derived content | Atomic cancellation/erasure; late-publication fence and cleanup tests | Object deletion waits for capability expiry/grace |
| Prompt injection | Treat source as data, no model/actions/providers in ingestion | Retrieval must separately enforce consent and approvals |

Embeddings, pgvector queries, ranking, RAG, summaries, OCR, connectors and agent
execution remain excluded. Future retrieval must authorize the source **and** its
use for the specific AI purpose/audience/provider before assembling model context.

The full-signature scanner profile mounts `infra/clamav/clamd.conf`: INSTREAM and
file limits are 21 MiB, expanded scanning 32 MiB, depth 8, 1000 members and a
20-second scan ceiling. `AlertExceedsMax` turns skipped-over-limit content into a
rejection instead of a misleading clean reply. Two scan threads, a bounded queue,
4 GiB container memory, one CPU and a 64 MiB temporary filesystem bound local use.
FreshClam maintains the persistent signature volume; production operators must
monitor successful updates and engine reloads. CI validates the same limit knobs
with its separate EICAR-only fixture and never starts this full-signature profile.

## Collaboration notifications and discovery (VRT-085, VRT-091–094)

The discovery record, issue acceptance assessment and executed checks are in the
[engineering report](./knowledge-discovery-implementation-report.md). These
extensions retain the API/Prisma ownership and local ingestion boundary above.

```mermaid
flowchart LR
  Web[Next.js web] --> API[Express authorization]
  API --> DB[(PostgreSQL RLS)]
  Domains[Existing domain transactions] --> Outbox[Activity outbox]
  Outbox --> Inbox[Recipient notifications]
  Inbox --> Reconcile[SSE reconciliation]
  Reconcile --> Web
  DB --> Dispatcher[API maintenance dispatcher]
  Dispatcher --> Python[Authenticated Python processing]
  Python --> Scanner[Private ClamAV]
  Python --> Provider[Approved OpenAI embedding adapter]
  DB --> Search[Authorized exact / lexical / vector ranking]
  Search --> API
```

### Activities and notifications

Activities contain event/resource/actor identifiers and workspace/meeting context.
They contain no resource title, comment body, original publication provenance,
URL, arbitrary presentation JSON, or audit-log copy. User notifications refer to
one activity and one recipient, with a unique `(activity_id, recipient_user_id)`.
Activities are the outbox: domain INSERT/UPDATE triggers persist them in the same
transaction as the operation. Audit logging stays separate. No keystroke, cursor,
whiteboard pointer or transient presence produces a persistent activity.

| Producer | Event | Notification audience |
| --- | --- | --- |
| Workspace invitation | `workspace.invited` | Existing registered invitee by verified identity/email relationship; no membership is granted |
| Membership | `workspace.membership_changed` | Current workspace members |
| Meeting roster | `meeting.invited` | Added current registered member |
| Agenda | `agenda.changed` | Current registered meeting roster; reordering alone is excluded |
| Task | `task.assigned` | Current assignee, excluding actor |
| Task | `task.status_changed` | Creator, or assignee when creator acts |
| Decision | `decision.changed` | Current registered meeting roster |
| Poll | `poll.opened`, `poll.closed` | Current registered meeting roster; drafts/votes are excluded |
| File | `file.shared` | Current registered resource audience |
| Comment | `file.commented` | File uploader |
| Mention | `user.mentioned` | Explicit validated mentioned memberships |
| Private grant | `knowledge.shared` | Explicit current grantee |
| Publication review | `publication.review_requested` | Current source-and-destination managers |
| Publication decision | `publication.approved`, `publication.rejected` | Creator with current source/destination authority |
| Publication availability | `knowledge.published` | Current destination document audience |
| Withdrawal | `publication.withdrawn` | Current destination audience, identifiers only |

Self-notifications are suppressed. No notification channel other than the in-app
inbox is added; email, preferences and push delivery are outside this scope.
Guests have no durable inbox in the current identity model. Invitation notification
requires an existing account; existing invitation email remains the onboarding
channel. Assignment, mention and notification delivery never grant access.

`activity:process --batch=1..50` uses the restricted maintenance identity. Each
function invocation locks one pending event and scans at most 100 memberships,
advancing a durable membership cursor. A crash rolls back notification insertion
and cursor advancement together. Unique event keys and recipient uniqueness make
retries idempotent. Invitation delivery resolves at most its one matching account.
The API does not start this scheduler automatically.

Inbox, unread count, read mutations and feed queries recheck current account,
workspace/meeting relationship and child resource lifecycle/ACL in RLS. Historical
items disappear after membership removal, source deletion or grant revocation;
access restoration can make retained history visible again. No stored title can
leak after revocation. Disabled/deleting accounts lose recipient rows. Activities
retain minimal attribution under existing shared-artifact retention policy; no
unapproved age-based purge is enabled.

Ordering is `(created_at DESC, id DESC)` with millisecond storage and opaque
validated keyset cursors, 20 records/page. Read timestamps preserve the first read
across devices; bulk mutations restrict the current recipient. SSE sends only
`agenda.reconcile` every 15 seconds and rechecks the live session; clients refetch
authoritative storage on connection, invalidation and online, with polling fallback.
This works across API replicas without a new broker; delivery latency includes the
operator's dispatcher cadence plus the reconciliation interval. It is periodic
reconciliation, not immediate cross-process push. Slow streams close instead of
accumulating unbounded buffers.

### Embedding processing and cost policy

One adapter uses OpenAI `text-embedding-3-small`, 1536 dimensions, cosine distance,
and configuration `openai-small-1536-v1`. Document and query text use the identical
model space; there is no document/query prefix transformation. The adapter makes
HTTPS requests to the OpenAI endpoint allowlisted for the reviewed US, EU or
global policy. Model/dimension/input behavior follows the
[OpenAI embedding guide](https://developers.openai.com/api/docs/guides/embeddings).
The [operator runbook](../setup/ai-provider-operations.md#knowledge-embeddings-and-retrieval)
describes the India processing limitation and endpoint review.

Both API `EMBEDDING_ENABLED` and worker `EMBEDDING_ENABLED` default false. The
worker also requires `EMBEDDING_OPENAI_API_KEY`, `EMBEDDING_OPENAI_REGION` and
`EMBEDDING_APPROVED_POLICY_VERSION` matching the signed policy with prefix
`APPROVED-US-`, `APPROVED-EU-` or `APPROVED-GLOBAL-`. It validates
`EMBEDDING_TIMEOUT_SECONDS` (1–30, default 20). API worker URL, Ed25519 keys and
body-bound authentication are reused with the separate `knowledge:embed`
capability. Parser/embedding workers have no business DB or storage credentials.

Enabling a flag alone is insufficient. A database operator uses the [embedding approval CLI](../setup/embedding-activation.md) to install a reviewed
configuration with provider approval reference, user-facing processing notice,
policy version, dated pricing source/version, exact micro-USD/token unit rate,
and positive daily/monthly global budgets. A separate workspace policy enables
that configuration, records approval and allocates daily/monthly limits. Ordinary
runtime identities cannot insert/update either table. Provider region, retention,
training/subprocessor terms and lawful processing must be approved in those
references; the adapter itself does not establish contractual compliance. Material
policy/notice changes require a new approved policy version, invalidating old
matching approvals. No current vendor price, budget allocation or approval is
invented by a migration.

A source manager explicitly approves an immutable version under that policy.
PRIVATE requires its current active owner; a reader/WRITE delegate cannot approve
external processing. ORGANIZATION requires a current owner/admin. MEETING external
processing remains blocked because contributor-level AI consent is not implemented.
Search queries require a separate current user decision plus workspace query
permission. The web shows the approved operator-authored notice before recording
a decision; a client boolean alone never authorizes provider transmission.

Successful ingestion plus a prior version approval queues embedding work; approving
an already processed version queues its READY run. Current scan/lifecycle, active
version/run, owner/manager, policy and configuration are checked at claim, just
before dispatch, and before persistence. Revocation cancels jobs and removes
vectors; reapproval restarts cancelled work without skipping erased chunks.
Current source access independently governs retrieval. A hold may retain restricted
bytes but does not permit embedding a withdrawn publication.

Batches contain at most 16 chunks, 8,000 UTF-8 bytes per input and 32,000 bytes total.
Bytes conservatively bound byte-BPE input tokens without silently truncating
content. Oversized chunks block with INPUT_LIMIT and require a reviewed processing
revision. API calls time out after 40 seconds; worker requests use the validated
provider deadline. At most two recent reservations can be outstanding globally
for this configuration and the worker admits at most two provider calls/process.
Jobs lease for two minutes and retry at most three attempts with exponential delay
and jitter. Permanent errors stop. A completed batch advances a durable chunk
cursor; `(run_id, chunk_index, configuration_id)` prevents duplicate vectors.
Hashes are checked against source chunks; no cross-tenant hash reuse occurs.

The ledger snapshots price version, effective date, reference and exact integer
micro-USD rate, reserved byte/token ceiling, reported tokens, operation type,
workspace, job/request identity and safe outcome. Costs are estimates computed
using integer/numeric ceiling arithmetic, not confirmed provider charges. Currency
is USD. Provider responses report tokens, not invoice truth. Historical estimates
retain their original rate after a price change.

Global configuration advisory locking serializes daily/monthly UTC reservations
and workspace allocations. Reconciliation uses reported tokens for successful
requests; ambiguous failures retain the full reservation as UNKNOWN. Known
pre-dispatch policy/configuration/capacity denials can cancel the reservation.
Expired in-flight records become UNKNOWN, not silently released. Budget exhaustion
stops new billable work; exact/lexical search remains available. Reapproving a
blocked/exhausted version explicitly retries after operator intervention. Monthly
usage summaries are owner/admin-only and omit content, query text and vectors.
Already dispatched requests cannot be recalled; an in-flight provider may finish
after withdrawal. Persistence is fenced and the charge remains accounted for.

Model migration requires a forward schema/configuration change: introduce a new
explicit compatible dimension/model identity, backfill eligible chunks with fresh
approval when required, evaluate recall, switch query routing atomically, then
retire old configuration/vector data under retention. This initial implementation
supports one reviewed model space, not arbitrary interchangeable dimensions.

### Authorized retrieval and hybrid ranking

POST search accepts a 1–512-character query (also max 2,048 UTF-8 bytes), optional
scope/meeting filters, limit 1–20, offset 0–80 and optional cosine similarity
threshold -1..1. Identity comes from the verified session. Filters only narrow the
workspace and currently accessible records. Search is rate limited to 30/minute,
in addition to the existing knowledge request limit. Query content is in the POST
body, not URLs, metrics or application logs; operators must also disable body
logging in reverse proxies. Knowledge is untrusted text, never agent instructions.

Every strategy joins the same RLS-protected scopes, active document version,
CLEAN READY version, published READY ingestion run and chunks; it invokes current
document authorization inside candidate selection. Semantic candidates additionally
require compatible eligible embeddings and approved processing lifecycle. Ranking
never grants access. Current document visibility/version is checked again before
response construction, and citation/download APIs reauthorize independently. No
shared result cache, vectors, internal object keys, forbidden hit count or private
source provenance is returned.

Cosine similarity is `1 - (embedding <=> query_vector)`. Authorized candidates are
materialized before exact distance ranking and document deduplication, with 100
maximum candidates. There is no HNSW/IVFFlat index in this release: exact search
avoids selective-filter ANN starvation. This follows the
[pgvector exact-search and filtering documentation](https://github.com/pgvector/pgvector/blob/v0.8.7/README.md).
Add an ANN index only after measured scale and filtered-recall evidence.

Exact title/filename matches have priority 3, intact word identifiers (hyphens,
underscores/numbers preserved) priority 2, and partial titles priority 1. PostgreSQL
`simple` full-text configuration supports English/Hindi/mixed lexemes without
English-only stemming; quoted phrases use `websearch_to_tsquery`. GIN indexes
support title/body match predicates, and lower-title indexing supports exact
names. There is no transliteration, Hindi morphological analyzer, fuzzy typo
search or broad search over unrelated tasks/meetings. Per-strategy scores are
combined using reciprocal ranks `1/(60 + rank)`; exact priority precedes fused
rank, then stable document UUID. Each logical document contributes one best
current-version chunk/citation. Original and published documents stay separate.

Search returns bounded live-ranking pages without a fabricated total. Ties are
stable for unchanged content; changes to data/permissions between requests can
shift pages. Clients cancel stale search responses; there is no snapshot pagination
claim. If the provider, privacy policy, budget or embeddings are unavailable,
exact/lexical results return with an explicit safe degradation reason. Invalid
vector dimensions/nonfinite values are rejected before SQL. All user values use
Prisma SQL parameters; sort/operator choices are fixed server code.

### Publication, review and withdrawal

A publication is an immutable revision selecting an exact eligible source document
version AND extraction run, a sanitized title, Unicode code-point redactions,
destination scope and ingestion configuration. It is a different document, never
an ACL broadening of the private source. Source and destination must belong to the
same workspace; destination must be ORGANIZATION or MEETING. The caller must manage
both: current private owner, organization owner/admin or meeting host/co-host.
Read/WRITE access is insufficient. Existing policy requires explicit human review,
not universal two-person separation: a person who holds both management rights may
request review and explicitly approve. No destination-only reviewer sees private
source provenance. If a future organization requires a distinct reviewer, that
policy must be added before enabling publication there.

```mermaid
sequenceDiagram
  participant U as Authorized publisher/reviewer
  participant API as Express
  participant DB as PostgreSQL
  participant S as Private storage
  participant W as Python scanner/parser
  U->>API: Exact source run, destination, title, redaction ranges
  API->>DB: Current source/destination publishing authority
  API->>API: Merge validated Unicode ranges, generate sanitized text
  API->>DB: Immutable DRAFT and integrity fingerprint
  API-->>U: Actual sanitized preview
  U->>API: Request review, then approve exact fingerprint
  API->>DB: Recheck current authority/source; APPROVED
  DB->>DB: Maintenance claim, quota reservation, distinct derivative version
  DB-->>API: Only approved sanitized bytes and leased identity
  API->>S: Conditional immutable text snapshot
  API->>DB: Quarantine and durable ingestion
  API->>W: Existing authenticated scanning/extraction/chunking
  W-->>API: Validated sanitized blocks/chunks
  API->>DB: Atomic READY derivative + PUBLISHED + notification event
  U->>API: Withdraw reviewed publication
  API->>DB: Final WITHDRAWN, cancel work, revoke discovery/citations
```

Lifecycle: DRAFT → IN_REVIEW → APPROVED → PROCESSING → PUBLISHED. Review may reject;
processing may fail; WITHDRAWN is final. Material edits create a new draft/review,
never mutate approval. Published titles and reprocessing are likewise guarded: a
changed representation requires a new reviewed publication. The SHA-256 fingerprint covers exact source document,
version, run, destination, title, merged ranges, actual sanitized text and parser
configuration. The current source head is captured separately: source head changes
during review or activation invalidate that workflow, including when a historical
source version was selected.
Current creator/reviewer authority is checked again at snapshot and activation.

Redactions are half-open Unicode code-point spans into selected extraction blocks.
Overlaps/adjacent ranges merge deterministically. The derivative contains the
remaining block text joined with blank lines and literal `[redacted]` omissions.
Source PDF/DOCX bytes, attachments, hidden layers, original filename, page and
section metadata are never copied. Output is UTF-8 `text/plain`, generic filename
`publication.txt`, at most 200,000 characters/1 MB. This is not redacted PDF/DOCX
export. The publisher must also sanitize the new title in the reviewed preview.

The restricted dispatcher reuses private object snapshot verification, scanning,
extraction and chunking. Workspace byte quota and document capacity apply. It does
not reuse original private chunks/embeddings. Destination APIs cannot read a
DRAFT/PROCESSING/FAILED document; scan-ready activation and availability event
commit together. Lexical readiness suffices; embeddings require a separate
approved derivative-version decision and may remain unavailable. Published citations
reference only the derivative version/run. Existing source download APIs cannot
be used to traverse back to the private original.

Withdrawal immediately hides derivative metadata, search, chunks, citations,
new download authorizations and historical publication notifications, cancels
embedding leases and prevents stale ingestion from reactivating the publication.
Unheld artifacts use existing tombstone/chunk deletion and retry-safe object cleanup.
A legal hold retains restricted bytes without restoring audience visibility.
Source deletion/account-private closure withdraws dependent publications. Already
issued signed downloads retain their existing bounded TTL; delivered copies cannot
be recovered. Releasing the final hold tombstones the already withdrawn derivative and resumes
existing asynchronous object cleanup; physical deletion remains pending until
that cleanup verifies absence. A valid earlier
publication is not replaced by a failed new revision. Source updates never silently
change a published snapshot.

### Operators and observability

Schedule these existing-runtime commands with the restricted maintenance identity:

```bash
bun run --cwd apps/api activity:process --batch=10
bun run --cwd apps/api knowledge:process --batch=10
```

The latter coordinates publication snapshots, ingestion, object cleanup and,
when enabled, embeddings. Before rollout apply the four new forward migrations,
regenerate Prisma and deploy the matching API (51 protected tables). All ordinary
traffic remains on restricted app/auth identities. No historical content is
automatically sent to a provider; exact-version processing approval is required.
There is no re-embedding backfill without that approval.

Observe pending activity age/delivery cursor, notification counts, embedding job
status/attempt/failure, ledger reservations/UNKNOWN outcomes, publication state and
cleanup backlog through approved operational SQL. Log only identifiers, safe codes,
durations and counts. The current code emits embedding failure and snapshot
failure events and reuses ingestion completion duration/count logs. Dashboards,
alert routing, full search-latency telemetry and production load targets remain
operator acceptance work; do not infer a production SLO from unit tests.

## Governed library, evidence, meeting search and memory (VRT-095–100)

The [discovery, issue status, threat model and verification report](./governed-knowledge-implementation-report.md)
records the implementation scope. Durable state and all authorization remain in
Express/Prisma. There is no native-library implementation or production transcript
producer in this checkout. These are explicit acceptance gaps, not active features.

### Library and exact evidence

The workspace's Knowledge library provides Library, Search and publications,
Across meetings, and Agent memory views. Listing uses a workspace-bounded SQL
query, current document RLS, title/category/latest-upload-state filters, a latest
version lateral join, deterministic creation-time/UUID ordering and 20-row pages.
A pending or failed replacement does not replace the prior available version.
Private ownership and explicit grants determine Personal/Shared categories;
published copies have a safe derivative label without private original pointers.
Scope and document capabilities come from server policy. Upload uses the existing
bounded private PUT, checksum validation, immutable completion and quarantine;
progress/cancellation do not imply scan readiness. Preview renders extracted text,
never original HTML/PDF content. Sharing grants cover the entire private scope;
publication retains the existing immutable sanitized preview and human review.

`POST /workspaces/:workspaceId/knowledge/evidence/resolve` accepts 1–10 typed
locators. Supported types are DOCUMENT_VERSION, KNOWLEDGE_CHUNK, NOTE_REVISION,
DECISION_REVISION, AGENDA_ITEM_REVISION, TASK_REVISION and MEETING_REVISION. The
existing document citation format is unchanged: document version, ingestion run,
block and half-open Unicode code-point range. Chunk evidence resolves its first
contiguous original-source span; normalized offsets are never substituted.
Notes bind an immutable saved version and exact text range. Mutable artifacts
must still match the specified revision; otherwise evidence is unavailable,
without silently returning updated content. Agenda evidence binds the containing
agenda revision. Unsupported transcript references are rejected until that domain
exists. Published documents resolve only the derivative's content.

Every reference independently reauthorizes current source access through existing
domain services. Mixed batches retain request order and return `{available:false}`
for missing/inaccessible sources without metadata. Malformed locators fail 400.
No evidence-response cache exists. PostgreSQL READ COMMITTED statement snapshots
are the consistency boundary: a statement already executing before revocation
commits can finish using its snapshot. Subsequent authoritative reads see the
revocation; final source reads and every new navigation reauthorize. This does
not promise recall of content already delivered to a client.

### Transcript controls and prerequisite boundary

An operator may provision `knowledge_governance_policies` only after reviewing the
versioned notice, approval reference and explicit positive retention limit. No
policy is seeded. The user approved this disabled-by-default requirement during
implementation. Organization/workspace restrictions are represented by this
workspace-owned policy because the repository has no separate organization entity;
meeting intent cannot override it. Material changes or re-enabling a restricted
capability require a new APPROVED version. Restrictive disablement may take effect
immediately under the current version. Users must affirm the new policy version.

Session-bound indexing intent is host/co-host controlled with expected revisions.
A participant can append only their own LIVE_TRANSCRIPTION or TRANSCRIPT_INDEXING
decision, separately, with a policy version, request UUID, database sequence and
server time. Repeated matching request UUIDs are idempotent; changed retries
conflict. A host cannot grant another participant's consent. Receipt reads expose
only the subject's decisions. Session locks order changes; every new decision
advances the indexing configuration revision. Ended sessions reject changes.
These records do not authorize recording, external processing or memory.

Finalized transcript ingestion is available only when two independent API secrets
are configured and an operator-approved policy, current host request and separate
capture/indexing grants from every registered roster contributor are effective.
Admitted guests or unverifiable contributors block ingestion. No speech-to-text
producer or media subscription is started by this implementation. An absent
configuration still reports `TRANSCRIPT_SOURCE_UNAVAILABLE`.

The API issues 90-second host/session/configuration-bound grants. The internal
producer endpoint additionally authenticates its own service key, validates
bounded finalized batches and preserves exact speaker, timestamps and revisions.
Text enters the existing private immutable snapshot, quarantine, scanner,
normalization and chunk pipeline. Current authorization is rechecked before
processing and atomic publication. Corrections never replace historical evidence.
Transcript sources stay meeting-scoped; external embeddings and transcript
publication remain disabled. Withdrawal, disablement and changed policies fence
pending work and immediately hide indexed material; bounded reconciliation uses
the existing deletion/hold/verified-object-cleanup pipeline. Regranting does not
restore invalidated segments.

See [the completion and operations guide](./transcript-knowledge-completion.md)
for precise limits, verification evidence and required deployment/producer steps.

### Controlled meeting search

The existing exact/lexical/cosine retrieval functions, provider budget accounting
and reciprocal-rank fusion are reused. Meeting search adds current-authorized
meeting metadata, agendas, decisions, tasks and saved notes through lexical
queries. Documents/meeting-destination publications retain their own hybrid
representations. No source is sent to a provider to perform artifact search.

Filters are query, optional knowledge scope, meeting ID/up to ten meeting IDs,
UTC lower-inclusive/upper-exclusive meeting date bounds, source types, result
limit 1–20 and offset 0–80. They exclusively narrow current workspace, roster,
source RLS and lifecycle predicates before candidate selection/ranking. The
meeting date is the parent meeting's started/scheduled/created timestamp;
occurrence-specific evidence retains its actual occurrence locator. A selected
knowledge scope excludes unrelated collaboration artifacts. Exact priority and
RRF rank precede stable source-type/UUID ties; overlapping document chunks are
deduplicated. Source permissions/revisions are queried again before response.

New notes checkpoints store an immutable, decoded plain-text search projection
(maximum 100,000 preview characters) beside existing Yjs bytes. Only the newest
saved checkpoint is searched. Historical snapshots without that projection are decoded and hash checked once
by API-owned Yjs code through the existing maintenance command; SQL never guesses
Yjs text. Saved finalized transcript revisions use existing authorized lexical
retrieval with exact segment evidence. Unsaved current notes and interim speech
are not searchable. Artifact matching is lexical; semantic availability concerns eligible
document vectors and degrades honestly under the existing restrictions/budgets.
Organization-destination publications remain in normal knowledge search; meeting
search shows meeting-destination content only, never an original meeting's title
through an organization publication. Pages are bounded live rankings, not stable
snapshots across changes.

### Explicit memory policy and lifecycle

Agent memory is separate from documents, transcripts, vectors, conversation logs
and temporary execution context. The API owns a bounded record, policy version,
explicit approved content/category/purpose, immutable scope/ownership, origin,
revision and explicit expiry. Updates replace content under an expected revision;
old content is not copied into a revision log or audit. No automatic extraction,
semantic memory embedding or personal-to-organization promotion is implemented.

| Rule | Personal | Organization |
| --- | --- | --- |
| Destination | Owner's PRIVATE knowledge scope | ORGANIZATION knowledge scope |
| Write approval | Exact owner plus current affirmative personal preference | Current workspace OWNER/ADMIN plus approved organization policy |
| Read | Exact owner; READ/WRITE document delegates get no personal memory | Current scope-authorized member under current policy |
| Purpose | PERSONAL_ASSISTANCE | ORGANIZATION_ASSISTANCE |
| Category | PREFERENCE or APPROVED_CONTEXT | APPROVED_CONTEXT |
| Expiry | Explicit and within operator-approved maximum | Explicit and within operator-approved maximum |
| External processing | Disabled | Disabled |

Every source-dependent memory records up to ten distinct exact document citations.
Sources must belong to the same scope and remain authorized, CLEAN/READY,
unremoved and exact-version/run valid. Reading a private source never authorizes
persisting organization memory. Source version changes conservatively revoke
older dependent memories. Deletion revokes dependents immediately; cleanup removes
their copied content. Each source's access must remain valid on every read.
User-supplied memories record explicit user origin rather than invented provenance.
Human approvers must minimize content and exclude credentials and unnecessary
sensitive facts; the implementation does not claim infallible content detection.

The typed internal agent context carries agent ID, effective user, workspace,
explicit purpose and up to five allowed scopes. A separately verified user session
is mandatory; service identity cannot replace it. Context retrieval is capped at
20 records and performs a final authorized query. Returned memory is explicitly
untrusted data, with external processing disabled. There is no public endpoint
accepting privileged execution context or autonomous memory writes.

Memory saves lock the operator policy, the personal-preference coordination key,
source documents in UUID order, scope capacity and the target record. Policy
changes cannot commit underneath a finalizer using the prior policy. Deletes and
source changes serialize with source locks. Withdrawal revokes existing personal
records; re-enabling does not resurrect revoked content. Expired/revoked/deleted
records are immediately absent from reads regardless of physical cleanup. Personal
account closure/removal eventually cleans own memory; organization memory remains
independently owned by its workspace. Personal holds participate in the account
closure restriction. Own eligible personal memory and own consent receipts join
the existing lease-authorized privacy export, with explicit bounded export limits.

### Deletion dependency matrix and recovery

| Representation | Immediate effect | Physical cleanup / verification |
| --- | --- | --- |
| Document metadata and history | Existing document tombstone blocks new reads/downloads | Minimal tombstone persists; filenames sanitized after object cleanup |
| Ingestion blocks/chunks/lexical data | Existing deletion trigger clears blocks/chunks and cancels work | Same transaction; embeddings cascade |
| Embedding and publication jobs | Existing lifecycle/lease checks reject stale publication | Reservations remain accurate; no fake provider erasure claim |
| Original/staging private objects | No new capabilities; prior signed URLs have bounded lifetime | Existing leased DELETE plus HEAD absence verification, after upload capability expiry and grace |
| Published derivatives | Existing source-deletion policy withdraws descendants | Existing holds and storage cleanup; sanitized preview text removed |
| Dependent memory | Revoked immediately and excluded by source predicates | Bounded maintenance clears copied content and provenance rows; holds preserve restricted bytes |
| Explicit memory deletion | Tombstone/revocation commits with operation receipt | Same bounded maintenance; cleaned_at only after content removal |
| Notifications/activity | Identifier-only events retain current-source visibility checks | No copied title/excerpt to erase; no new memory content is copied |
| Search/evidence/context caches | No shared result caches are introduced | Each new request reauthorizes; received browser copies cannot be recalled |
| Transcript representations | No producer or stored segments exist | Not implemented/verified; required before live indexing enablement |
| Providers/backups | No new transcript/memory egress | Existing provider input retention and backup restore reconciliation remain operator obligations |

A content-free deletion operation records resource identity, workspace, requester,
reason, effective time and verified completion. Current managers can list receipts,
read status or retry exhausted object cleanup. Duplicate requests reuse one
operation and cannot reactivate data. Account/private-source lifecycle tombstones
also create receipts. Status includes dependent publication versions and copied
memory; a held dependency prevents a completed claim. Holds block source deletion
under the existing document policy; memory deletion removes access while retaining
held bytes. Releasing holds lets maintenance resume.

Object cleanup stops after eight failed claims, exposes FAILED and requires an
authorized retry. Missing intended objects count as success only after HEAD confirms
absence. Memory cleanup and receipt reconciliation claim at most 20 records per
batch using SKIP LOCKED; an invocation's outer batch remains bounded at 1–50.
SQL-only memory cleanup can run without storage or worker configuration. Missing
storage/worker settings skip those capabilities and are reported in the batch log;
they never fabricate cleanup success. Run the existing command, using the reviewed
restricted maintenance role:

```bash
bun run --cwd apps/api knowledge:process --batch=10
```

Schedule it outside API startup, monitor pending age, failed cleanup, held resources,
lease expiry, source eligibility and safe failure logs, and explicitly retry failed
receipts after resolving storage problems. Resource content, queries, tokens and
private object keys must not enter operational logs. Operator-owned policy/hold
changes and backup restoration remain privileged procedures. Before restoring
traffic from any snapshot, reapply post-snapshot tombstones/revocations and verify
source/derived cleanup. Automated backup journal replay and provider-specific
input erasure are not implemented; local COMPLETED means verified online cleanup
of supported representations, not universal erasure of external copies/backups.

## Named destinations and upload recovery

Migration `20270317000000_knowledge_destination_names` adds nullable destination
names and an index on the version uploader and request ID. Existing destinations
and versions stay intact. The API lists authorized destinations newest first and
returns the effective upload limit as `maxBytes`. A newly created destination is
selected explicitly. A private destination still follows its existing grant
rules. Creating a workspace or meeting destination still requires the respective
management authority.

Under the existing workspace Knowledge prefix, POST `/scopes/:scopeId/uploads`
creates the document and first version reservation in one database transaction.
The existing version upload and completion routes remain authoritative. A retry
uses the same request ID and identical metadata. Changed metadata, an expired
reservation or a conflicting prior request cannot silently reuse a ticket.
Storage PUT and completion remain separate from the database transaction. Cancel
aborts in-flight browser transport before finalization. A staged object or pending
reservation may remain until expiry and restricted cleanup.

The browser uses actual XHR transfer events. Indeterminate progress covers steps
without a measurable total. Only accepted completion moves to the processing
queue. The processing display reads the latest run, scan outcome and published
version. The worker publishes extracted blocks and the local text index together.
The UI cannot infer intermediate percentages, exact scanner timing or a successful
external embedding from that transaction. Preview and download stay behind
authorization and the clean, ready version checks. See the
[local runner](../../infra/README.md#local-knowledge-ingestion).
