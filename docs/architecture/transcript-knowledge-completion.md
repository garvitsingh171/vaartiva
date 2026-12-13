# Governed knowledge completion and operator runbook

This is the current completion addendum for VRT-095–100. It supersedes the
transcript gaps and current acceptance conclusions in the
[initial implementation report](./governed-knowledge-implementation-report.md).
The user explicitly kept native knowledge work deferred and approved secure
finalized-transcript ingestion, indexing, evidence and cleanup without a speech
to text producer. Native recovery documents and accepted ADRs remain unchanged.

## Delivered scope

| Issue | Backend and web behavior |
| --- | --- |
| VRT-095 | Existing governed library, uploads, history, sharing/publication capabilities, memory and cleanup views; authorized transcript documents also appear. Meeting detail adds finalized transcript revision selection and exact text preview. |
| VRT-096 | Disabled by default; operator-approved policy and positive retention limit, separate participant capture/indexing consent, host intent, producer authentication and short-lived effective-host grants. Finalized attributed segments enter the existing scanner pipeline. No media capture starts. |
| VRT-097 | Transcript evidence binds workspace, meeting, occurrence, media session, segment, immutable revision and existing exact source citation. Historical corrections remain resolvable while authorized and retained. Navigation opens the exact session/segment/revision. |
| VRT-098 | Transcript filtering uses existing authorized exact/lexical retrieval and evidence. Saved historical Yjs checkpoints acquire a hash-checked projection through bounded API maintenance. No interim speech or unsaved notes are searchable. |
| VRT-099 | Existing explicit personal/organization policy, approvals, provenance, expiry and current effective-user context remain enforced. Transcript indexing grants no memory permission. No automatic extraction or widening from meeting sources to personal/organization memory is permitted. |
| VRT-100 | Consent withdrawal, indexing disablement and changed operator policy immediately exclude transcript sources and fence pending work. Retention reconciliation reuses document tombstones, dependency revocation, holds, storage retries and verified deletion receipts. |

## Ownership and inspected sources

Inspected Git status/tree, root and web AGENTS, ADR-0001 native deferral and
ADR-0003 ownership, knowledge/authorization architecture, recording and
transcription consent, the initial governed implementation report, API database
and environment guidance, shared OpenAPI, and the installed Next.js client
directive guide. The preceding report records the broader product/privacy,
retention, recovery, architecture and prerequisite discovery.

Code reviewed and extended: API knowledge routes/services, shared source
retrieval/citation/ingestion/cleanup, session consent and role helpers, Prisma
schema/migrations, notes-history Yjs decoder, restricted maintenance command,
web meeting/library/discovery views, and focused existing test fixtures. There is
no new runtime/package, migration authority, transcription provider, database
client or queue. All business persistence stays in `apps/api`; Python keeps its
existing bounded scanner/parser role and receives no business DB credentials.

## Ingestion and security contract

`POST /workspaces/:workspaceId/knowledge/meetings/:meetingId/indexing/grant`
requires the current authenticated host/co-host and `{ "sessionId": "..." }`.
Its signed grant expires after 90 seconds and binds the user, active user session,
workspace, meeting, media session and current indexing revision. Service identity
alone cannot impersonate a user or manufacture their consent.

`POST /internal/transcripts/segments` additionally requires
`x-transcript-service-key` and `Authorization: Bearer <grant>`.
It accepts `{ "segments": [...] }` with these strict fields per segment:

```json
{
  "segmentKey": "UUID stable within the session",
  "revision": 1,
  "speakerMembershipId": "UUID of the registered contributor",
  "startedAt": "2026-12-13T10:00:00.000Z",
  "endedAt": "2026-12-13T10:00:01.000Z",
  "text": "Actual finalized text from the approved producer",
  "final": true
}
```

The example describes the contract; it is not production test data. Capture times
must be real and later than all required current consent decisions. Unknown keys,
interim text, controls, invalid identities/timestamps and stale grants fail closed.
A batch contains 1–16 segments, at most 8,000 UTF-8 bytes per segment and 32,000
bytes total; timestamps are exact millisecond UTC, with positive duration up to
30 minutes and at most five seconds of clock skew into the future. Each session
allows at most 1,000 logical segments, each with revisions 1–100; workspace storage
quota also applies. Internal ingress is limited to 30 batches/minute/session.

