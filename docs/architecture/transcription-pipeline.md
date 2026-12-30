# Consent-driven transcription (VRT-101–105)

## Audit and implementation plan

Starting checkout: `7c2d1c5`, clean working tree. Inspected root/web AGENTS, root and
runtime manifests/Turbo, PRD/MVP scope, ADRs 0001–0007, database/schema and the full
migration inventory, meeting management/recovery, guest/admission/media identities,
service authentication, authorization/RLS, trust boundaries, knowledge architecture
and VRT-095–100 completion, consent/privacy/retention/security policies, OpenAPI and
event contracts, environment examples, CI and existing tests.

Reusable code: API transaction-local authorization and restricted Prisma pools,
`meeting_processing_consents`, media-session and connection ownership, API-issued
`r_`/`a_`/`g_` LiveKit identities, server SDK, consent/indexing services, authenticated
transcript ingress, knowledge scanner/immutable revisions/ACL/deletion, Python
service authentication and bounded processing, web meeting controls/design tokens.
The audit found no existing streaming speech provider. Native ADR-0005 remains proposed;
accepted ADR-0001 defers native feature UI and preserves its recovery path.

Ownership: `apps/api` owns consent, verified attribution, eligibility, processing
leases and transcript persistence; `services/ai-worker` owns transient media/provider
sessions; LiveKit transports media; `packages/contracts` owns exchanged schemas;
`apps/web` presents explicit decisions. Neither worker nor client receives database
credentials. Capture consent does not grant knowledge indexing or agent memory.

Implementation order and gates:

1. Extend the existing append-oriented ledger with previous state and optimistic
   revision checks; test idempotency, stale grants, concurrent updates and rollback.
2. Reconcile authoritative LiveKit publications against current session/admission
   and connection ownership; deny unknown, replaced and unsupported tracks.
3. Persist finalized capture/gap events with stream/consent provenance, bounded
   intervals, idempotency and approved retention; preserve separate knowledge gates.
4. Implement independent bounded Python streams, provider interface, eligibility
   freshness, cancellation and deterministic test media/providers. Do not choose or
   activate an unapproved speech vendor. The project owner subsequently approved
   implementation of the Deepgram Nova-3 India adapter, with production disabled.
5. Implement accessible web controls with authoritative hydration, explicit decline,
   confirmed revocation, retry and reconnect/tab synchronization. Native is deferred.
6. Exercise integrated lifecycle, concurrency and regression checks; inspect the
   complete diff and record actual results and remaining rollout gates here.

The conservative whole-room policy remains the default. Selective capture requires
an operator-approved policy/version explicitly permitting verified track exclusion;
no policy approval, provider, credentials or retention schedule will be invented.

## Implemented boundaries and disabled deployment state

Production STT remains disabled at the user's explicit direction pending activation
approval. The user approved adapter implementation for Deepgram Nova-3,
`wss://api.in.deepgram.com/v1/listen` (India/Hyderabad, AWS ap-south-2), multilingual
mode and mandatory `mip_opt_out=true`. This is the approved routing configuration,
not independent evidence of provider-side residency. The direct Python adapter
refuses alternate endpoints and redirects; diarization is disabled. Managed
deployment approvals and workspace enrollment follow the
[managed activation runbook](managed-transcription.md). FastAPI refuses
enabled startup without credentials and available media transport. The API UI reads the authenticated worker
capability before reporting provider availability; a saved host request is not
proof of active speech processing. Native feature UI remains deferred by ADR-0001;
ADR-0005 is still proposed; the user explicitly reaffirmed native deferral. No
mobile dependencies or restoration files change.

The existing knowledge transcript tables represent scanned/indexed document
projections. `meeting_transcript_events` instead stores private capture events:
requiring a knowledge document for every captured segment would implicitly grant
indexing. These events have no knowledge scope, chunks, embeddings, publication,
agent memory or automatic projection. Existing finalized knowledge ingress remains
separately gated by its host grant, whole-room capture/indexing consent and scanner.
The worker never receives an indexing grant.

## Consent lifecycle

The latest ledger event for session, subject and purpose is authoritative. Revision
strings preserve PostgreSQL bigint precision. UNKNOWN means no applicable grant;
GRANTED, DENIED and WITHDRAWN are persisted decisions. A policy change makes an
old grant ineffective and requires a newly observed revision and explicit decision.
Withdrawal from UNKNOWN/declined is rejected. Repeating a current identical
choice creates no transition. Retrying an original request ID returns its receipt;
its old grant cannot override a later withdrawal. Public responses reconcile the
current state, including after ambiguous network failures. Ledger and audit commit
in one transaction under the existing media-session lock. Guest decisions require
an active admitted guest session. Guests can consent to capture without gaining
transcript or knowledge retrieval. No client supplies another subject identity.

