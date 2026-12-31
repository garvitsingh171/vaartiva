# Interactive assistant implementation report

Date: 15 December 2026. Scope: VRT-106, VRT-108, VRT-109, VRT-110, VRT-111.

This report records the December 15 implementation. See the
[Deepgram and OpenAI migration](../audits/ai-provider-migration.md) for current
provider transports, configuration and verification.

## 1. Executive summary

Implemented a connected web/API/Python assistant: captions and transcript history,
canonical public AI presence, fenced dispatch/stop, incremental authorized text,
explicit voice requests, separate playback consent, and bounded LiveKit audio
publication. Production LLM/STT/TTS processing remains disabled. No real meeting
content, personal data, paid credentials or real-provider calls were used.

Tokyo LLM and Singapore TTS configuration has now been explicitly approved and
implemented; real processing and production remain disabled. Mumbai is unavailable
for the selected model/voices. [ADR-0008](./adr/ADR-0008-conversational-providers.md)
records the exact approved endpoints and activation boundary. Sections 1–24 record
the original VRT-106/108–111 increment; section 25 records the first VRT-112–116
checkpoint. **Section 26 supersedes their outstanding region/speaker-signal
blockers and gives the current verification and manual setup requirements.**

## 2. Repository audit findings

Inspected Git status/tree; root/web instructions and README; Bun/Turbo/runtime
manifests; Python configuration/lock; Prisma schema and migration history; existing
OpenAPI/event contracts; environment examples; Docker/Compose/CI/test infrastructure;
product scope, security/privacy/retention and cost documents; ADRs 0001–0007; and
existing auth, guest/admission, media, recovery, collaboration, knowledge,
publication, evidence, memory, consent and transcription code. The concrete audit
and phased plan are in the [operating contract](./interactive-assistant.md#audit-and-implementation-plan).
Current implementation also follows ADR-0008. No native feature work was activated.

## 3. Architecture and reused components

ADR-0003 preserves `apps/api` as the sole business persistence/Prisma owner. Existing
API authorization context, media-session locks, roster/admission identities,
consent ledger, capture leases, lexical retrieval/publication/evidence, retention,
service authentication and LiveKit SDKs are reused. Python has no business database
credentials and cannot choose identities, permissions, tenants or knowledge scopes.
The same STT stream supplies captions and finalized transcript persistence.

## 4. Issue completion status

| Issue | Status | Evidence and boundary |
| --- | --- | --- |
| VRT-106 | Complete | Fenced interim snapshots, final precedence, transcript windows/gaps, follow-live, replay, authorization and browser/accessibility tests. Production STT activation is separate. |
| VRT-108 | Complete for implemented scope | Signed canonical identity, fixed metadata, verified registered/guest presence, minimal join token, server-observed speaking state, generation fencing and live local SFU presence. |
| VRT-109 | Complete for implemented scope | Authenticated real dispatcher, exclusive short lease, bounded capacity, explicit recovery, authenticated stop including in-flight connection cancellation, shutdown and actual RTC cleanup. Deployment load/SLO testing remains an activation gate. |
| VRT-110 | Implemented; real processing disabled | Existing STT, neutral LLM/TTS interfaces, deterministic local adapters, Google REST/ADC boundaries, streaming text, usage/cost estimates and consent-fenced real audio publisher implemented and tested. Approved Tokyo/Singapore configuration is implemented; real processing requires separate activation. |
| VRT-111 | Complete for implemented scope | Explicit public input, stable retry IDs, bounded durable history, incremental authorized snapshots, cancellation, evidence authorization, safe plain-text rendering and optional per-request speech choice. Real-provider answers remain unavailable while activation is disabled. |

The combined real-provider rollout is **not complete or activated**. Voice-input
invocation remains explicitly deferred by the original request; AI never listens
for implicit questions or wake words.

## 5. Important files

- API meeting owner: `assistant.service.ts`, `assistant-worker.ts`,
  `assistant-voice.ts`, `assistant.routes.ts`; existing transcription routes,
  retrieval predicate and `config/env.ts`.
- Prisma: `apps/api/prisma/schema.prisma` and the three new migrations below.
- Web: `meeting-captions.tsx`, `meeting-assistant.tsx`, `ask-vaartiva.tsx`,
  `assistant-speech-consent.tsx`, `caption-state.ts`, existing media component.
- Python: `assistant_runtime.py`, `assistant_media.py`, `assistant_providers.py`,
  `assistant_google.py`, `assistant_mock.py`, routes/config/lifespan and existing
  STT/media/client adapters.
- Contracts: authored business OpenAPI, exported worker OpenAPI, generated TS.
- Evidence: API `assistant*.test.mjs`/`captions.test.mjs`, browser/reducer tests,
  Python assistant tests and `assistant_livekit_scenario.py` in CI.

## 6. Database schema and migrations

- `20270124000000_live_captions`: disposable UNLOGGED interim snapshots,
  revision CAS, expiry/final/stop cleanup and checked read/write functions.
- `20270125000000_public_meeting_ai`: disabled governance fields, canonical
  generation/dispatch owner, durable bounded interactions, public source checks,
  deletion invalidation, exact retention holds and maintenance.
- `20270126000000_ai_voice_and_lifecycle`: separate `AI_SPEECH` ledger purpose,
  disabled voice policy/session flags, voice choice/audio status, ordered response
  revisions, audience/owner guards, speaking/stop lifecycle and checked wrappers.

No applied historical migration was rewritten, no existing database was reset,
and no migration was deployed against application data. Only disposable test
schemas were migrated. New helper privileges are explicit; private wrapped
functions lose direct app execution. RLS and existing app-role restrictions remain.

## 7. Public API changes

Registered meeting routes add captions, assistant state/presence, interaction
history/submission/cancellation, and own speech-consent read/decision plus host
speech enablement. Optional `voiceRequested` defaults false. Presence and own
speech consent have separately authenticated guest routes; guests gain no transcript,
Ask history or knowledge access. Errors use existing sanitized envelopes,
no-store caching, origin checks and bounded per-actor rate limits.

## 8. Internal API changes

Worker `/internal/assistant/capabilities`, `/start`, `/stop` use the distinct
body-bound `assistant:manage` service capability. API `/internal/assistant/tick`,
`/partial`, `/complete`, `/voice` require producer authentication and a signed
current host/generation grant. Voice permits bind owner and interaction; stop
binds session, dispatch and generation. Existing capture adds interim ingress;
finalized ingress continues rejecting partial records.

## 9. Contracts and events

Strict OpenAPI schemas describe caption snapshots, lifecycle/history, optional
speech choice, speech consent, ordered text snapshots and worker stop. Worker
OpenAPI is exported from FastAPI and TS is generated through the existing scripts.
No competing event framework or unowned package was introduced. Browser delivery
uses bounded authoritative polling, including incremental text, rather than a new
public SSE transport.

## 10. Public AI identity

Only API-signed `ai_<media-session-uuid>_<generation>` identities receive verified
presentation. Names and arbitrary metadata cannot grant that badge. Fixed
`PUBLIC_AI` metadata and room mapping bind dispatch. Join tokens deny subscription,
publication, data, recording, hidden presence and metadata changes. Only an API
speech permit can grant microphone publication. Existing human track attribution
rejects AI audio, preventing STT feedback loops.

## 11. Dispatcher lifecycle

Host/co-host dispatch is explicit and policy-gated. REQUESTED is distinct from
RTC connection. One current owner token and two-second lease fence each generation;
new recovery advances generation. Per-process capacity and one active request per
meeting bound resources. Stop first fences business work, cancels/awaits the bound
worker including an in-flight join, then confirms SDK participant removal before
STOPPED. Failed cleanup stays STOPPING for retry and blocks replacement dispatch.
Old cleanup cannot remove a newer identity. Meeting end and ownership loss cancel
providers, queued audio and RTC/HTTP resources through the existing lifecycle.

## 12. Provider configuration status

Deepgram Nova-3 India remains the existing STT implementation; no duplicate STT
subscription was added. `LanguageModel`, `TextToSpeech` and `AudioOutput` isolate
provider payloads. Explicit development `mock` mode and injected test adapters need
no real credentials and cannot enable production processing. Mock audio is disclosed
silence. Google adapters have credential-free HTTP acceptance tests and approved
regional configuration. Lazy factories and ADC perform no credential/network I/O
while disabled. Real Google enabled startup remains rejected. The existing
`google-auth[requests]` dependency is reused without a dependency upgrade.

The selected stable replacement is `gemini-3.8-flash`; approved region is Tokyo.
The voices are `en-IN-Chirp3-HD-Aoede` and `hi-IN-Chirp3-HD-Aoede`; approved TTS
region is Singapore. Endpoint configuration does not activate real calls. Official
pricing/lifecycle and exact endpoints are in ADR-0008. No model alias follows future
releases, no automatic retries switch providers, and no preview model is selected.

## 13. Captions and transcripts

The existing capture stream emits interim revisions into expiring snapshots;
final IDs take precedence in SQL and immediately in the UI. Readers poll current
snapshots and immutable finalized/gap events, reconcile duplicates/revisions,
recover on focus/reconnect, and navigate bounded 200-record windows with 50-record
API pages. Generic gaps do not disclose another participant's consent. Visibility
is a local preference, independent of capture consent. Follow-live and screen-reader
announcements are covered by real browser/accessibility tests. No draft/transcript
is saved to browser storage.

## 14. Ask and speech interaction

Only explicit submission starts inference. The API selects at most four currently
published context excerpts; private memory and raw records are excluded. Ordered
cumulative text snapshots require generation ownership, revision CAS, prefix
validation and current source/evidence authorization. Browser snapshots remain
labeled generating until final completion. Cancellation/failure removes incomplete
text. Responses/citations render as escaped plain text.

A separate unchecked-by-default choice requests speech. Each eligible audience
member must separately consent under the current policy, and the host must enable
speech. Unknown/revoked RTC identities block it. The API rechecks audience around
microphone permission changes; 500 ms permits are checked for each audio chunk and
renewed during playback. The SDK queue is 20 ms and output is bounded to 30 seconds.
Playback drains on success and clears/unpublishes on cancellation/failure. TTS
failure preserves the approved completed text. Revocation cannot recall audio
already delivered; the documented bound includes the active permit/queue.

## 15–17. Authorization, privacy, concurrency and resources

Public publication permission is separate from the requester's private access.
Sources are checked before context attachment, incremental disclosure, heartbeat,
final commit and history/evidence reads. Deleted sources cannot be resurrected by
late callbacks. Holds preserve restricted bytes without restoring access. Tenant,
meeting and occurrence bindings are checked at their owning API boundary. A foreign
key never substitutes for authorization. Consent uses own-identity CAS/idempotency;
hosts cannot manufacture anyone else's choice.

Media-session row locks order competing dispatch/cancel/stop operations. Four
pending/active requests, twelve invocations/minute, per-worker meeting limits,
context/token/byte/audio/time bounds and terminal callback fencing constrain work.
No tool execution, automatic publication, personal-memory ingestion, autonomous
reasoning, calendar/email action or always-on listening was introduced. Operational
logs omit prompts, transcript/audio payloads, provider errors and credentials.

## 18–19. Tests, commands and results

Final verification commands/results are recorded below. Intermediate failures
were fixed: missing maintenance grant, invalid consent insert/audit fields,
contract placement/security names, schema drift, stale disclosure copy, and a
join/stop race. The first full database attempt had 83 passes/3 failures because
the real scanner was missing; an isolated official ClamAV 1.5.5 engine resolved
that dependency and the complete 86-test run passed. No tests were weakened or
removed to hide failures.

| Executed command/check | Result |
| --- | --- |
| `TURBO_FORCE=true bun run check` | Passed formatting, architecture boundaries, lint, type checks, tests and production builds, with cache bypass. API 130, web 60 including Chromium/axe, contracts 17, collaboration 8 and existing mobile contract checks 6. |
| CI-style local PostgreSQL/Moto settings plus `KNOWLEDGE_TEST_SCANNER_PORT=55446 bun run db:test` | Passed all 86 database/integration/regression tests with actual ClamAV 1.5.5 and synthetic signature/data. |
| Focused `node --test tests/database/assistant-voice.test.mjs tests/database/assistant.test.mjs tests/database/assistant-pipeline.test.mjs tests/database/captions.test.mjs` | Passed: guest consent, SDK permission calls, revision CAS, source/cancel fencing, failure text preservation, migration/schema diff and cross-runtime orchestration. |
| Worker `uv run --locked --no-sync pytest -q` | Passed all 180 tests, including stop during connect and before task entry. One existing Starlette cookie deprecation warning. |
| Worker `ruff check .`, `ruff format --check .`, OpenAPI export `--check` | Passed; no configured Python static type-check target exists. |
| Both Python LiveKit scenarios with local fixture URL and `PYTHONPATH=.:tests` | Passed against checksum-verified official LiveKit 1.13.10: selective transcription and real assistant microphone delivery, presence and cleanup. |
| `bun run --cwd packages/contracts generate:check`; Prisma validation/fresh schema comparison | Passed. |
| `bun install --frozen-lockfile --ignore-scripts --offline`; worker `uv lock --check --offline` | Passed. Bun lock unchanged; Python lock contains the required authentication dependencies only. |
| `git diff --check`, changed-path/native/credential-pattern review | Passed; no credential-pattern matches, actual `.env` changes or native feature changes. Generated Next.js environment references restored unchanged. |
| Real Google requests, paid calls, deployment load/SLO and provider-side retention/deletion | Not executed; regional approval and explicit activation remain blocked. |

The official SFU image download initially failed. A verified official release
binary provided the same 1.13.10 server locally; no real meeting service was used.
Local logs remain ignored under `.turbo/assistant-verification/`, not committed.

## 20. New environment variables

Worker: `ASSISTANT_ENABLED=false`, `ASSISTANT_PROVIDER=disabled`,
`ASSISTANT_VOICE_ENABLED=false`, API/LiveKit origins, meeting/timeout/output-token
limits, Google project/model/region and TTS voice/language/region. Examples explain
that requested Mumbai configuration is blocked. API optional tariff group:
`ASSISTANT_PRICE_PROVIDER_ID`, `ASSISTANT_PRICE_VERSION`,
`ASSISTANT_INPUT_MICRO_USD_PER_MILLION`, `ASSISTANT_OUTPUT_MICRO_USD_PER_MILLION`.
Existing producer/grant secrets and service signing keys are reused. No browser
public secret or actual `.env` file was changed.

## 21. Manual configuration requirements

1. **Done:** owner approved Tokyo `asia-northeast1` for Gemini 3.8 Flash and
   Singapore `asia-southeast1` for Chirp 3 HD configuration. India is unavailable
   for the selected combination. This approval does not activate real processing.
2. Review/apply pending forward migrations through the existing migration identity
   using `bun run db:migrate:deploy` against the intended environment. No reset or
   editing of applied files is required.
3. Provision GCP project/APIs/billing and least-privilege ADC/IAM through secret
   management after regional configuration is approved; never paste keys into chat
   or browser environment values. Recheck official availability, tariffs, lifecycle
   and service terms at that point.
4. Configure existing API/worker authentication and internal TLS origins, LiveKit,
   versioned workspace governance notice/approval/retention and reviewed tariffs.
   Schedule the existing knowledge maintenance and media cleanup commands.
5. Keep production flags disabled. A separate explicit activation approval and
   deployment-specific smoke/load/privacy/budget review are still required. Merely
   adding credentials, merging, migrating or granting playback consent does not
   authorize activation.

Local synthetic development uses explicit `mock` mode and local service/policy
fixtures; no paid key is needed. Mock voice is silent and clearly labeled.

## 22. Remaining blockers and limits

Real Google processing remains disabled pending separate activation. Regional
availability/pricing/lifecycle are documentation facts, not a successful
account-specific provider smoke test. No production end-to-end latency, scale,
billing reconciliation or provider-side deletion guarantee is claimed. API/browser
polling adds approximately two seconds of delivery delay; this is not a measured
SLO. Public text uses authorized cumulative snapshots, not browser token SSE.
Voice input UI is deferred by scope; optional voice output is implemented.

## 23. Acceptance evidence

| Acceptance boundary | Evidence |
| --- | --- |
| Caption revisions, duplicates, simultaneous speakers, final priority, gaps | Database caption test, existing STT regressions, reducer and real browser tests |
| Verified identity, impersonation rejection, minimal RTC grants | Signed-token assertions, registered/guest presence tests, local SFU identity |
| Duplicate dispatch, owner race, stale worker, stop during join | API database fencing plus Python dispatcher/stop lifecycle tests |
| Streaming/provider failures, normalized usage, cancellation/cleanup | HTTP-mocked Google tests and provider/orchestration tests |
| Public/private separation, deletion/revocation during inference | Real API/PostgreSQL/Python scenario and publication/evidence regressions |
| Playback consent, guest choice, new/unknown audience, no capture inference | Voice database test and browser consent scenario |
| Microphone permission and actual audio delivery/unpublish | Official server SDK permission test plus local official RTC/SFU acceptance |
| Ask submission, incremental text, cancellation, history, safe rendering | Real Chromium browser scenario with axe and cross-runtime pipeline |
| Retention/holds, migrations, authentication and preceding features | Fresh schema diff, focused hold/deletion tests and full 86-test regression run |
| Real paid provider and production operational readiness | Blocked / not executed; separate regional and activation approvals required |

## 24. Engineering quality

Each issue retains its runtime owner, focused tests and reviewable contracts.
Security boundaries compose through one API authorization/persistence model;
there is no second STT capture, provider SDK in business logic, speculative package,
unapproved region fallback or native activation. Local environment failures were
resolved using isolated real services, not by weakening assertions. Operational
activation and documentation verification are explicitly distinguished from tested
application behavior and from remaining account/deployment-specific evidence.

Final review: all pre-existing public API paths, schemas and security schemes were
compared semantically with HEAD and are unchanged. The final cancellation test
first reproduced retained incomplete text; an explicit terminal-state cleanup
trigger and read mask fixed it, and the full 86-test database suite passed afterward.
The final worker cleanup refinement was followed by the 180-test worker suite and
an additional focused API/Python integration rerun. Runtime source, contracts,
Prisma schema/migration, dependencies and the complete changed-path inventory were
reviewed. Temporary services created for verification were stopped after testing.


## 25. VRT-112–116 implementation review (15 December 2026)

**Historical checkpoint:** section 26 supersedes the partial VRT-112 status,
regional approval requirement, and verification counts in this section.

This incremental report supplements sections 1–24. Work is local on
`feat/vrt-112-116-realtime-ai`; no push, remote PR, merge, provider activation or
shared infrastructure/database change was performed. The tree was clean before
implementation. Discovery and independent acceptance boundaries are recorded in
[the operating contract](./interactive-assistant.md#vrt-112116-discovery-and-implementation-plan).

### Status and issue deliverables

| Issue | Classification | Delivered / remaining |
| --- | --- | --- |
| VRT-112 | Partially implemented | Canonical SQL transitions, authenticated direct cancellation, generation/output fencing, duplicate cleanup, role checks and controlled barge-in authorization/debounce are implemented and tested. The real SFU active-speaker probe did not demonstrate a usable signal; automatic barge-in remains disabled and its end-to-end activation is blocked. |
| VRT-113 | Implemented and verified | Dedicated public context assembler, separate approved-purpose policy and participant choice, finalized indexed transcript evidence/attribution, deterministic bounded selection, source rechecks and invalidation. Raw captures and provisional speech remain excluded. |
| VRT-114 | Implemented and verified | Versioned synthetic dataset, provider-independent runner, raw/normalized metrics, human-review dimensions/rubric, configuration/provenance and reproducible JSON results. Real STT, accents, semantic fluency and TTS listening performance are unverified. |
| VRT-115 | Implemented and verified | Meaningful-progress and overall deadlines, durable timeout/failure classification, authoritative status snapshots, accessible cancellation and explicit fresh-request retry/reconnect handling. |
| VRT-116 | Implemented and verified | Incremental committed text/sentence audio, contiguous idempotent segments, source/generation fences, bounded awaited backpressure, publication metadata and text-only recovery. Client playout/word timing remain unavailable. |

The owner explicitly approved designing the new public transcript purpose during
this task. That approval is not provider/region/production activation. Accepted
ADRs 0001–0008 and existing ownership, membership, guest, consent, human approval,
retention and audit boundaries are preserved. No new service, package, table,
provider, broker, authentication system, native feature or dependency upgrade was
introduced. Source documents inspected include root/web AGENTS; README; relevant
PRD/MVP/release/SLO sections; all ADRs; assistant, transcription, knowledge/evidence,
service-auth, RLS/trust documentation; security and privacy/retention policies;
environment examples, CI, contracts, schema/migration history and relevant tests.

### State, contracts and persistence

The API owns immutable interaction UUIDs, media-session generations and durable
outcomes; Python owns execution/cleanup. Media-session row locks serialize all
claims/cancellation/completion. Legal/illegal transitions and terminal stability
are enforced in SQL; final text cannot rewrite an accepted prefix. Context and
LLM stages are distinct from audio progress. Cancelling commits a terminal fence
before the body-bound private worker command; heartbeat and short media permits
provide fallback. Repeated cancellation cannot interrupt cleanup or clear a newer
task. The existing bounded FIFO remains the concurrency policy.

Full authorized history snapshots carry schema version, meeting/session, canonical
identity, generation, turn/version/update time, response revision, context metadata,
segment offsets and published-character progress. The existing polling transport
is reused. Worker cancellation/failure/barge-in/segment callbacks are scoped and
strictly validated. Source restrictions redact response, sources and context/stream
metadata; stale replay cannot resurrect a cancelled turn. Published audio progress
never claims client playback or word-level timing.

Three additive forward migrations (`20270127`, `20270128`, `20270129`) extend the
existing interaction/governance rows and checked functions. Historical migrations
were not edited. A populated pre-change assistant database preserved answers and
migration checksums, deployed the new history twice idempotently and matched the
Prisma schema. All applications were to disposable test databases. Existing
production/shared databases were not reset, migrated or inspected for secrets.

### Security and consent review

Public context is selected inside authorized tenant/meeting predicates and resolved
against existing exact evidence before dispatch. Private knowledge, private grants,
organization/personal memory, other sessions, raw captures and provisional captions
are excluded. Guests/unknown recipients block transcript disclosure. All roster
contributors need current PUBLIC_AI_CONTEXT, capture and indexing grants, and the
operator must explicitly approve the new policy/version. Contributions preceding
that consent are ineligible. Revocation invalidates derived AI responses; separate
speech/context refusal does not invalidate independently indexed transcripts.

Service authentication, audience-bound capabilities, requester identity, current
track/connection and consent checks remain server-owned. Barge-in is requester-only
and cannot grant moderation rights. No client active-speaker packet is accepted as
authorization. Model data is untrusted structured content, separate from system
instructions; no tools or side effects are granted. Logs contain fixed event names,
safe codes and durations, never raw speech, prompts or credentials.

### Evaluation and measured evidence

[Machine-readable fixture results](../../services/ai-worker/tests/fixtures/assistant-multilingual-v1.results.json)
record the dataset SHA/version, provider/model/version/configuration, Python/OS,
12 cases, per-case metrics and raw/normalized aggregates. The fixture deliberately
contains incorrect terms/version and one missing segment: 8/130 word errors,
normalized WER **0.061538**, normalized CER **0.045510**, raw CER **0.046740**, missing
segment rate **1/12**. These measure scorer behavior, not model quality. Hindi and
Romanized Hindi remain distinct; numeric/version errors are not normalized away.
Human semantic/fluency/pronunciation/intelligibility/naturalness scores remain
unmeasured unless a separately attributed rubric review is supplied.

Provider evaluation was explicitly attempted in safe offline mode: it returned
SKIPPED/exit 2 because approved activation and consented licensed speech are absent.
No credentials were loaded or external inference call made. Genuine accent/noise
and voice quality, provider cost reconciliation and production p50/p95 latency are
unmeasured. Process counters and monotonic timings are diagnostic infrastructure,
not production histogram/SLO evidence. No accuracy threshold or SLO was invented.

### Quality checks and scenarios

- `bun install --frozen-lockfile --ignore-scripts`: passed, no dependency changes.
- `uv sync --locked --offline`: passed against the existing worker environment.
- `bun run check`: passed format, architecture boundaries, lint, type checks,
  unit/browser/contracts/collaboration checks and API/web production builds. Test
  tasks actually executed; unchanged dependency/build targets may use Turbo cache.
- Complete database regression command with `node --test --test-concurrency=2
  tests/database/*.test.mjs`: **89/89 passed**, using disposable PostgreSQL,
  Moto and real ClamAV with the safe synthetic test signature. A subsequently added
  populated assistant upgrade passed separately. Final focused reruns passed all
  affected state/privacy/streaming/upgrade scenarios after review fixes.
- `uv run --locked --offline --no-sync pytest -q`: **199 passed**, one existing
  Starlette per-request-cookie deprecation warning; no Python type-check command
  is configured in this repository.
- Ruff lint/format, Prisma validate, generated TypeScript and FastAPI OpenAPI
  compatibility checks passed. Fresh and populated database tests include schema
  diff validation and migration checksum/idempotency checks.
- Official local LiveKit 1.13.10 + installed RTC SDK synthetic presence, audio
  delivery, queue/track cleanup: passed with automatic barge-in disabled.
- Opt-in active-speaker probe: **failed** to obtain a usable signal, including
  synthetic modulated audio/DTX-disabled attempts. Its explicit command is
  `ASSISTANT_REQUIRE_BARGE_SIGNAL=1 LIVEKIT_TRANSCRIPTION_TEST_URL=ws://127.0.0.1:56380
  PYTHONPATH=.:tests uv run --locked --no-sync python tests/assistant_livekit_scenario.py`.
  This is a barge-in activation gate, not a passing result or a production promise.

Scenario A passes authorized context → incremental text → segmented audio → final
state across Express/PostgreSQL/Python with deterministic providers/media, plus
independent real RTC output acceptance. B passes cancellation during generation,
TTS and publication, resource cleanup and safe subsequent turns. C passes first
progress/inactivity/overall deadlines and classified timeout recovery. D passes
private/public exclusions, guest restrictions, consent/source invalidation and
redaction. E passes multilingual fixture/context/stream preservation; real provider
speech/language performance is unverified. F passes TTS failure with one preserved
text answer and no hanging speech state.

Concurrency evidence includes competing claims, multiple cancellation requests,
late completion, stale owners, every state-transition pair, cancellation/completion
races, duplicated/out-of-order segments, pre-text segment rejection, prefix rewrite
rejection and cleanup barriers. Browser tests cover context/speech choices, pending
requests, authoritative statuses, cancellation, reconnect, safe text and accessibility.

The initial restricted root baseline passed format/lint/type checks but failed
browser/API socket fixtures. Sandboxed Python TestClient runs hung and were
terminated. Unrestricted local test execution resolved these environment failures.
Intermediate introduced failures (new environment expectations, regenerated
contracts and new status assertions) were fixed. Early integration attempts used
a stale API build/missing PYTHONPATH; rebuilt runs passed. The active-speaker probe
is the remaining observed functional verification blocker, not an environment pass.

### Configuration, limitations and merge assessment

New bounded worker deadline and barge-in settings, and API context budget/deadline,
are documented in the existing environment examples and operating addendum. Actual
`.env` secrets were not changed. Operators must review/deploy the additive migrations,
approve the purpose-specific notice/policy/retention and collect fresh consent.
Production providers remain disabled under ADR-0008; provider-region approval,
account/IAM/cost/privacy setup and separate activation remain outstanding.

Keep automatic barge-in disabled until the signal gate and real echo/noise tests
pass. The detector is duration-based and does not perform acoustic echo cancellation.
Requester media disconnection does not itself revoke durable membership; worker
media loss and actual account/role/consent changes are fenced by the established
leases. Already delivered audio may remain briefly buffered. No browser word timing
or per-client playback acknowledgment is available. No public/private scope is
widened as a recovery action.

The change is reviewable as a disabled-provider increment. It is **not ready to
close all five issues or enable production**: VRT-112's automatic interruption
source is unresolved. Disposable test services were stopped after verification. No remote PR was
created because pushing was expressly unauthorized. Review the operating contract, SQL/security tests and the remaining
activation gate before deciding merge scope.

### Changed-file inventory

See section 26 for the final changed-file inventory, including the capture relay
and approved regional configuration follow-up.

## 26. Follow-up closure and current handoff (15 December 2026)

The owner requested completion of partial implementation and explicitly approved
Tokyo LLM plus Singapore TTS configuration with production off. The SFU signal
blocker is resolved in code and local synthetic acceptance. No new manual decision
is needed for these configuration or interruption implementation changes.

| Issue | Current classification | Verification boundary |
| --- | --- | --- |
| VRT-112 | Implemented and verified | Durable turn controls, cancellation races, requester-only consent-fenced capture activity relay, real synthetic SFU signal/debounce and worker output cleanup. Optional automatic interruption stays off pending deployment echo/noise evaluation. |
| VRT-113 | Implemented and verified | Authorized finalized context, separate public-purpose consent, bounded selection/evidence, source invalidation and tenant/audience exclusion tests. Policy activation and participant consent remain operator actions. |
| VRT-114 | Implemented and verified | Reusable provider-independent scorer/runner, versioned multilingual fixtures, reproducible results and human-review rubric. Real provider/accent/TTS performance is unverified; opt-in mode safely skips without activation/data. |
| VRT-115 | Implemented and verified | Stage/overall deadlines, cleanup, durable failure/timeout status, accessible manual cancel, reconnect and explicit fresh-request recovery. |
| VRT-116 | Implemented and verified | Incremental prefix-preserving text, ordered sentence audio segments, generation/source fencing, bounded backpressure and text-only failure recovery. Publication progress is not client playout acknowledgment. |

### Root cause, ownership and review

LiveKit 1.13.10 sends speaker updates only to subscribers (or the speaker itself),
which explains the unsuccessful earlier probe on the public AI. Widening its media
permissions would violate the accepted design. The existing consented transcription
subscriber now observes metadata for its already permitted active microphone
subscriptions and relays only track/stream/lease/activity UUIDs. The API owns the
cancellation decision; the worker retains execution and cleanup ownership.

The new private capture route requires both existing producer authentication and
an exact capture grant. It rechecks current request revision, participant/track,
consent sequence, active provider lease and requester-owned AI speaking turn under
the media-session lock. API and worker switches independently default to false.
An additive fourth migration, `20270130000000_capture_barge_in`, reuses content-free
access audit receipts and a partial unique index to reject repeated activity,
including replay of an idle observation against a later turn. Receipts are bounded
at 1,200 per session and the ingress at 120/minute. The existing authenticated
cancel command runs after commit; heartbeat/output-permit fallback is preserved.
A relay delivery failure cannot stop transcription or relax capture permissions.
No extra subscriptions, audio processing, business tables or persistence owner
were introduced.

The review checked generation/terminal fences, one active AI speaker, post-cancel
output denial, lease cleanup, source/privacy rechecks, retry identities, bounded
buffers and provider restrictions against the existing API/SQL, Python and browser
tests. Already transmitted audio cannot be retracted. Real-room echo and overlapping
speech quality still need deployment testing. Configuration approval does not
waive provider activation, workspace approval or participant consent.

### Current verification evidence

- Full worker suite rerun after regional configuration: **209 passed**, one existing
  Starlette per-request-cookie deprecation warning. Ruff lint and format passed
  for all 55 Python files. The actual FastAPI OpenAPI export matches its contract.
- Final `bun run check`: **passed**. All five test tasks executed without cache
  (133 API tests, 62 web tests, 17 contract tests, 8 collaboration tests and 6
  existing mobile boundary tests; no native feature work). API/web lint and type
  checks executed, with unchanged dependencies cached. API production build
  executed successfully; web/collaboration builds used Turbo cache. Formatting
  and architecture checks passed. Final documentation formatting was checked
  separately after writing this handoff.
- Earlier follow-up disposable database regression: **90/90 passed**, including the
  capture relay, disabled gates, capabilities, wrong lease, consent withdrawal,
  requester ownership, idle/repeated activity replay, populated upgrade, migration
  checksums and schema diff. No historical migration was edited or shared database
  migrated.
- Earlier follow-up official LiveKit 1.13.10 synthetic capture scenario passed:
  one sustained eligible speaker produces one debounced interruption; denied
  microphone remains unsubscribed; cleanup removes activity. The separate public
  AI audio/cleanup scenario passed with no human subscription permission.
- Those database/RTC runs preceded the final Python-only regional configuration
  change and documentation edits. At final handoff the local Docker daemon socket
  is unavailable, preventing another database/RTC rerun or cleanup confirmation.
  This environment limit does not constitute a new passing result. Temporary
  follow-up container names, if they reappear when Docker starts, are
  `vaartiva-barge-livekit`, `vaartiva-barge-postgres`, `vaartiva-barge-moto`, and
  `vaartiva-barge-clamav`; stop only those task-owned containers after use.
- Google HTTP tests use intercepted synthetic responses. Configuring the approved
  endpoints performs no credential lookup or provider calls; real Google enabled
  startup and production processing remain rejected. No paid or real-data call
  was made.

The synthetic multilingual metrics in section 25 remain scorer validation, not
speech quality or production latency evidence. There is no configured Python type
checker, browser word timing or client playback acknowledgment to report.

### Manual setup and activation requirements

1. Review and deploy the **four** new forward migrations (`20270127`–`20270130`)
   through the existing migration identity only after selecting/authorizing the
   intended environment. Use the documented migration workflow; no reset is needed.
   Only disposable local databases were migrated in this task.
2. Provision the GCP project, enabled APIs, billing/budget and least-privilege
   ADC/IAM using secret management, together with existing API/worker signing,
   producer credentials, internal TLS origins and LiveKit configuration. Never
   paste credentials into chat or browser environment values. Tokyo/Singapore
   configuration is already approved; no repeat regional approval is required.
3. Approve the versioned workspace public-context notice, policy and retention
   configuration, then obtain each required participant's purpose-specific consent.
   Owner approval to design this policy is not consent on participants' behalf.
4. Supply consented/licensed real speech and independent bilingual listening
   reviews for real Hindi/Hinglish/accent/TTS measurements. Real provider tests
   require separate explicit activation and paid-test budget authorization. Keep
   real content/results in approved private storage.
5. Keep production STT/LLM/TTS and optional barge-in disabled until their existing
   deployment gates are met. Real Google startup is intentionally rejected even
   with credentials configured; a separately authorized activation change and
   account-specific smoke/load/privacy/cost validation are still required.

All five software deliverables are reviewable as a disabled-provider increment.
Real deployment and provider performance are outside the verified local scope.
Changes remain local and uncommitted; nothing was pushed, merged or published.

### Final changed-file inventory

**Business API and Prisma**

- `apps/api/.env.example`
- `apps/api/prisma/migrations/20270127000000_ai_turn_controls/migration.sql`
- `apps/api/prisma/migrations/20270128000000_ai_transcript_context/migration.sql`
- `apps/api/prisma/migrations/20270129000000_ai_stream_segments/migration.sql`
- `apps/api/prisma/migrations/20270130000000_capture_barge_in/migration.sql`
- `apps/api/prisma/schema.prisma`
- `apps/api/src/config/env.ts`
- `apps/api/src/modules/knowledge/knowledge-retrieval.ts`
- `apps/api/src/modules/meeting/assistant-context.ts`
- `apps/api/src/modules/meeting/assistant-worker.ts`
- `apps/api/src/modules/meeting/assistant.routes.ts`
- `apps/api/src/modules/meeting/assistant.service.ts`
- `apps/api/src/modules/meeting/transcription.routes.ts`
- `apps/api/tests/assistant-context.test.ts`
- `apps/api/tests/database/assistant-barge.test.mjs`
- `apps/api/tests/database/assistant-context.test.mjs`
- `apps/api/tests/database/assistant-pipeline.test.mjs`
- `apps/api/tests/database/assistant-turns.test.mjs`
- `apps/api/tests/database/assistant-upgrade.test.mjs`
- `apps/api/tests/env.test.ts`
- `apps/api/tests/transcription-contracts.test.ts`

**Web client**

- `apps/web/src/components/ask-vaartiva.tsx`
- `apps/web/src/components/assistant-speech-consent.tsx`
- `apps/web/src/lib/assistant-state.ts`
- `apps/web/tests/assistant-browser.node.mjs`
- `apps/web/tests/assistant-state.test.mjs`

**AI worker**

- `services/ai-worker/.env.example`
- `services/ai-worker/README.md`
- `services/ai-worker/app/assistant_barge_in.py`
- `services/ai-worker/app/assistant_evaluation.py`
- `services/ai-worker/app/assistant_google.py`
- `services/ai-worker/app/assistant_providers.py`
- `services/ai-worker/app/assistant_runtime.py`
- `services/ai-worker/app/assistant_segments.py`
- `services/ai-worker/app/config.py`
- `services/ai-worker/app/main.py`
- `services/ai-worker/app/routes/assistant.py`
- `services/ai-worker/app/security/service_auth.py`
- `services/ai-worker/app/transcription_client.py`
- `services/ai-worker/app/transcription_media.py`
- `services/ai-worker/app/transcription_runtime.py`
- `services/ai-worker/tests/assistant_livekit_scenario.py`
- `services/ai-worker/tests/assistant_scenario.py`
- `services/ai-worker/tests/fixtures/assistant-multilingual-v1.json`
- `services/ai-worker/tests/fixtures/assistant-multilingual-v1.results.json`
- `services/ai-worker/tests/test_assistant.py`
- `services/ai-worker/tests/test_assistant_evaluation.py`
- `services/ai-worker/tests/test_assistant_google.py`
- `services/ai-worker/tests/test_assistant_service.py`
- `services/ai-worker/tests/test_assistant_streaming.py`
- `services/ai-worker/tests/test_assistant_turns.py`
- `services/ai-worker/tests/test_contracts.py`
- `services/ai-worker/tests/test_transcription_client.py`
- `services/ai-worker/tests/test_transcription_runtime.py`
- `services/ai-worker/tests/transcription_livekit_scenario.py`

**Shared contracts**

- `packages/contracts/events/transcription.v1.schema.json`
- `packages/contracts/openapi/ai-worker.json`
- `packages/contracts/openapi/business-api.yaml`
- `packages/contracts/src/generated/ai-worker.ts`
- `packages/contracts/src/generated/business-api.ts`

**Documentation**

- `README.md`
- `docs/architecture/adr/ADR-0008-conversational-providers.md`
- `docs/architecture/interactive-assistant-report.md`
- `docs/architecture/interactive-assistant.md`
- `docs/privacy/ai-consent-policy.md`