The API uses the existing immutable private object writer and durable ingestion
jobs. An accepted `202` means quarantined, not searchable. The existing scanner,
normalization, deterministic chunks and atomic publication must finish first.
Exact matching retries are idempotent. Changed content at the same revision,
older new revisions, changed speaker and changed correction timestamps conflict.
A batch commits each segment separately; on a partial failure, retry the same
stable keys/revisions rather than assigning fresh identities.

Both purposes must be granted under the current policy by every current registered
meeting roster contributor before the contribution. Any admitted guest, unknown
admission, inactive member or missing decision blocks processing. This is a
conservative whole-room rule; selective guest capture is not implemented. The
producer must separately enforce consent before capturing speech. The ingress
cannot establish whether an external microphone/producer actually stopped.

The processor rechecks authority before object access and before invoking the
existing worker. Atomic publication locks and rechecks the current policy,
session, consent and configuration revision; stale output cannot publish.
Roster/admission and consent mutations serialize with this session boundary.
Every read also checks current source authority, policy, retention and invalidation.
Regranting consent or enabling indexing does not restore invalidated segments.

Sources remain in a meeting knowledge scope. Generic document edits cannot change
transcript content; transcript publication is blocked pending separate disclosure
approval. Existing meeting embedding egress remains disabled. Indexing is not
recording, provider processing, AI listening or agent-memory approval. The web
labels its state as indexing permission and never claims capture is running.

Retention runs from the immutable contribution start time. Once expired or
invalidated, reads deny immediately. Bounded reconciliation tombstones unheld
sources and reuses existing storage cleanup with its capability grace period.
Holds preserve required bytes without granting ordinary access. Receipts report
online cleanup; they do not claim erasure from previously delivered downloads,
external provider systems or backups.

Historical saved notes are decoded from their actual immutable Yjs bytes with
SHA-256 verification, a 5 MiB input bound and the existing 100,000-character
preview bound. Only NULL projections can be filled, once; later overwrite is
rejected. Unsaved notes are outside this path.

## Manual deployment and activation

These steps require your deployment credentials, actual operator policy and a
real producer. They have not been performed against your application database or
any production environment.

1. Review and deploy the five forward migrations `20270114000000` through
   `20270118000000` with the migration owner. Use the existing protected secret
   environment for `MIGRATION_DATABASE_URL`, then run from the repository root:

   ```sh
   bun run db:migrate:status
   bun run db:migrate:deploy
   bun run db:generate
   bun run db:diff:check
   ```

   There are 51 migrations in this checkout. Deploy matching API/web/contracts;
   API startup requires all 60 protected tables and restricted runtime identities.
   Never replace applied SQL, reset existing data or use a table owner as the
   application/maintenance login. Keep your existing backup and recovery process.

2. Obtain an actual approved versioned notice, approval reference and explicit
   positive lifetime for each capability you intend to enable. A privileged
   operator must provision `knowledge_governance_policies` for the exact workspace.
   The database requires a version matching `APPROVED-[A-Za-z0-9._-]{1,90}`, a
   nonblank approval reference/notice, `transcript_max_age_seconds` when indexing
   is enabled, and `memory_max_age_seconds` when either memory capability is
   enabled. Leave unrelated capabilities false. No approval or retention value is
   seeded or inferred by this change. Material changes/re-enabling require a new
   approved version and renewed participant decisions.

3. Keep both `TRANSCRIPT_PRODUCER_KEY` and `TRANSCRIPT_GRANT_SECRET` unset until
   the trusted finalized-event integration is approved. To enable ingress, create
   two independent cryptographically random secrets of at least 32 bytes in your
   deployment secret manager. Share only the producer key with that producer;
   the grant signing secret stays exclusively in the API. Never put either in
   `NEXT_PUBLIC_*`, browser configuration, URLs or source control. Both values
   must be configured together and must differ. Restart the API after rotation.

4. Connect your actual consent-safe transcription producer. No producer, speech
   provider account, media subscription, billing or transcription service was
   fabricated or activated. Your trusted integration must deliver API-issued
   grants to the producer without forwarding the user's session cookie or API
   signing secret. Submit only finalized events to the internal endpoint over
   authenticated TLS/private ingress. Renew the 90-second grant after expiry or
   any indexing revision change; handle denial by stopping the affected capture
   and indexing path. Match exact session, roster speaker and timestamps. A new
   participant, withdrawal or policy change must also stop capture at the producer.

