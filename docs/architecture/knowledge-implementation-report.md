# VRT-086–090 engineering report

## A. Executive summary

The API now owns scoped knowledge, immutable private uploads, durable ingestion,
version activation and exact-source citation resolution. A user reserves a version,
PUTs to an exact private staging key and completes the upload. The API verifies
actual bytes, writes an immutable snapshot and commits quarantine plus its durable
job together. The existing restricted maintenance identity dispatches verified
bytes to the authenticated Python worker. A disposable bounded process performs
real ClamAV scanning, extraction, normalization and chunking. The API validates
source provenance and atomically publishes the complete result. Only then can an
authorized user obtain a short-lived original download or resolve a citation.

## B. Repository discovery

Discovery started on clean `main`, `dbe510c`, matching freshly fetched `origin/main`.
Read-only Git status/tree/recent history/branches and merged PR commits #40–76 were
inspected. Existing VRT-025–085 foundations provide registered/guest sessions,
workspace/meeting authorization, transaction-local RLS, Prisma-owned persistence,
private S3-compatible storage, append-only audits, privacy lifecycle, leased
maintenance and workspace attachments. There was no knowledge domain, scanner,
extraction pipeline or separate transactional queue to reuse.

Reviewed documents and code are recorded in [the discovery assessment](./knowledge.md#discovery-and-implementation-boundaries).
ADRs 0001–0004, product/classification/authorization/retention/AI-consent policies
remain authoritative. Prisma stays in `apps/api`; Python has no business DB access;
collaboration and native/mobile source locations remain intact. Existing attachment
ACLs cannot safely represent owner-private knowledge, so separate logical knowledge
metadata reuses storage and file capabilities rather than inheriting broad file ACLs.
An explicit attachment-promotion operation reuses existing authorized file access.

## C. Independently verifiable issues

| Issue | Implementation | Critical files and security controls | Evidence |
| --- | --- | --- | --- |
| VRT-086 | PRIVATE/ORGANIZATION/MEETING scopes, same-workspace READ/WRITE delegation, deny-default read/write/manage policies, six-table RLS | `authorization/policy.ts`, `modules/knowledge/knowledge.service.ts`, new Prisma migration; current membership and parent ACL protect every source | Policy tests; real restricted-role tests for ownership, private delegation, cross-tenant FKs, guest denial, meeting membership and revocation |
| VRT-087 | Exact-key private PUT, bounded verified completion, immutable snapshots, clean-only signed GET, cleanup and shared file/knowledge quota | Existing file storage extended without a second SDK; `knowledge.service.ts`; provider smoke extended for conditional writes and R2 signature enforcement | Moto workflow, staging mutation, missing/invalid metadata, immutable DB permissions, expiry, original-byte verification and cleanup tests |
| VRT-088 | Quarantine, actual INSTREAM scanner, bounded PDF/DOCX/text/Markdown extraction, durable leased jobs and retry recovery | Python `knowledge.py`, `knowledge_process.py`, `routes/knowledge.py`; API dispatcher; private ClamAV config and CI fixture | Real ClamAV clean/EICAR workflow, outage/timeout/indeterminate replies, corrupt/encrypted/bomb fixtures, child timeout/reaping, duplicate claims, lease recovery and retry exhaustion |
| VRT-089 | Logical documents, monotonic immutable versions, highest-successful-version activation, exact version/run/block/range citations | Knowledge schema/services and atomic publish function; no separate citation persistence | Concurrent versions, failed replacement preserving current content, out-of-order activation, historical resolution, invalid/revoked/deleted sources |
| VRT-090 | Pure deterministic normalization/chunking, multilingual code-point provenance, separate processing/config revisions, atomic chunk publication | Shared knowledge contracts, Python pure pipeline, API provenance validation and SQL publication | Hindi/English/emoji, headings/code, page boundaries, overlap/limits, deterministic reprocessing, constraint rollback, stale/deleted publication fences |

Limits applying to each issue: the code is reviewable implementation, not production
release approval. R2-specific behavior requires its opt-in test against a dedicated
bucket; full scanner signatures need operational freshness monitoring; legal
retention periods remain unapproved. No private content reaches an external model.

## D. Database changes

One additive, transactional migration:
`apps/api/prisma/migrations/20270109000000_knowledge_ingestion/migration.sql`.
No previous migration was rewritten; no existing application database was reset.

New entities: `KnowledgeScope`, `KnowledgeAccessGrant`, `KnowledgeDocument`,
`KnowledgeDocumentVersion`, `KnowledgeIngestionRun`, `KnowledgeChunk`.

Composite foreign keys constrain tenant/owner/meeting/grant relationships, active
version belongs to its document, and published run belongs to its content version.
Unique version numbers and request IDs support concurrent allocation/idempotency;
unique `(version, configHash)` prevents duplicate processing sets. Upload identity
and keys are immutable. Constraints bound lifecycle, format, size, hashes, upload
expiry, source text and retry attempts. Indexes follow scope/document listings,
version history, queue claims and cleanup. Six new RLS tables bring startup's
protected catalog to 41. Python receives no table or function grant. App/auth/
maintenance privileges remain separate. New owner functions are search-path fixed
and PUBLIC execution is revoked. Existing workspace reservations account for
knowledge bytes. Existing privacy export, deletion and hold mechanisms are extended.

## E. API changes

All business routes use verified registered sessions, current source authorization,
strict unknown-field rejection, same-origin mutation checks, no-store responses,
pagination/rate limits and safe envelopes. Exact method/route/permission inventory:
[knowledge API and authorization matrix](./knowledge.md#authorization-matrix-and-apis).
The existing account-deletion acceptance returns a safe RETENTION_HOLD conflict
for protected owner-private knowledge. The worker adds one internal, byte-bound
Ed25519-authenticated processing endpoint. Both OpenAPI sources and generated
TypeScript contracts are updated; response DTOs omit internal keys/checksums/leases.

## F. Architecture and consistency

The API owns all identities, ACLs, upload capabilities, domain state, database
writes and publication. Python owns deterministic bounded processing and accepts
only an authorized version identity/digest/bytes/configuration, never arbitrary
storage URLs/keys/paths. Existing S3 storage primitives and SDK are reused.
PostgreSQL quarantine/job insertion is one transaction, so no external queue
publication can fail after commit. Maintenance uses SKIP LOCKED, five-minute leases,
three bounded attempts and exponential backoff. API result validation and one SQL
publication transaction prevent partial chunks or stale execution from becoming
authoritative. Changed processing configuration creates a new run, not new content.

## G. Security review

The [20-threat control matrix](./knowledge.md#threat-model-and-residual-limits)
records implemented controls, tests and residual boundaries. Private knowledge
never inherits host/admin visibility. Revocation applies to original access,
history, extracted content, chunks and citations. An issued GET capability can
remain valid until its configured TTL (60 seconds default, 120 maximum). Malware,
scanner uncertainty and parser failure never become clean success. Snapshot bytes
cannot be changed by an upload capability. Source content is data, never executable
agent instructions. Deletion atomically clears derived text and cancels jobs;
object cleanup waits for capability expiry/grace and observes holds. Account
cleanup cannot complete before owner-private object cleanup. Minimal audit and
content-identity metadata remains; titles/filenames are scrubbed as documented.

Linux process limits and private-network deployment are required; they are not a
complete OS syscall sandbox. Antivirus does not prove safety. CI uses a real
engine with only a recognized safe EICAR signature, proving integration rather than
the quality/freshness of a production signature corpus. Moto cannot prove SigV4
signature enforcement. Account exports include bounded owner-private metadata and
published text, while original binaries use authorized document downloads.

## H. Actual verification

Commands were run with Bun 1.3.14, uv 0.13.10, Node 24.23.0 and Python 3.12.3.
Infrastructure checks used Moto 5.2.6, pgvector/PostgreSQL 17 and ClamAV 1.5.5.

| Command | Actual result |
| --- | --- |
| `git fetch origin`, compare current and `origin/main` | Matched `dbe510c` |
| `bun install --frozen-lockfile` | Passed; no dependency/lock changes needed for JavaScript |
| `bun run db:format`, `bun run db:generate`, `bun run db:validate` | Passed |
| `bun run db:migrate:deploy` twice | Passed on disposable test PostgreSQL; second deployment had no pending migrations |
| `bun run db:migrate:status` | Passed; 42 migrations, schema current |
| `bun run db:diff:check` | Passed; no difference detected |
| `bun run check` | Passed formatting, boundaries, lint, type checks, tests and affected builds; root test run included API 106, web 49, collaboration 8, contracts 16 and existing mobile contract 6 tests |
| `bun run --cwd apps/api test` after final contract test | 107 passed, zero failures |
| `bun run --cwd apps/api typecheck`, `build`, `lint` | Passed; final error-adapter correction checked again |
| `bun run db:test` | 21 passed, zero failures, zero skips, including 11 knowledge workflow tests and existing auth/workspace/membership/guest/meeting/collaboration/privacy regressions |
| Standalone `node --test apps/api/tests/database/knowledge.test.mjs` with real scanner port | 11 passed, zero failures/skips, including final malware-retry conflict and expired-intent rejection checks |
| `bun run storage:bootstrap`, `bun run storage:test` | Passed; 2 storage tests |
| `bun run --cwd packages/contracts lint`, `typecheck`, `test`, `generate:check` | Passed; 16 contract tests; generated files current |
| `uv sync --directory services/ai-worker --locked` | Passed |
| `uv run --directory services/ai-worker --locked ruff check .` | Passed |
| `uv run --directory services/ai-worker --locked ruff format --check .` | Passed |
| `uv run --directory services/ai-worker --locked pytest` | 70 passed; one existing Starlette per-request-cookie deprecation warning |
| `uv run --directory services/ai-worker --locked python scripts/export_openapi.py --check` | Passed |
| `uv run --directory services/ai-worker --locked python tests/wait_for_test_scanner.py` | Real engine accepted clean fixture and rejected safe EICAR fixture |
| `docker compose --env-file infra/.env -f infra/compose.yaml config --quiet` | Passed |
| `git diff --check` | Passed |

The initial database command failed because the pre-existing local volume's
password did not match its current environment. A separate disposable local test
container was used instead; the existing credentials/data were not changed. The
initial new error-path test exposed Prisma adapter SQLSTATE nesting; the mapper
was corrected and the affected tests rerun. Ordinary failures during development
were fixed, not disabled or ignored. Python has no configured static type-check
command; JavaScript dependency validation uses the committed Bun frozen install.
No native device build is part of this backend work.

`OBJECT_STORAGE_ALLOW_R2_SMOKE=1 bun run storage:smoke:r2` was **not run**: no
reviewed dedicated R2 test credentials were provided. Full-signature scanner
initialization/updates and production ingress/network sandbox policy were not
deployed or claimed verified.

To reproduce the local DB/storage commands without changing an existing volume,
a temporary `/tmp/vaartiva-knowledge-tests.env` selected the disposable test server
and Moto, and `KNOWLEDGE_TEST_SCANNER_PORT=55446` selected the real test engine.
The invocation preserved repository script names:

```sh
KNOWLEDGE_TEST_SCANNER_PORT=55446 node --env-file=/tmp/vaartiva-knowledge-tests.env \
  -e "process.exit(require('node:child_process').spawnSync('bun',['run','db:test'],{stdio:'inherit',env:process.env}).status ?? 1)"
```

The environment file contains only disposable local test credentials; none are
included here or committed. CI contains the repeatable PostgreSQL/Moto/real-engine
setup and runs the same repository targets. Existing web build generation changed
`next-env.d.ts` transiently; that unrelated generated-file change was restored.

## I. Configuration and local requirements

API: `KNOWLEDGE_MAX_BYTES`, `KNOWLEDGE_UPLOAD_TTL_SECONDS`,
`KNOWLEDGE_DOWNLOAD_TTL_SECONDS`, `KNOWLEDGE_TARGET_CHARS`, `KNOWLEDGE_MAX_CHARS`,
`KNOWLEDGE_OVERLAP_CHARS`.

Worker: `KNOWLEDGE_PROCESSING_ENABLED`, `KNOWLEDGE_MAX_BYTES`,
`KNOWLEDGE_SCANNER_HOST`, `KNOWLEDGE_SCANNER_PORT`,
`KNOWLEDGE_SCAN_TIMEOUT_SECONDS`, `KNOWLEDGE_PROCESS_TIMEOUT_SECONDS`.

Existing private object-storage, Ed25519 service-auth and restricted maintenance
configuration is reused. `knowledge:process --batch=1..50` is a bounded explicit
API maintenance command; deployment must schedule it. The optional existing
Compose `knowledge` profile adds a full-signature private scanner with persistent
updates, fixed limits and bounded resources. No resource is provisioned in R2.
Python adds only locked `pypdf` and `defusedxml` dependencies. See the
[operating instructions](./knowledge.md#local-setup-and-validation).

## J. Important changed files

- API: Prisma schema/migration, policy/catalog/config, app routes, existing file
  storage, privacy acceptance, `modules/knowledge/*`, maintenance script and focused tests.
- Worker: configuration and capability validation, pure pipeline, disposable child,
  internal endpoint, tests, safe scanner fixtures, pyproject and uv lock.
- Contracts: shared knowledge types/constants, both OpenAPI documents and generated types.
- Infrastructure/CI: optional scanner profile/config, real-engine CI setup and earlier uv setup.
- Documentation: knowledge operating/threat contract, this report, and linked architecture,
  service-auth/storage/RLS/database/worker/infrastructure guidance.

## K. Deferred scope

Embeddings, vector/hybrid search, RAG, model calls, AI summaries, OCR, external
knowledge connectors, public publishing, cross-tenant delegation, new frontend and
native work remain outside these issues. Future retrieval must separately enforce
current source access, AI purpose/consent/provider policy and human approvals.
Production legal retention periods, signature freshness monitoring, R2 compatibility
smoke and deployment/network policy are operational release gates, not implemented
retrieval features or implied sign-offs.

## L. Readiness

| Issue | Final status |
| --- | --- |
| VRT-086 | Complete |
| VRT-087 | Complete |
| VRT-088 | Complete |
| VRT-089 | Complete |
| VRT-090 | Complete |

The combined implementation is safe to submit for engineering/security review on
the recorded local evidence. Production release remains gated on the dedicated
R2 smoke, a running/updating full-signature scanner, scheduled maintenance,
production network controls and the existing privacy/release approvals. No
production readiness or release-gate approval is implied.

No commit, push, PR or deployment was performed. The code and evidence are left in
the shared working tree for review.