```mermaid
stateDiagram-v2
    [*] --> UNKNOWN
    UNKNOWN --> GRANTED: explicit decision + observed revision
    UNKNOWN --> DENIED: decline
    GRANTED --> WITHDRAWN: revoke + observed revision
    GRANTED --> DENIED: decline
    DENIED --> GRANTED: fresh explicit decision
    WITHDRAWN --> GRANTED: fresh explicit decision
    GRANTED --> UNKNOWN: policy superseded / different occurrence
```

Both registered and guest web participants see the control after verified meeting
association/admission and before connecting media, then during the call. Joining
and device permissions imply no processing consent. No acceptance is preselected.
The client hydrates from the API, refetches on reconnect/focus/visibility and a
2-second poll, and uses a content-free BroadcastChannel signal for other tabs.
Pending/error states retain the last confirmed decision. Failed consent retries
reuse the exact request ID/body; conflicts require authoritative reconciliation.
HTTP success is the confirmation boundary. The existing indexing UI reuses the
same accessible choice buttons and now submits the observed ledger revision.
Indexing status fetches the latest receipt for each purpose independently, so a
long history of transcription changes cannot hide the revision needed to revoke
indexing consent.

## Track attribution and eligibility

The API reserves a database observation sequence before asking LiveKit's server
SDK for its room snapshot. Only the latest reserved observation can commit. SDK
publication identity/SIDs, microphone source, type and mute state are reconciled
against current API admission, active account/membership, occurrence and connection
revision. Media tokens carry API-signed connection metadata and explicitly deny
participant metadata updates. Tokens issued before handoff cannot own the newer
connection. Client metadata, display names, diarization and active-speaker events
never authorize attribution. An ambiguous pair of microphone publications is denied.

A publication generation is `(media session, LiveKit participant SID, track SID)`.
Duplicate observations preserve its internal ID. Replacements/end/disconnect
retire the old mapping; an ended mapping is never resurrected by a delayed event.
Muted and unsupported sources are ineligible. Unknown snapshots expire after two
seconds. API checks current admission/connection and consent again for every lease
and final commit. A failed/slow LiveKit read eventually stops forwarding; no stale
cache can authorize indefinitely. Metadata retention is distinct from eligibility.

Operator policy adds capture permission, explicit provider ID and positive capture
retention seconds. The conservative whole-room rule remains default. Selective
exclusion is implemented only as an explicit, separately versioned operator review
flag; enabling it requires material-policy reapproval and renewed consent. No
selective policy is seeded. Synthetic tests explicitly install a synthetic policy.

```mermaid
sequenceDiagram
    actor P as Verified participant
    participant UI as Web
    participant API as Business API
    participant DB as PostgreSQL ledger/state
    participant LK as LiveKit
    participant W as Python worker
    participant STT as Approved provider interface
    P->>UI: Explicit grant/decline
    UI->>API: Own choice + observed revision + request ID
    API->>DB: Authorize, lock session, append transition + audit
    DB-->>API: Committed receipt
    API-->>UI: Authoritative current state
    API->>LK: Trusted room/publication snapshot
    API->>DB: Verify identity/connection/track generation
    W->>API: Claim eligible track with effective-host capability
    API->>DB: Current policy + consent; exclusive one-second stream lease
    API-->>W: Fenced lease and authoritative provenance
    W->>LK: Selectively subscribe to eligible microphone
    W->>API: Renew authorization; checkpoint accepted audio interval
    W->>STT: Eligible PCM frames after per-frame check
    STT-->>W: Partial/final result with stream-relative offsets
    W->>API: Stable finalized event ID + exact stream interval
    API->>DB: Recheck current authority and persist private event
    Note over DB: No automatic knowledge indexing or publication
```

## Worker lifecycle, concurrency and recovery

The provider protocol opens an independent stream, sends PCM, yields partial/final
results, finishes and closes. Deterministic providers exist only in tests. A
configured provider ID must match the approved lease. The transport adapter uses
`auto_subscribe=False` and explicit microphone subscriptions. The core rechecks its
monotonic deadline before queueing, before sending, and before final persistence.
One-second DB leases renew every 250 ms and measure validity from **before** each
request, conservatively including network latency. Lost authority/network closes
streams, discards queued frames and rejects stale callbacks. Provider operations
are timed/cancellable; adapters must honor cancellation and bounded result buffers.