5. In the web meeting view, the host requests indexing and every required
   participant separately chooses transcription and indexing consent for this
   session/current policy. Joining, microphone permissions, attendance and a host
   request imply none of those grants. Admission of guests keeps this implementation
   blocked. Use the finalized transcript panel and exact evidence after scanning;
   corrections do not silently replace historical references. Disabling indexing
   asks for confirmation because it invalidates existing session transcript access.

6. Configure existing private object storage, the authenticated AI worker and a
   healthy production scanner using the existing deployment instructions. Arrange
   the existing restricted maintenance job regularly:

   ```sh
   bun run --cwd apps/api knowledge:process --batch=10
   ```

   Each invocation is bounded; repeat through your scheduler according to your
   retention/cleanup service target. It handles historical notes projection,
   transcript retention, memory expiry, existing publication/ingestion/storage
   cleanup and deletion-receipt reconciliation. SQL-only projection/retention
   maintenance can run without storage/worker configuration; content ingestion
   needs both, and object removal needs storage. Monitor retries, held operations,
   failed cleanup, pending jobs and storage absence verification. The command
   installs no scheduler. Test fixtures use an EICAR-only scanner; production must
   use maintained real malware signatures.

7. Before rollout, exercise real producer consent/capture start/stop, revocation,
   queue processing, exact evidence, expiry and deletion in staging. Perform your
   existing backup restore/deletion-replay drill and production storage/provider
   acceptance. Those operational validations cannot be inferred from local tests.
   Native implementation/device signing stays deferred as you requested.

## Verification

Final results are recorded below after the checks finish. Local integration uses
disposable PostgreSQL 17/pgvector, Moto storage and the actual existing Python
scanner/normalization path with a disposable ClamAV test scanner. No paid provider,
real participant transcript, deployed resource or application database is used.

| Check | Result |
| --- | --- |
| `bun run check` | Formatting, architecture boundaries, lint, type checking, 206 JS/TS tests and production builds pass. The five test runtimes actually executed (API 123, web 53, contracts 16, collaboration 8, existing mobile 6); no native toolchain ran. |
| `bun run --cwd packages/contracts generate:check` | Authored OpenAPI and generated TypeScript match. OpenAPI lint passes without warnings. |
| Full `db:test` on the disposable server | 50/50 pass, including existing ingestion, publication, authorization, RLS, memory, deletion, historical recovery and six transcript integration cases. |
| Focused transcript integration | 8/8 pass; includes two additional guest/policy cases added after the full run. Actual finalized HTTP ingress, scanner/normalization, lexical search, exact old/corrected evidence, occurrence mismatch, outsider denial, withdrawal during processing, source deletion during processing, disable before claim, real object absence and completed deletion receipt are exercised. |
| Historical notes integration | Real Yjs checkpoint backfill is hash checked, searchable, exact-resolvable and immutable. A malformed checkpoint is retained for recovery, emits `notes.projection.failed` and does not prevent transcript retention in the actual maintenance command. |
| Browser integration | Revision selection and changed evidence targets stay exact; an unavailable revision never falls back to latest. Transcript/source text is escaped, disablement requires confirmation, and the existing mobile-width accessibility fixture passes (color contrast excluded by its pre-existing test configuration). |
| Forward migration deploy, repeat deploy, schema diff | All 51 migrations apply to an empty disposable database; second deploy has no pending work; schema diff reports no difference. Existing migration files were not rewritten. |
| Existing AI worker | 88/88 pass; one existing Starlette cookie API deprecation warning. |
| Existing Moto storage integration | 2/2 pass after bootstrapping the dedicated test bucket. |

The full regression run found a document `INSERT ... RETURNING` visibility error
from a STABLE helper re-reading the new row. Keeping the existing row-local RLS
checks with the additional transcript gate corrected it; the full rerun passes.
Browser verification found and corrected the revision selector's accessible name;
subsequent checks also cover changed evidence targets without stale selection.
The initial storage run lacked its dedicated test bucket; the existing bootstrap
command resolved this setup failure. No failing checks are left unexplained.

Local verification does not establish speech recognition quality, real provider
capture/stop behavior, production transcript throughput, large-graph capacity,
manual screen-reader/theme approval, native device behavior, external erasure or
backup replay. These are rollout validations or the explicitly deferred native
scope. Indexing remains disabled until actual operator configuration and consent;
no production policy, provider or credentials were invented. Review malformed
historical checkpoints through the existing notes recovery process if the bounded
projection job reports failure; it never overwrites the immutable source.
