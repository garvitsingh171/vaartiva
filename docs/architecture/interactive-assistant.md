# Interactive meeting assistant — VRT-106–116

## VRT-112–116 discovery and implementation plan

The starting tree was clean. Inspected root/web AGENTS, README, PRD, MVP scope,
release gates, all eight ADRs, authorization/RLS and trust boundaries, service
authentication, transcription and transcript-knowledge completion, interactive
assistant implementation/report, knowledge access, consent/retention/security
policies, SLOs, manifests, environment examples, CI, Prisma schema and migration
history. Code inspected: assistant routes/service/worker/voice, knowledge
retrieval/evidence, Python runtime/provider/media/Google adapters and tests,
database assistant/transcription fixtures, shared OpenAPI and web Ask controls.

Existing API-owned interactions and media-session SQL locks are authoritative;
Python owns execution/cleanup. Reuse the four-entry durable FIFO, per-session
generation/owner lease, evidence resolver, authenticated callbacks, cumulative
text snapshots and 500 ms speech permits. No new service or table is needed.
Host/co-host cancellation already exists; ordinary participants cancel only their
own requests. Native work and production provider activation remain deferred.

Missing capabilities: direct turn cancellation delivery, meaningful-progress
deadlines, structured context budgeting, stream progress metadata and multilingual
evaluation. Raw captures are private and transcript derivative publication is
explicitly blocked by the transcript-knowledge operating contract. Reading a
transcript does not authorize sending it to a public assistant. Until a separate
disclosure/processing policy is approved, context assembly must report transcript
context as restricted and must not retrieve those bytes. Automatic barge-in must
fail closed without a trusted eligible speaker signal and current authorization;
manual cancellation remains independent.

Acceptance and plan, independently:

| Issue | Acceptance boundary | Implementation and tests |
| --- | --- | --- |
| VRT-112 | Stable terminal states; stale generations cannot accept output; authorized cancellation cleans execution | Extend existing authenticated command path; test cancellation before startup, during inference/TTS/publication, duplicates and races |
| VRT-113 | Bounded deterministic context; no private/raw transcript disclosure | Extract API assembler, preserve evidence and report availability/budget; test bounds, duplicates, missing context and policy exclusion |
| VRT-115 | No indefinite work; safe failure/recovery and authoritative UI | Add meaningful-progress/overall deadlines and classified failures; test stalls, cleanup and reconnect snapshots |
| VRT-116 | Ordered bounded text/audio with honest publication semantics | Extend existing snapshots/progress; test duplicate/stale events, slow media and text-only degradation |
| VRT-114 | Reproducible multilingual scoring with honest data provenance | Versioned synthetic cases, provider-independent runner and human listening rubric; no real-provider claims |

Security-sensitive boundaries: API authorization and SQL CAS, exact service body
authentication, context audience eligibility, consent renewal, RTC publication and
browser replay. Risks: already transmitted audio cannot be recalled; cooperative
provider cancellation cannot guarantee upstream compute stops; API polling adds
delivery latency; real language/accent performance requires licensed consented
recordings and explicit provider approval. No new production SLO is introduced.

Baseline `bun run check` passed format/architecture/lint/typecheck, then failed web
browser fixtures and API health execution in the restricted environment. Worker
baseline and isolated database checks are tracked with final verification results.

## Audit and implementation plan

The starting tree was clean. Inspected root/web AGENTS, README, Bun/Turbo and
runtime manifests, Python configuration/lock, Prisma schema/migration inventory,
business/worker OpenAPI, transcription schemas, environment examples (not secrets),
Compose/Docker/CI and runtime tests. Product references: PRD/MVP scope; ADRs
0001–0007; architecture ownership, trust boundaries, contracts, authentication,
guest access, meeting management/recovery, knowledge/publication/evidence,
transcription pipeline and transcript knowledge completion; security controls;
AI consent, knowledge access, retention/deletion and cost policies. ADR-0005 is
proposed; accepted ADR-0001 still defers native work. ADR-0003 changes only the
database package location from ADR-0002.

Existing owners reused: meeting API authorization context and restricted Prisma
client; media-session locks and room mapping; consent ledger, verified tracks and
one-second STT leases; raw final/gap read API; knowledge publication and evidence
resolver; Ed25519 body-bound worker authentication; FastAPI lifecycle; official
LiveKit RTC transport; web room, consent controls and design tokens.

Gaps: STT discards interim results; no caption UI; raw capture has a bounded read
API but no web presentation. There is no public AI identity, conversational
provider, dispatcher or Ask interaction persistence. Knowledge retrieval currently
authorizes the requester, which alone cannot authorize public disclosure.