There is one live database owner per track generation. Expired owners cannot renew
or delete a replacement owner's stream. Each restart uses a new stream ID and
consent revision. API-to-worker commands use the existing Ed25519 service JWT with
`transcription:manage` and SHA-256 binding of the exact body. Replays of the same
session request revision are idempotent; a newer command cancels the old supervisor
and an older command cannot replace it. Worker callbacks require the existing
producer key plus a separate 90-second capture JWT binding the actual active host
session, workspace, meeting, media session and request revision. JWT renewal
rechecks that original authority; service identity cannot invent a host or consent.

Limits: 12 streams/4 meetings per process by default, six streams per meeting,
20 ms PCM s16le mono 16 kHz frames, 200 ms core buffer (maximum 500 ms), bounded
provider/API timeouts, three controlled provider recovery attempts and ten-minute
stream lifetime. Audio conversion belongs to the official media SDK. Buffer loss,
backpressure or discontinuity ends the generation and records a gap. Recovery
requires fresh eligibility and never replays old audio. Ownership collisions back
off. Cancellation while claiming returns its capacity slot. Supervised task,
provider, iterator, subscription, HTTP and room resources close on termination.
A worker crash expires its authority; the API maintenance reaper records an unknown
WORKER_INTERRUPTED gap even if no replacement worker returns. Host retry is needed
for a crashed meeting supervisor; no durable background dispatcher is claimed.

## Revocation objective and limits

```mermaid
sequenceDiagram
    actor P as Participant
    participant API as Business API
    participant DB as Ledger and current eligibility
    participant W as Worker
    participant STT as Provider
    P->>API: Withdraw with observed consent revision
    API->>DB: Lock session, append withdrawal + audit atomically
    DB-->>P: Confirm current withdrawn state through API
    W->>API: Renew short authorization / persist result
    API->>DB: Read latest consent under session boundary
    API-->>W: Deny withdrawn or stale generation
    W->>W: Stop accepting/forwarding; clear buffer; fence callbacks
    W->>STT: Cancel/close stream
    W->>API: Content-free gap for the owned generation
    Note over API,W: Existing lease expires within one second even if renewal is lost
```

The engineering objective is no new provider sends later than one second after
withdrawal commits; tests verify monotonic expiry, slow responses and in-flight
cancellation. This is an enforced authorization budget, not a measured production
latency percentile. Track-observation uncertainty has a separate two-second bound
plus the remaining one-second worker lease. Audio already accepted by an external
processor cannot be recalled. Old callbacks cannot create new finalized events;
an exact retry may return the ID of an already persisted event without processing
new content. Historical capture follows its approved retention and explicit
host deletion; revocation is not a claim of retroactive external erasure. Existing
knowledge consent withdrawal continues its stricter source invalidation behavior.

## Timestamp, finalization and gap semantics

Capture events contain immutable stable event ID, verified track/identity relation,
stream and consent-sequence provenance, explicit spoken interval, text, optional
bounded language, optional provider confidence in [0,1], and server creation time. SQL ties events to the exact stream and
checkpointed forwarded-audio interval. Only `final: true` events enter storage.
Exact retries are idempotent; changed text at the same ID conflicts. Repeated text
with distinct IDs is valid. Out-of-order finals remain distinct; retrieval paginates
by creation time/ID and exposes spoken times independently.

The adapter's current timeline is UTC **worker delivery time** at the first eligible
frame plus PCM sample offsets, with millisecond precision. Retrieval explicitly
reports `timingBasis=WORKER_DELIVERY_PLUS_SAMPLES` and unknown
`timingUncertaintyMs=null`. It does not prove the
remote microphone's original capture wall time. Provider response time and database
insertion time are never substituted for speech time. The official SDK and local
SFU acceptance now pass, including actual selective subscription and PCM delivery;
remote capture-clock precision and deployment jitter/load remain rollout limits.
Drift, discontinuity, unverified
format and results outside the acknowledged audio interval are rejected. No raw
audio is intentionally persisted or put into business HTTP requests/logs.

GAP events carry controlled reasons and no text or arbitrary provider errors.
Known intervals must be bounded and within the meeting timeline. Both boundaries
may be NULL when interruption coverage cannot be established (crash/revocation/
provider failure); persistence time is not fabricated as a speech boundary. One
stream/reason is deduplicated and terminal gaps close only that owned stream.
Silence creates no per-frame gap. Client-originated events are capped at 1,200 per
session, with at most 1,200 stream generations and 1,000 verified publications;
server recovery/end gaps are separately bounded by those stream generations.
Each final is limited to 8,000 UTF-8 bytes. Maintenance purges expired/tombstoned
content while respecting exact holds; signed policy retention is snapshotted on
the stream so disabling a provider cannot strand its cleanup/gap evidence.

