# Interactive meeting assistant — VRT-106/108/109/110/111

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
Tokyo LLM and Singapore TTS require explicit regional approval. No fallback exists.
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
Google REST adapters and lazy ADC have HTTP-only acceptance tests, but real Google
configuration remains blocked by the regional decision in ADR-0008. Enabled
production assistant startup is rejected; no real data has been processed.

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