Approved implementation providers: existing Deepgram Nova-3 India STT, Google
Vertex Gemini Flash and Google Cloud TTS. Production processing stays disabled.
[ADR-0008](./adr/ADR-0008-conversational-providers.md) records the exact supported
replacement IDs, official pricing/lifecycle, and the Mumbai availability blockers.
Tokyo LLM and Singapore TTS configuration was explicitly approved on 15 December
2026. Real processing requires separate activation approval; no fallback exists.
Explicit development-only mock selection is supported; production rejects it.

Plan and ownership, in order:

1. Contracts and caption delivery: extend API-owned capture with expiring interim
   snapshots, preserving immutable finals and registered-role-only reads. Verify
   ordering, isolation, consent and partial/final reconciliation.
2. Canonical public AI identity: API-owned media-session generation and lease,
   explicit host policy gate, minimal LiveKit token. Verify impersonation and
   duplicate/stale ownership rejection.
3. Python dispatcher: authenticated FastAPI jobs with API ownership claims,
   explicit RTC connection, heartbeat and cleanup. Reuse the installed RTC SDK;
   LiveKit Agents is not installed and is not required for this explicit dispatch
   path. Verify local SDK signatures against official reference documentation.
4. Provider interfaces: reuse SpeechProvider; add narrow LLM/TTS protocols,
   bounded orchestration, deterministic injected test providers, disabled defaults.
5. Explicit interactions: durable API queue, cancellation and terminal fencing,
   public meeting publication context only, evidence and retention integration.
6. Web: local caption preference, bounded transcript pane with gaps/follow-live,
   verified AI presentation and separate public Ask interface.
7. Integrated security/concurrency/browser/regression checks, full diff review,
   actual results and remaining activation gates.

Baseline: root tests executed; API/contracts/collaboration passed, web browser and
socket fixtures were environment-blocked. Python initially could not write its uv
cache; retried with UV_CACHE_DIR under /tmp. Database tests initially hit sandbox
EPERM connecting to local PostgreSQL. These are recorded environment gates, not
passing evidence.

## Implemented behavior

### Captions and history

The existing SpeechProvider stream now delivers interim results through the same
fenced capture client. Deepgram segment IDs use a stream namespace and start
sample offset, independent of partial duration/text; revision increases within the
provider stream. Finals keep that ID. No second microphone/STT subscription exists.

`meeting_caption_partials` is an **UNLOGGED**, disposable snapshot table, not a
transcript projection. Interim ingress validates the current host grant, exact
stream token/request generation, track consent, approved policy and acknowledged
audio interval. It accepts at most four concurrent partials per stream and 8,000
bytes per result. Stale revisions cannot replace newer snapshots. Final IDs win
both in SQL and immediately in the UI while an interim refresh is in flight.
Snapshots expire from reads after three seconds. Subsequent writes, stream stop
and the existing `knowledge:process` maintenance command remove expired bytes;
a process/database crash may lose all interim snapshots. Expiry is not a promise
of physical erasure at precisely three seconds; schedule maintenance for idle/crash
cleanup. Finals/gaps retain the original capture policy and deletion controls.

The browser polls bounded authoritative reads every two seconds, without overlapping
requests. Older windows refresh every three seconds and still fetch the latest
caption finals. Each transcript/Ask history window contains at most 200 records;
“Load earlier” advances through older windows and “Return to latest” restores the
current window. API pages remain 50 records, keyed by exact creation timestamp
(including microseconds) and UUID. Display ordering uses spoken start time then UUID;
unknown-time gaps use creation time without fabricating a speech boundary. Times
are relative to the API-owned meeting start, with the existing worker-delivery
clock limitation disclosed. Newest snapshots replace removed/expired content.
Errors clear potentially unauthorized cached text and offer retry. Reconnect/focus
rehydrates state. No transcript or draft is written to browser storage.

Caption visibility is local state; it never calls a consent mutation. Existing
consent controls remain separate. Transient captions do not rerender the memoized
durable transcript pane. Follow-live stops when the reader scrolls back; new text
produces a return-to-live control. Only finalized captions enter the polite live
region. Generic gap labels reveal no person's private consent history.

### Identity and dispatch

The API owns one `meeting_ai_sessions` record per media session. Canonical identities
are `ai_<media-session-uuid>_<generation>`, issued only in API-signed LiveKit tokens
with fixed `PUBLIC_AI` metadata. Human/guest identities still use their existing
`r_`, `a_`, `g_` issuers; names/avatars/metadata never grant an AI badge. Registered
readers and admitted guests obtain canonical presence through authenticated API
routes; the grid/list badge also requires that exact identity in the RTC roster.
Presence-only responses give no transcript, knowledge or conversation access.