## APIs and shared contracts

| Capability | Operation |
| --- | --- |
| Own authoritative consent/status | `GET /meetings/:meetingId/transcription` and guest equivalent under `/guest` |
| Explicit participant decision | `POST .../transcription/consent` with media session, decision, policy version, expected revision, request ID |
| Host request/stop/retry | `PUT .../transcription` with session, expected request revision, requested flag |
| Private raw final/gap retrieval | `GET .../transcription/events?sessionId=...` with optional paired creation-time/ID cursor; registered meeting role only |
| Capture deletion | `DELETE .../transcription/events` with session; host/co-host, including after meeting end; returns PENDING |
| Trusted observation and stream operations | `POST /internal/transcripts/capture/tracks`, `/streams/claim`, `/streams/renew`, `/events`, `/grants/renew` |
| API-to-worker status/start | `GET /internal/transcription/capabilities`, `POST /internal/transcription/start` |

Authored business OpenAPI generates TypeScript clients; FastAPI generates its own
OpenAPI. `events/transcription.v1.schema.json` defines the strict control/event
payloads and shared fixtures. API contract tests assert exact agreement with
business OpenAPI; Python validates/round-trips the same lease and event fixtures.
This is the synchronization strategy for the typed Python boundary, not unrelated
hand-maintained domain models. Internal grant audiences separate capture/indexing.
Endpoint contracts specify auth, errors, scope, idempotency and bounds. No transcript
content or capability is emitted over BroadcastChannel or ordinary operational logs.

## Threat model and operations

| Threat | Control / remaining boundary |
| --- | --- |
| Forged consent / host substitution | Verified own principal, current occurrence, strict body, revision CAS, atomic append/audit |
| Forged identity / stale device | API-issued identity and non-editable connection metadata, trusted SDK observation, current connection revision/admission |
| Lost/replayed/late events | Monotonic observation reservation, exclusive leases, request/event IDs, current grant and consent revision checks |
| Cross-tenant transcript access | Restricted Prisma/RLS runtime and definer functions reauthorize exact meeting/session; guests never retrieve transcripts |
| Service impersonation / forged callbacks | Existing Ed25519 API JWT/body digest, separate capture audience, producer key + effective-host capability on callbacks |
| Revocation races / old provider results | One-second monotonic deadline and transaction-serialized final commit; raw queues discarded, no replay |
| Secret/content leakage | Tokens remain server-side and repr-hidden; constant operational errors, content-free metrics/logs, no audio API ingress |
| Memory / cost exhaustion | Stream/room/frame/queue/lifetime/retry/publication/event bounds; provider unavailable by default |
| Retention/holds | Approved positive lifetime snapshots, immediate expiry/tombstone read denial, existing maintenance role and exact holds |
| External provider retention | Unresolved approval gate; no promise of undoing already accepted external processing |

Counters are process-local and use fixed names for active sessions, frames,
partial/final results, queue high-water, retries, ownership denials and cleanup/gap
failures. Authenticated capabilities expose actual provider/transport availability
and active session count. Submitted/confirmed audio milliseconds and estimated
micro-USD are exposed only on authenticated capabilities. Set an approved contracted
micro-USD/minute rate to estimate cost; an unset rate is unknown, never free.
Submitted audio includes uncertain in-flight sends; actual invoices can include
other billable behavior. Existing durable stream intervals retain processing
provenance across process restart; counters themselves reset. Existing health remains unchanged. There is no new
Prometheus/tracing platform or claim of fleet-wide metrics. Replica-scale pricing,
provider retention/cancellation evidence, real transport buffering/capture timing,
load/clock-skew tests and deployment SLO measurement remain rollout work.

## Local verification and manual activation gates

Use the repository's Bun and uv commands. API `db:test` requires its existing local
`TEST_DATABASE_URL` ending `_test`, restricted role provisioning, Moto and the
synthetic ClamAV fixture described by CI. It creates/drops only random disposable
databases. The new Python scenario is invoked by `transcription-pipeline.test.mjs`
and needs no paid provider. `transcription-upgrade.test.mjs` deploys the original 51
migrations into a disposable schema, seeds prior consent/indexing state, applies
all five new migrations, checks immutable history/backfill/defaults and schema diff.

```sh
bun run check
bun run db:validate
bun run db:test
bun run --cwd packages/contracts generate:check
cd services/ai-worker
uv sync --locked
uv run --locked ruff check .
uv run --locked ruff format --check .
uv run --locked python scripts/export_openapi.py --check
uv run --locked pytest
PYTHONPATH=.:tests LIVEKIT_TRANSCRIPTION_TEST_URL=ws://127.0.0.1:56380 uv run --locked python tests/transcription_livekit_scenario.py
```

