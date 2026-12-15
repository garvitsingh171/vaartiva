# Interactive assistant implementation report

Date: 15 December 2026. Scope: VRT-106, VRT-108, VRT-109, VRT-110, VRT-111.

## 1. Executive summary

Implemented a connected web/API/Python assistant: captions and transcript history,
canonical public AI presence, fenced dispatch/stop, incremental authorized text,
explicit voice requests, separate playback consent, and bounded LiveKit audio
publication. Production LLM/STT/TTS processing remains disabled. No real meeting
content, personal data, paid credentials or real-provider calls were used.

The remaining external-provider blocker is regional approval. Google provider and
replacement-selection approval has been received; the latest stable Flash and the
selected Chirp voices are unavailable at the requested Mumbai endpoints. Tokyo
LLM plus Singapore TTS was proposed for explicit approval. Real Google configuration
fails closed until that decision; no global endpoint or substitute region is used.
[ADR-0008](./adr/ADR-0008-conversational-providers.md) records official availability,
exact model/voice IDs, proposed endpoints, pricing and lifecycle.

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
| VRT-110 | Partially complete: external configuration blocked | Existing STT, neutral LLM/TTS interfaces, deterministic local adapters, Google REST/ADC boundaries, streaming text, usage/cost estimates and consent-fenced real audio publisher implemented and tested. Real Google configuration awaits approval of supported regions. |
| VRT-111 | Complete for implemented scope | Explicit public input, stable retry IDs, bounded durable history, incremental authorized snapshots, cancellation, evidence authorization, safe plain-text rendering and optional per-request speech choice. Real-provider answers remain unavailable while regional configuration is blocked. |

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
silence. Google adapters have HTTP-only acceptance tests; their constructors allow
only intercepted mock transports while regional configuration is blocked. Lazy
ADC support adds only the required `google-auth[requests]` dependency/lock entries.

The selected stable replacement is `gemini-3.8-flash`; proposed region is Tokyo.
The voices are `en-IN-Chirp3-HD-Aoede` and `hi-IN-Chirp3-HD-Aoede`; proposed TTS
region is Singapore. These regions are not configured for real calls. Official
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

1. Explicitly approve or reject **Tokyo `asia-northeast1` for Gemini 3.8 Flash**
   and **Singapore `asia-southeast1` for Chirp 3 HD**. India is unavailable for the
   selected combination. Region approval allows adapter configuration only.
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

Real Google regional configuration is blocked pending the decision above. Its
availability/pricing/lifecycle are verified documentation facts, not a successful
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