Host/co-host activation checks the current meeting lifecycle and operator-owned
public-AI policy. An activation request is not proof of connectivity. States are
ABSENT, REQUESTED, DISPATCHING, CONNECTED, PROCESSING, SPEAKING, STOPPING, STOPPED, FAILED/UNAVAILABLE.
REQUESTED expires after 15 seconds; owner leases expire after two seconds. Each
new recovery attempt advances the generation and dispatch ID under the existing
media-session row lock. Concurrent requests converge on one dispatch; concurrent
worker claims have one winner. Exact HTTP retries preserve dispatch/request IDs.
Expired or stopped owners cannot renew, complete work, or clean up a newer session.
A new explicit host attempt is required for recovery; no automatic redispatch or
unscheduled daemon is claimed.

FastAPI accepts only `assistant:manage` Ed25519 tokens bound to the exact bounded
job body. The job carries an independently scoped, 90-second effective-host
capability. Producer authentication plus that capability protect API callbacks;
ordinary connectivity/STT/indexing grants cannot substitute. Every heartbeat
revalidates the original host's active authentication session, role, meeting,
policy, room and generation. Renewed grants do not manufacture a different host.

The existing installed LiveKit RTC SDK is 1.3.0; LiveKit Agents is not installed.
This dispatcher uses the existing explicit API-to-FastAPI command pattern and the
installed RTC transport with `auto_subscribe=False`. It verifies actual room name,
local identity and connectivity after joining. Official [RTC room reference](https://docs.livekit.io/reference/python/livekit/rtc/room.html)
and [dispatch documentation](https://docs.livekit.io/agents/server/agent-dispatch/)
were consulted; no Agents API or SDK upgrade was introduced.

Current AI tokens expire for joining after 15 seconds and deny subscription,
publication, data publication, metadata updates, recording and hidden presence.
There is no camera, screen, recording or unrestricted audio capability. AI identities
cannot pass the existing human track authority schema, preventing feedback loops.
A connected idle socket is distinct from permission to process a question.
Production activation currently also requires a conversational provider, so
production presence is unavailable while that provider gate is closed.

### Explicit requests, public context and providers

Only an explicit authenticated Ask POST creates work. Ordinary meeting chat,
transcription and caption events never invoke a model. The API verifies current
registered meeting role and exact media-session mapping, validates a 2,000-character/
8,000-byte question, rate limits submissions, and persists an idempotent request.
There is one active request and at most four pending/active requests per meeting,
with at most 1,200 interactions per session. Full queues return 429; there is no
unbounded queue. Default worker capacity is four meetings, configurable from 1–8.
FIFO uses creation time/UUID. There is no overlapping AI speech.

The existing lexical retrieval and exact evidence resolver are reused with an
additional SQL predicate applied **before ranking/context construction**. Only
clean, current, explicitly published derivatives in the same meeting's MEETING
scope can enter public context. Private/granted-private/organization documents,
personal memory, raw captures, other meetings and unpublished material are excluded.
Organization membership and the requester's broader access cannot widen that set.
If admitted guests or admitted accounts without durable meeting roles are present,
knowledge context is empty because their existing policy gives no knowledge access.
There is no new private assistant or declassification path.

The context builder selects at most four exact source excerpts of at most 3,000
characters each. Application instructions are separate from untrusted question and
context data. No tools, actions, history, secrets or raw provider payloads are sent.
The API revalidates source references when attaching context, on each busy heartbeat,
at completion, and on history/evidence reads. Source deletion invalidates derived
responses; authorized holds preserve restricted bytes without making them readable.
An invalidation timestamp prevents source restoration from resurrecting deleted
answers. Completed/cancelled terminal processing states are preserved during
content invalidation. Generation completion and source deletion do not take source
and interaction locks in opposing order; current read checks are the disclosure
boundary. Knowledge revocation during generation cancels the provider on the next
successful heartbeat (400 ms polling plus bounded transport); lost renewal fences
the worker within its two-second lease. No zero-latency revocation guarantee is made.

LLM interfaces emit bounded ordered fragments. The worker publishes cumulative
snapshots through `/internal/assistant/partial`, with API-owned revision CAS,
prefix validation and current public source/evidence checks. Reads recheck sources.
The UI renders authorized snapshots while GENERATING and reconciles on completion;
this is incremental polling, not token-by-token SSE to the browser. Cancellation
and failure clear incomplete response text. Completed text remains available when
only speech fails. Plain text rendering escapes all HTML and active links.

The API owns QUEUED → GENERATING → COMPLETED/CANCELLED/FAILED, with optional
SPEAKING before COMPLETED. Four pending/active requests, one inference/speech task
per meeting, twelve invocations per minute and per-process meeting limits bound
work. Requests have stable idempotency IDs. Output is capped at 32,000 UTF-8 bytes,
1,024 fragments and a default 20-second generation timeout. Providers close on
completion, cancellation, timeout and ownership loss. Known input/output usage is
persisted; unknown usage stays null. Optional provider-bound versioned tariffs
produce estimated text cost, while requested speech characters are recorded
separately. Estimates do not claim to reconcile failed upstream billing.

`SpeechProvider` remains the only STT abstraction. Public AI does not subscribe to
human audio. TTS requires separate `AI_SPEECH` playback consent, a versioned
operator voice policy, host speech enablement, and an explicit per-question voice
choice. Host enablement never grants anyone's consent. Registered and admitted
guest participants decide only their own consent using the existing ledger's
revision/idempotency conventions; guest transcript/knowledge access stays denied.
All current eligible audience members must consent, conservatively including the
registered roster. Unknown/revoked identities in the authoritative RTC roster
block playback. The canonical transcription service is recognized without making
its audio a human source. New admission, revocation, source deletion, stop and
policy changes invalidate subsequent speech permits.

The API grants microphone-only publication to the canonical AI identity after
checking its current owner, generation, interaction and audience. Join tokens still
deny publication, subscription, data, camera and screen. A second audience check
after the RTC permission update prevents issuing a permit across a detected race.
Permits last 500 ms measured from before the worker request, are renewed during
playback and checked for every PCM chunk alongside the session lease. There is a
20 ms SDK audio queue and at most 30 seconds of 24 kHz mono s16le audio. This is a
bounded revocation interval, not an instantaneous recall of already delivered
sound. Cancellation clears queued frames, unpublishes the track, closes the TTS
session and revokes publication. Speech failure preserves completed text.
Speaking state requires server-observed microphone publication; initial speech
preparation remains distinct. Explicit host removal first fences business work,
then cancels the bound worker (including an in-flight connect) and waits for SDK participant removal before acknowledging STOPPED. A failed
removal leaves STOPPING and the UI offers retry. New dispatch is blocked while
removal is pending. Cleanup is bound to the old identity/generation and cannot
remove a replacement generation. Meeting termination also uses existing room
cleanup and the worker's lease/disconnect path.

`ASSISTANT_PROVIDER=mock` is an explicit development/test choice, never a fallback.
Mock text is deterministic; mock speech is clearly disclosed silence. Concrete
Google REST adapters and lazy ADC have HTTP-only acceptance tests. ADR-0008 now
permits Tokyo LLM and Singapore TTS configuration, with lazy factories that do not
load credentials or make requests while disabled. Real Google processing and
enabled production assistant startup are rejected; no real data has been processed.

### Retention, configuration and operations

Three new forward migrations add caption snapshots, public AI policy fields,
AI session ownership, interaction history, playback consent and speech/streaming state. No existing migration or data was
reset. Production policy defaults remain disabled and no approval/retention duration
is seeded. An operator must approve provider, model, region, costs, training/retention
terms, exact policy notice/version and interaction lifetime before a production
adapter and activation change can be reviewed. Host permission cannot supply any
participant's capture consent. The current text flow never uses captured speech.

The existing restricted `knowledge:process` maintenance command now also purges
expired interim snapshots and interactions. `AI_INTERACTION` holds block physical
purge. Expired/deleted-source responses are unreadable regardless of maintenance.
Account lifecycle changes stop requester work; account deletion and approved expiry
purge interactions through maintenance. Raw transcript retention is unchanged.
Schedule the existing maintenance and media-room cleanup commands externally;
merging this code does not install a scheduler or deploy schema changes.

Worker configuration is documented in `services/ai-worker/.env.example`; API
versioned tariff inputs are in `apps/api/.env.example`. Model, voice, language and
requested region are explicit environment values. These examples do not activate
production or override regional validation. Existing producer/grant secrets,
Ed25519 mounts, worker origin and LiveKit credentials are reused. Tests need no
real credentials. Local mock mode still requires the API's operator policy and
host dispatch; do not change a deployed environment to bypass activation gates.

Local verification uses Bun and uv, never paid keys. Start the existing local
PostgreSQL/Moto fixtures and safe ClamAV fixture described in CI; set local-only
Moto options and `KNOWLEDGE_TEST_SCANNER_PORT` for database processing regressions.
`bun run check`, `bun run db:test`, `uv run --locked pytest -q`,
`uv run --locked ruff check .`, `uv run --locked ruff format --check .`,
`uv run --locked python scripts/export_openapi.py --check`, and
`bun run --cwd packages/contracts generate:check` are the supported gates. In
restricted sandboxes the uv cache may need `UV_CACHE_DIR` under `/tmp`, and local
browser/socket/PostgreSQL tests require permitted localhost access. Tests using
`--no-sync` assume the existing locked virtual environment has already been installed.

## Sequence diagrams

```mermaid
sequenceDiagram
    participant STT as Existing STT stream
    participant API as API capture ingress
    participant DB as Private capture / disposable captions
    participant Web
    STT->>API: Same leased track; interim ID + revision
    API->>DB: Recheck consent, generation, interval; replace snapshot
    Web->>API: Authorized bounded caption/final reads
    API-->>Web: Current partials + separate immutable finals/gaps
    STT->>API: Final with same segment ID
    API->>DB: Persist final under existing capture gate
    Web->>Web: Final wins immediately; no repeated partial announcements
```

```mermaid
sequenceDiagram
    actor Host
    participant API
    participant DB
    participant Worker
    participant LK as LiveKit
    Host->>API: Explicit add AI + idempotency ID
    API->>DB: Lock media session; policy/role check; canonical generation
    API->>Worker: Body-bound service token + scoped host capability + RTC token
    Worker->>API: Exclusive generation/owner claim
    Worker->>LK: Join exact room without subscriptions/publication
    Worker->>API: Confirm connected; renew short ownership lease
    API-->>Host: Verified identity and actual lifecycle
    Host->>API: End/stop
    DB->>DB: Fence session and pending work
    Worker->>LK: Disconnect after authority loss
```

```mermaid
sequenceDiagram
    actor Participant
    participant Web
    participant API
    participant DB
    participant Worker
    participant LLM as Provider adapter
    Participant->>Web: Submit explicitly public question
    Web->>API: Exact session + stable request ID
    API->>DB: Authorize, bound queue, persist QUEUED
    Worker->>API: Claim next work under connected owner
    API->>DB: Retrieve only permitted publication context
    API-->>Worker: Bounded question/context + exact evidence
    Worker->>LLM: Separate application instructions and untrusted input
    LLM-->>Worker: Ordered fragments + usage
    Worker->>API: Buffered final response
    API->>DB: Reauthorize sources and commit COMPLETED
    Web->>API: Reconcile authorized history
    API-->>Web: Approved text + resolvable evidence
```

```mermaid
sequenceDiagram
    participant Web
    participant API
    participant Worker
    participant TTS
    participant RTC as LiveKit
    Web->>API: Own playback consent + explicit voice question
    API->>API: Check host policy, public audience and sources
    API-->>Worker: Fenced work with voiceRequested
    Worker->>API: Commit checked completed text
    API-->>Worker: Speak only if all playback conditions hold
    Worker->>API: Renew owner/request/audience-bound 500ms permit
    API->>RTC: Microphone-only publication permission
    Worker->>TTS: Bounded approved public response
    TTS-->>Worker: Validated PCM frames
    Worker->>RTC: Publish with per-frame permit checks
    Worker->>RTC: Drain on success; clear/unpublish on exit
    Worker->>API: Finish speech and revoke permission
    Note over API,TTS: Production and real regional Google calls remain blocked
```

```mermaid
sequenceDiagram
    actor Requester
    participant API
    participant DB
    participant Worker
    participant Provider
    Requester->>API: Cancel stable request ID
    API->>DB: Current requester/host check; commit CANCELLED
    Worker->>API: Busy heartbeat / completion
    API-->>Worker: Terminal request; current=false
    Worker->>Provider: Cancel and close
    Provider-->>API: Late result through fenced worker callback
    API->>DB: Terminal CAS rejects result
```

```mermaid
sequenceDiagram
    participant API
    participant SQL as Existing authorized retrieval
    participant Policy as Public audience predicate
    participant Worker
    API->>SQL: Same-meeting lexical query
    SQL->>Policy: Current published derivative + meeting scope + audience
    Policy-->>SQL: Exclude private, raw captures, memory, unpublished and incompatible audience
    SQL-->>API: Bounded public excerpts and exact evidence
    API->>Policy: Revalidate when attaching work
    API-->>Worker: Authorized context only
    Worker->>API: Busy heartbeats, checked snapshots and final completion
    API->>Policy: Revalidate sources before disclosure and on reads
```

Explicit stop uses STOPPING until server media removal is confirmed. On unexpected
worker loss, authority expires within its lease and RTC cleanup follows the
existing worker/session termination path. History marks orphaned pending work
unavailable before maintenance settles rows. Official-SDK/SFU synthetic audio acceptance is wired into CI and passed locally
against a checksum-verified LiveKit 1.13.10 release. This does not establish a
production latency/load SLO.

## VRT-112–116 operating addendum

This addendum supersedes the earlier lifecycle, transcript exclusion and whole-answer
speech descriptions where specified below. Ownership, native deferral, retention,
service authentication and production/provider activation gates remain unchanged.

### Canonical turns and cancellation

The existing interaction UUID is the immutable turn/correlation ID. Its media
session, generation, requester, canonical `ai_<session>_<generation>` identity,
creation/update timestamps, sources and failure code are API-owned. `state_version`
is a monotonically increasing bigint serialized as a decimal string. Three forward
migrations extend existing records/functions; there is no new table, broker or
worker authority. Migrations are deployed only through the API's Prisma workflow.

Legal state transitions are QUEUED → GENERATING → SPEAKING → COMPLETED, with
GENERATING → COMPLETED for text-only replies. QUEUED/GENERATING/SPEAKING can become
CANCELLED, FAILED or TIMED_OUT. A SQL trigger rejects other transitions and prevents
terminal resurrection. Context assembly is `executionStage=CONTEXT` within
GENERATING, followed by LLM. Audio progress is independent: committed segments can
be synthesized/published while the overall state remains GENERATING. Completion
requires all accepted work to settle; the client never decides completion.

All output callbacks use the existing effective-host capability, current worker
owner/generation and media-session lock. Cancellation commits under that same lock
before the API sends the body-hash-bound `assistant:manage` cancellation command.
The worker records the cancelled UUID before awaiting cleanup and fences every
provider/output boundary. Duplicate signals await the existing cleanup without
recancelling it. Direct delivery has a 2.5-second API deadline and a 2-second worker
cleanup deadline. Failure leaves the committed cancellation intact; heartbeat
reconciliation and 500 ms audio permits remain fallback bounds. Already transmitted
or heard audio cannot be retracted. The worker clears the SDK queue and unpublishes
its track; browser/transport buffers may remain briefly audible.

Requester and existing HOST/CO_HOST cancellation permissions are preserved.
Manual controls do not require barge-in or STT. The existing four-entry FIFO,
1,200-turn session bound and one active generation/speaker remain. Requests beyond
capacity are visibly rejected; retries of the same submission UUID are idempotent.
A deliberate response retry prepares the prior question for a fresh explicit Ask.
There are no automatic model retries or responses after interruption.

### Optional voice interruption

`ASSISTANT_BARGE_IN_ENABLED=false` is the independent API and worker default.
When both switches are enabled, the existing transcription subscriber observes
`active_speakers_changed` only for microphones already subscribed through current
capture permits. This creates no new subscriptions or STT processing; the public
AI remains unable to subscribe to human media. The pinned
[LiveKit 1.13.10 implementation](https://github.com/livekit/livekit/blob/v1.13.10/pkg/rtc/participant_signal.go#L130-L148)
scopes speaker updates to subscribers, which explains the unsuccessful earlier
probe on the unsubscribed AI participant.

The capture runtime intersects metadata with active, unfinished capture tasks,
current consent revisions and unexpired permits. It excludes AI/guest/unknown
identities and ambiguous or overlapping eligible microphones. Default sustained
activation is 0.8 seconds, with 1.5 seconds of silence to rearm a consumed burst.
Both settings are configurable and bounded; a burst produces at most one attempt.

The existing producer-key and capture-capability boundary accepts only track,
stream, lease and activity UUIDs. The API rechecks exact session/track/connection,
current capture consent, active provider lease, requester identity, generation and
AI speaking state. Only the requester's own track can interrupt their reply;
this adds no room moderation permission. Content-free activity receipts reuse the
audit ledger, including idle observations, so delayed replay cannot cancel a later
turn. A partial unique index, session lock, 120/minute rate limit and 1,200-receipt
session bound prevent duplicate/unbounded receipt writes. Manual cancellation is
independent of these limits.

Success commits CANCELLED with `failureCode=INTERRUPTED` before sending the existing
authenticated worker cancellation command. Heartbeat and short output permits
remain fallback fences. Optional relay failure does not terminate transcription or
relax capture authorization. Missing/expired signals, authority or consent fail
closed. This is duration filtering of SFU activity; real echo/noisy-room deployment
evaluation remains required before enabling the optional feature.

### Context assembly and privacy

`assistant-context.ts` receives authenticated API execution authority and combines
the explicit question, current-meeting approved published knowledge, and eligible
finalized indexed transcript excerpts under the separately approved
[PUBLIC_AI_CONTEXT policy](../privacy/ai-consent-policy.md#9-public-transcript-context-vrt-113).
It never reads raw capture text or provisional captions. Permission predicates run
before ranking and again on attachment, heartbeat, partial/final acceptance, speech
permits and history/evidence reads. Guests or unknown public recipients exclude
context they cannot read. Private notes, private grants, personal/organization
memory and other meetings are not sources for this public interaction.

Two recent eligible transcript candidates precede lexical relevance candidates;
remaining recent candidates fill the bounded candidate set. Exact evidence is
resolved before inclusion, versions are deduplicated, whole excerpts are bounded
at 3,000 code points and at most four items are selected. Final transcript items
retain speaker membership, segment/session/meeting/revision evidence and times;
legacy indexed sources have no language metadata, so language is honestly null.
Selected items are ordered chronologically. Continuity is NOT_ESTABLISHED: indexed
segments cannot prove a gap-free transcript, and missing speech is never invented.
ABSENT_OR_RESTRICTED avoids exposing forbidden source counts and permits general
questions with explicitly labeled general-knowledge answers.

Budget accounting is UTF8_BYTES_V1: one UTF-8 byte per estimated text token,
including escaped JSON/evidence metadata, plus 1,024 instruction and 512 serialization
tokens and 8,192 reserved output tokens (the worker's maximum configurable provider
output). Default total is 24,576, configurable from 18,432–32,768 through
`ASSISTANT_CONTEXT_TOKENS`. No exact provider tokenizer is installed. Whole items
are omitted when they do not fit; attribution is never spliced. Metadata reports
estimates, budget, omissions, availability, visibility and assembly duration.
`ASSISTANT_CONTEXT_TIMEOUT_MS` defaults to 1,000 (100–1,000); retrieval statements
are bounded and deadline checks stop subsequent assembly work. A transaction or
already executing database read cannot be instantly recalled, but late context
attachment still requires live turn authority. Tick HTTP allows 1.5 seconds within
the existing 2-second conservative lease. Other callbacks retain 500 ms deadlines.

System instructions remain separate from untrusted question, text, evidence and
attribution. Providers receive no tools or action permissions. Consent refusal is
purpose-specific: refusing speech/context does not erase independently indexed
transcripts. Context withdrawal and source deletion invalidate derived answers;
regrant/restoration cannot resurrect them. No new retention duration is approved.

### Streaming and recovery

The existing authenticated polling transport delivers full authorized snapshots,
not deltas. Snapshots add schemaVersion, meeting/session, identity, generation,
version, update timestamp, response revision, context metadata, segment offsets
and published-character progress. The turn UUID correlates callbacks and snapshots.
Clients reject cross-scope/old-generation updates, preserve terminal outcomes,
reconcile skipped versions from full snapshots and prioritize source redaction.
Missing rows clear the current history window. Reconnect fetches current authority;
no cancelled generation is replayed and no conversation enters browser storage.

LLM fragments remain ordered and bounded at 1,024 fragments/32,000 UTF-8 bytes.
Stable sentence punctuation (including Hindi danda), whitespace and a 1,000-code-point
maximum produce contiguous segments; decimal/version periods do not end a segment
without following whitespace. Each turn allows at most 64 segments. Offsets use
Unicode code points, with immutable sequence/start/end. SQL accepts exact duplicates,
rejects gaps/conflicts and fences stale/cancelled output. Exhausting a bound fails
the turn visibly rather than silently dropping meaningful text.

For voice requests, the worker commits text before synthesis, obtains a fresh
voice permit, awaits synthesis/publication, then resumes reading provider text.
Awaited flow control bounds unsent text to the existing provider fragment/response
limits, one TTS segment and one audio frame plus the existing 20 ms SDK queue.
No competing producer queues are introduced. Published progress requires completion
of the local output's drain and a current API observation of the microphone
publication. It does **not** prove particular-client playout or word timing. The UI
labels publication and lets displayed text lead audio without invented highlights.
TTS/media failure closes audio resources and continues valid text once, marking
audio FAILED/UNAVAILABLE. Completed text is not resynthesized on finalization.
Incomplete text is cleared on cancellation/failure; retained finalized text from
an interrupted final speech stage is explicitly marked cancelled.

Worker defaults: first token 5 seconds, token inactivity 5, active LLM generation
20, first audio 5, audio inactivity 3, each publication/drain 0.5, each synthesis
30 and overall worker turn 60. Configuration is bounded in Settings; the durable
API turn deadline is 90 seconds from acceptance (including queue wait). Provider
inactivity excludes deliberate downstream backpressure, while the outer turn
budget remains active. Heartbeats never reset meaningful-progress deadlines.
Timeouts persist TIMED_OUT with safe stage codes; provider rate limits, unavailable
and invalid responses have safe classifications. Audio failures preserve valid
text. Dispatch uses the existing 3-second command/15-second requested expiry.
Lost worker authority fails closed and requires an explicit host recovery attempt.

The UI distinguishes context preparation, thinking, responding, observed audio
publication, cancellation, interruption, completion, failure and timeout. An
in-flight cancellation is labeled as a requested operation; no local timer can
settle the turn. Failed/timed-out requests can prepare a fresh explicit retry,
while context restrictions require permission reconciliation. History and provider
capability errors remain visible and clear potentially unauthorized cached text.

Fixed-name process counters track active/started turns, accepted output timing,
stale rejections, cancellations/cleanup time, classified failures and audio
degradation. Durations are measured monotonically from worker execution start;
context assembly timing/budget and existing provider usage/cost metadata live on
the API interaction. First publication is server-observed, not client playout.
These are diagnostic sums/sample counts, not a deployed histogram backend or
production percentile/SLO evidence. Cancelled upstream usage may remain unknown.

### Multilingual evaluation

The worker contains a provider-independent EvaluationAdapter, deterministic runner
and `assistant-multilingual-v1.json`: 12 self-authored text cases covering Hindi,
Hinglish/Romanized Hindi, Indian-English target material, code switching, names,
acronyms, technical vocabulary, versions, dates, currency, ambiguity, interruptions
and simulated missing/noisy results. No real voice, confidential meeting or scraped
recording is included. Target accent/noise tags are not measurements of accents.

Run from `services/ai-worker`:

```bash
UV_CACHE_DIR=/tmp/vaartiva-uv uv run --locked --no-sync python -m app.assistant_evaluation \
  --dataset tests/fixtures/assistant-multilingual-v1.json --output /tmp/vaartiva-evaluation.json
```

The runner records dataset SHA/version, adapter/model/version, Python/OS,
normalization, per-case and aggregate raw/normalized WER/CER, technical/entity/
numeric/code-switch lexical preservation, missing-segment rate and available
attribution/latency. NFC + case folding + whitespace normalization preserves
punctuation, numbers, script and transliteration differences. Hindi/Romanized Hindi
are not silently equated; semantic equivalence requires separately reviewed
annotations. Error rates are micro-averaged by reference length. Output/evidence
constraint checks do not establish semantic accuracy or fluency.

Real-provider mode currently returns SKIPPED with exit code 2, without loading
credentials or making a call. Approved consented/licensed recordings, provider
activation and an injected approved adapter are prerequisites for real speech
measurements. Keep observations/results containing real content in approved private
storage rather than Git. Ordinary CI uses fixtures only; no accuracy release
threshold or SLA is invented.

Human review must score semantic grounding separately from language fluency, and
speech pronunciation/technical terms/numerals separately from intelligibility and
naturalness. Use independent bilingual listeners and record anonymized reviewer,
case/voice/model/configuration and rubric version. Proposed 1–5 anchors: 1 = meaning
or comprehension lost; 3 = understandable with noticeable errors; 5 = faithful and
easy to understand (naturalness also requires appropriate rhythm/prosody). Review
code switching and ambiguity explicitly; adjudicate disagreements and report
sample size/distribution. This is a proposed evaluation rubric, not an approved
production threshold. STT round-trip text similarity cannot score naturalness.

The real synthetic transcription RTC scenario now verifies a sustained eligible
speaker, one debounced interruption, no subscription to the denied microphone and
no remaining activity after cleanup. The public AI RTC scenario independently
verifies audio output and cleanup while retaining no subscription permission.
API/database tests cover capture capabilities, disabled switches, active leases,
requester ownership, consent withdrawal and idle/repeated activity replay. These
local results do not measure real-room echo/noise or provider speech quality.
The committed evaluation `.results.json` is synthetic scorer evidence. Adapters
can attach independently scored, versioned HumanReview dimensions; ordinary
fixtures supply no human review and establish no fluency/naturalness accuracy.