The final command requires the synthetic SFU fixture and localhost ports from
`services/ai-worker/tests/fixtures/livekit-transcription.yaml`; its exact lifecycle
is in the CI workflow. Normal pytest uses deterministic provider mocks and local
TLS peers, without paid credentials or external provider network calls.

Keep `TRANSCRIPTION_ENABLED=false`. The provider-independent protocol now has a
concrete direct Deepgram adapter: Nova-3, `language=multi`, `mip_opt_out=true`, mono
linear16/16kHz and `diarize=false`. English/Hindi/Hinglish are multilingual acceptance
samples, not different participant identities. Interim results remain transient;
`is_final` controls finalized segments, independent of speech endpoint detection.
Final confidence/offsets follow the existing capture path. Duplicate final offsets
within one provider stream retain their event ID. Unknown/invalid provider payloads
fail closed without logging their contents. Idle streams send content-free
KeepAlive; normal EOF sends CloseStream and consumes final results. Revocation
aborts buffered socket writes. Recovery is bounded by the existing track supervisor
and never replays excluded audio.

The official LiveKit SDK and WebSocket client are now installed and locked with uv;
existing dependency versions did not change. Synthetic unit tests, actual local
TLS/WebSocket peers and the actual SDK/local-SFU scenario pass without credentials
or paid requests. CI includes that SFU scenario. Runtime SDK diagnostics are
sanitized because raw warnings can contain ICE credentials. Python/WebSocket queue
bounds are configured; SDK/native behavior under sustained load and process stalls
still needs deployment acceptance and is not inferred from a single local run.

Before production activation, obtain the owner's explicit authorization, validate
the Deepgram account's India residency/endpoint access, Nova-3 multilingual behavior,
improvement opt-out and retention/cancellation terms with synthetic samples. No
credential is required to implement or run the automated mocks. Provision an actual versioned operator policy/notice, approval reference,
provider ID, positive retention and any separately reviewed selective exclusion.
No approval row is seeded. Configure existing API LiveKit, producer/grant secrets,
API-to-worker signing keys and worker verification keys. Worker-only settings are
listed in its `.env.example`; production callback origins require HTTPS/WSS. Set
explicit stream/room/timeout/buffer/retry limits. Never put these credentials in
public web/native configuration. Host intent and every required participant's
fresh consent still apply. The
[local Deepgram operator runbook](../../infra/README.md#local-deepgram-transcription-test)
provides a deployment-only command for one reviewed synthetic meeting and its
two-person roster. Its approval does not cover production, indexing, transcript
context or spoken AI. Schedule the existing bounded `knowledge:process`
maintenance command for transcript retention.

In the web, verify admitted pre-connect and in-call grant/decline/revoke, server
confirmation, failed-revocation retry, reload/tab/reconnect synchronization, and
host blocked status with the provider disabled. Use separate existing indexing
controls only for explicitly authorized finalized knowledge sources. Test historical
capture read/deletion and holds, then the complete three-participant synthetic
scenario before any real-media rollout. Native restored-app UI/device integration
remains deferred at the user's explicit direction and is excluded from the current
web/API/worker completion scope.

A later, shorter approved capture retention limit also clamps existing events and
stream lifetimes; it cannot extend their original expiry. Holds still preserve
required bytes while ordinary reads remain denied at expiry/tombstone. Public
status/read/decision/request/deletion and internal snapshot/claim/renew/event
operations have bounded persistent rate limits. Capacity exhaustion returns an
explicit limit response, and worker persistence retries only transient failures.

Stream claims, renewals and final commits additionally fence the host's request
revision inside their database transaction. A concurrent stop/re-enable cannot
revive an old processing generation even if a prior HTTP grant check succeeded.
Status resolves exactly one canonical media-credential context rather than
choosing an arbitrary recurring occurrence. Retrieval cursors preserve PostgreSQL
microseconds as strings; speech intervals remain millisecond UTC. Old media tokens
without signed connection metadata require refresh/rejoin before attribution.

## Current capture diagnostics

A registered requester with current meeting access can receive a bounded activity
code for the requested session and revision. Express obtains the code with a
signed service claim and returns only the allowed state. A guest, another session
or an older revision cannot inspect worker diagnostics for that capture.
Missing confirmation, retry exhaustion, absent eligible tracks, quota, provider
denial, rate limit, billing and connectivity have separate UI states. Live and
historical reads have independent deadlines. The transcript filter applies to
authorized loaded pages only. Review the [managed deployment procedure](managed-transcription.md)
before attributing a disabled capture to a missing provider key.
