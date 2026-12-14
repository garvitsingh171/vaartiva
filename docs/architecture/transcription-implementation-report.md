# VRT-101–105 implementation report

Verification date: **2026-12-14** (Asia/Kolkata). Starting checkout: `7c2d1c5`.
The changes are in the local working tree; no production migration or deployment
was performed. See the [operating contract](./transcription-pipeline.md) for
sequence/state diagrams, endpoint details, threat model and activation gates.

## 1. Executive summary

Implemented one API-owned consent/attribution/persistence workflow connected to
bounded Python speech sessions and accessible web controls. Deterministic media
and provider tests exercise the actual Express/PostgreSQL/Python boundary without
a paid account. Capture is separate from knowledge indexing.

The user clarified the active scope: **complete web/API/worker implementation;
keep native UI deferred**. Deepgram Nova-3 India is approved for adapter
implementation only. Production STT stays disabled until explicit activation
authorization. The concrete adapter, confidence persistence, cost/usage reporting,
official SDK/local-SFU acceptance and local TLS/WebSocket tests are implemented.
No paid provider call or production credential is required for this verification.
Production rollout gates below remain separate from implementation completion.

## 2. Repository findings and architectural decisions

Inspected root/web AGENTS, README, runtime manifests, Bun/Turbo configuration,
`docs/PRD.md` and MVP scope, ADRs 0001–0007, database schema/migration inventory,
authorization/RLS, meeting/admission/guest/media/recovery code, service auth,
knowledge implementations and VRT-095–100 completion, privacy/consent/retention,
security/trust boundaries, OpenAPI/events, environment examples and CI/test setup.
The audit and phased implementation plan are recorded in the operating contract.

Reused the existing consent ledger, restricted Prisma/transaction authorization,
API-issued media identities and connection revisions, LiveKit server SDK, service
JWT signing, transcript producer/grant secrets, web controls/design tokens, and
privacy maintenance. There was no existing streaming speech provider to connect.

ADR-0003 keeps all Prisma and durable business authorization in `apps/api`; it
supersedes only ADR-0002's old package location. Python never gets database
credentials. Accepted ADR-0001 still defers native feature development; the
presence of `apps/mobile` does not accept proposed ADR-0005. Recovery documents and
native dependencies are unchanged. No new package, domain module or infrastructure
service was introduced.

## 3. Issue-by-issue status

| Issue | Status | Delivered evidence / remaining boundary |
| --- | --- | --- |
| VRT-101 | **Complete for approved web scope** | Admitted pre-connect/in-call decisions, hydration, retries, reconnect/tab sync, responsive/keyboard/Axe tests pass. Native UI is **Deferred** by the user's explicit scope decision. |
| VRT-102 | **Complete** | Existing ledger extended with guest subjects, previous state, revision CAS, atomic audit, exact retries and current per-track filtering; consent/concurrency/rollback tests pass. |
| VRT-103 | **Complete** | Trusted SDK publications resolve through canonical admission and signed connection generation; spoofing/replacement/handoff/guest/occurrence tests pass. Actual local SFU/SDK selective subscription also passes. |
| VRT-104 | **Complete for approved implementation scope** | Concrete Deepgram Nova-3 multilingual India adapter, mandatory opt-out, no redirects/fallback, bounded streams, cancellation/recovery, usage/cost and local TLS/SDK tests pass. Production activation is intentionally disabled. |
| VRT-105 | **Complete** | Authorized finalized/gap/confidence persistence, idempotency, ordering, scope, deletion, retention and migration tests pass. Timestamp provenance explicitly identifies delivery/sample time and unknown original-capture uncertainty. |

“Complete” above describes implemented and tested issue logic, not permission to
enable production capture or certify original remote capture-clock accuracy. The
original native-inclusive production definition of done is not claimed; native is
excluded from the clarified active scope and activation is expressly unauthorized.

## 4. Important files created and modified

| Owner | Main files |
| --- | --- |
| API | `src/modules/meeting/transcription.service.ts`, `transcription-grant.ts`, `transcription-worker.ts`, `transcription.routes.ts`, `transcription-persistence.ts`; existing media/token, knowledge-consent, app registration and privacy-maintenance code |
| Database | `apps/api/prisma/schema.prisma`, five new migrations below, restricted-runtime verification |
| Python | `app/transcription.py`, `transcription_deepgram.py`, `transcription_client.py`, `transcription_media.py`, `transcription_runtime.py`, `routes/transcription.py`; settings, lifespan and existing service authentication |
| Web | `transcription-consent.tsx`, meeting-media integration, shared consent choice presentation in indexing controls, focused responsive CSS |
| Contracts | Both OpenAPI documents/generated TypeScript, transcription v1 JSON Schema and three shared synthetic fixtures |
| Tests | API consent/attribution/persistence/contracts; database consent/attribution/transcription/upgrade/pipeline fixtures; worker core/client/runtime/service/contracts; web SSR/browser controls |
| Documentation | Operating contract, this report, root/runtime READMEs, API database guide, contract/service-auth and privacy/retention extensions |

Paths in the first and fourth rows are relative to their owning application's
source directory. Generated clients follow the existing generator workflow.
The worker manifest/uv lock add official LiveKit `1.3.0`, WebSockets `15.0.1` and
their required transitive packages. Comparing every existing locked package shows
zero existing version changes. No JavaScript/native dependency changed. CI now
runs the synthetic official-SDK/SFU acceptance scenario.
The final diff review included existing source changes, new runtime/test files,
SQL and authored/generated contracts. A credential-signature scan of the changed
files found no private-key blocks or common provider/GitHub/AWS key signatures;
test secrets are explicit synthetic fixtures. Original migrations, infrastructure,
native files, dependency manifests and lockfiles were checked for unintended edits.

## 5. Database schema and migrations

Five forward-only migrations bring the inventory from 51 to **56**:

1. `20270119000000_processing_consent_revisions`: extends the existing ledger;
   guest/user XOR, guest FK/idempotency/current-state indexes, previous-state
   backfill, revision-aware commands and append protection.
2. `20270120000000_verified_audio_tracks`: operator policy and session request
   revision; verified publication generations and monotonic observation handling.
3. `20270121000000_transcription_streams_and_events`: exclusive stream leases,
   request/consent/policy provenance, checkpointed intervals, FINAL/GAP events,
   scoped reads/deletion and meeting-end cleanup.
4. `20270122000000_transcription_cleanup_and_deletion`: deletion after meeting end,
   crashed-worker gap reaping, hold-aware purge and retention tightening.
5. `20270123000000_transcription_confidence`: nullable bounded final confidence,
   transactional extension of the existing authorized operation, and retrieval
   timing-basis/unknown-uncertainty metadata. Earlier migration signatures and
   applied history are unchanged.

Three new RLS-enabled tables are accessible only through authorized definer
operations: `meeting_audio_tracks`, `meeting_transcription_streams`,
`meeting_transcript_events`. Restricted-runtime checks now cover **63 tables**.
Foreign keys establish integrity; the functions separately authorize each action.
Partial unique indexes enforce one current owner per track and gap deduplication.

Tests deploy all migrations into clean disposable databases and separately seed a
representative original-51 schema, upgrade it, repeat deploy, verify preserved
ledger IDs/sequences/indexing state, compare all original migration checksums and
require an empty Prisma schema diff. Existing application databases were not reset.

## 6. API changes

Registered and admitted-guest own-status/decision routes live under
`/meetings/:meetingId/transcription` and its `/guest` equivalent. Decisions include
the verified media session, policy version, observed consent revision and request
ID. The subject is derived from authentication, never a caller-supplied person ID.
Host/co-host request/stop/retry uses an independent request revision.

Registered role-scoped `GET .../events` returns at most 50 private events per page;
the paired creation-time/UUID cursor preserves PostgreSQL microseconds. Host/co-host
`DELETE .../events` returns PENDING, immediately denies ordinary reads and works
after meeting end. Guests gain no transcript access by consenting.

Internal `/internal/transcripts/capture` operations cover trusted observation,
claim, renew, finalized/gap persistence and capture-grant renewal. They require
both the existing producer key and a scoped capture JWT. Python exposes separately
authenticated capabilities/start operations. Audio goes directly from media to
the worker/provider, never through these API payloads.

Existing error envelopes, same-origin checks, authorization transactions and
persistent rate limits are reused. Invalid input is 400, unavailable authentication
401/403, hidden resources 404, changed authority 409 and capacity 429. Full schemas,
security requirements and operation-specific errors are in business OpenAPI.

Business HTTP is now **0.2.0**: the existing knowledge-consent command also requires
`expectedRevision`, with revision/previous-decision receipts. Updated web/API and
contracts require a coordinated deployment; unversioned HTTP clients fail closed.

## 7. Event contracts

`packages/contracts/events/transcription.v1.schema.json` defines strict
TrackAuthority, Lease and FINAL/GAP wire payloads. Shared fixtures cover bigint
precision, explicit unknown gap boundaries and finalized-only content. TypeScript
tests require exact agreement with authored OpenAPI; Python round-trips the same
authority/lease fixtures and validates the event fixtures.

The ledger and polled leases are the actual propagation mechanism. This change
does not claim an outbox/CloudEvents bus publisher. The two pre-existing draft
event schemas remain unchanged. Stable event IDs identify delivery retries;
changed content at the same ID conflicts.

## 8. Consent and attribution architecture

The latest applicable ledger event is current state: UNKNOWN, GRANTED, DENIED or
WITHDRAWN. Session locking serializes decisions and final commits; CAS rejects
stale updates. Exact retry returns its original receipt without reviving an old
grant. The UI reconciles current authoritative state. Indexing status independently
fetches each purpose's latest receipt; a long transcription history cannot hide
the revision needed to withdraw indexing consent. Policy changes require
renewed consent; another purpose, occurrence or principal cannot reuse that grant.

The API reserves an observation number before an asynchronous trusted SDK read.
Only the latest reservation commits. Microphone audio is resolved through `r_`,
`a_` or `g_` identities, current admission/account and active connection revision.
API-signed token metadata is non-editable by participants. Unknown/ambiguous,
unsupported, muted, replaced, ended or stale publications are denied. Old media
tokens without signed connection metadata require refresh/rejoin.

Conservative whole-room consent is the default. Selective capture requires a
separately reviewed/versioned operator policy; tests use explicitly synthetic
approval. No selective approval is installed by migration or configuration.

## 9. STT provider integration status

The provider protocol has a direct concrete Deepgram adapter, selected by the user:
Nova-3, `language=multi`, `wss://api.in.deepgram.com/v1/listen`, mandatory
`mip_opt_out=true`, mono linear16/16kHz, interim results, no diarization. The India/
Hyderabad/ap-south-2 configuration is the user's approved routing requirement;
account-side residency/access must still be verified before activation. Alternate
endpoints and redirects are rejected; no fallback can move audio to another region.

The adapter converts finalized offsets/confidence into the existing recognition
contract. Duplicate final intervals within a stream retain stable event identity.
KeepAlive, CloseStream/final draining, bounded WebSocket buffers, timeouts and
immediate transport abort on revocation are implemented. The existing supervisor
owns bounded reconnect/retry and creates a new authorized stream without replay.

The official SDK and WebSocket dependency are now installed/locked. Actual local
TLS peers exercise the real client, certificate hostname checking, streamed frames,
duplicate finals and redirect rejection. The local SFU/SDK scenario verifies
selective microphone subscription, PCM shape, results and owned cleanup. Normal
SDK diagnostics are sanitized because raw warnings can include ICE credentials.
No production key or paid endpoint call was used. Missing credentials cannot
report availability or start processing. There is no mock production fallback.

## 10. Security and privacy

The API rechecks host/auth-session scope, workspace, meeting, occurrence, track,
consent and policy. API-to-worker Ed25519 commands have a separate capability and
exact-body digest. Worker callbacks additionally need a 90-second capture-audience
JWT binding the effective host and request revision; it cannot authorize indexing.
The worker has no database credential, user cookie, API signing key or grant secret.

No raw audio is intentionally persisted or logged. Logs use controlled events;
metrics have fixed names without person/track labels. FINAL text, tokens and
provider errors are excluded from normal telemetry. Payloads, requests, buffers,
streams, retries and event/publication generations are bounded.

Capture creates no knowledge document, chunk, embedding, publication or agent
memory. Indexing remains independently consented and authorized. Approved positive
retention is snapshotted; a shorter approved limit clamps existing expiry without
extending it. Tombstone/expiry denies reads; restricted maintenance purges bytes
unless an exact hold applies. Shared account-deletion/backup review and a blanket
metadata purge schedule remain existing open policy work.

## 11. Concurrency and cleanup

Unique active ownership, one-second leases and database request-revision checks
fence competing/stale workers and stop/re-enable races. Local monotonic deadlines
begin before API requests, so network latency never extends authority. Eligibility
renews every 250 ms and is rechecked before queueing, sending and final persistence.
Final commits reauthorize under the same session boundary as revocation.

Each track has an independent cancellable task group, default 200 ms PCM queue
(maximum 500 ms), provider/API timeouts and bounded recovery. Revocation cancels
in-flight operations, discards buffered audio and fences late callbacks. Provider
failure records a gap; recovery uses a new stream and fresh authority, never replay.
Meeting end closes owned generations; cancellation returns reserved capacity and
closes subscriptions, media/provider streams and HTTP resources. Maintenance reaps
expired crashed-worker leases and records unknown interruption gaps.

The one-second forwarding budget is a tested authorization bound, not a measured
production percentile. Uncertain track observations have a separate two-second
freshness bound plus the remaining worker lease. Already accepted external audio
cannot be recalled. A crashed meeting supervisor currently requires host retry.

## 12. Tests added and results

Final successful runs:

| Target | Result |
| --- | --- |
| API unit/contracts/validation | **129 passed** |
| Web, including Chromium consent behavior/keyboard/responsive/Axe | **56 passed** |
| Shared contracts | **17 passed** |
| Existing collaboration / mobile utility regressions | **8 / 6 passed** |
| Total JavaScript tests in uncached root check | **216 passed** |
| PostgreSQL, migrations, existing regressions and API/Python scenario | **82 passed** |
| Existing S3-compatible storage/privacy regression | **2 passed** |
| Python worker/auth/contracts/processing, concrete adapter and local TLS peers | **151 passed**, one pre-existing Starlette cookie deprecation warning |
| Official LiveKit SDK/local SFU synthetic PCM scenario | **Passed**; selective subscription, PCM16k/20ms, finals and cleanup |

The integrated scenario begins with the host consenting, a registered participant
declining and a guest declining. Only the host obtains processing authority; an
interim result and duplicate final produce one durable final. The registered
participant later explicitly grants; an independent stream starts with fresh
audio. Host revocation cancels an in-flight send while that stream continues.
Both publications are replaced using new connection generations; old ownership
is denied. Provider failure/recovery, meeting end, accurate participant relations,
no automatic indexing, role/guest denials, microsecond pagination and historical
deletion are verified against the real API/database.

Consent tests also cover competing changes, stale grants, wrong actors/scopes and
audit rollback. Persistence tests cover competing owners, final/partial and interval
validation, out-of-order/deduplicated delivery, stale request revisions, transaction
rollback, bounded capacity, retention tightening, holds and cleanup. Python tests
use events/fake clocks for revocation, expiry, slow responses, backpressure and
cancellation. Production provider/media/device acceptance is not implied.
Unexpected processing, media-close, provider-close and SDK unsubscribe/listener
failures also have focused regressions: remaining resources and gap/metric cleanup
are attempted before the original failure propagates. After this cleanup hardening,
the full Python suite, integrated transcription scenario and real SDK/SFU scenario
were rerun successfully; the earlier full JavaScript/database results remain above.

## 13. Actual commands and outcomes

Commands ran from the root unless an owning directory is specified. `/tmp` test
configuration contained only disposable fixture credentials and was not committed.

| Executed command | Outcome |
| --- | --- |
| `TURBO_FORCE=true bun run check` | Passed; formatting/boundaries, 5 lint targets, 6 typecheck targets, 5 test targets, 3 build targets; zero cached tasks |
| `bun run db:validate` | Passed |
| `bun run --cwd packages/contracts generate:check` | Passed; generated clients current |
| `bun --env-file=/tmp/vaartiva-deepgram-test.env run db:test` | Passed; 82 actual tests, including all five migrations, clean/upgrade/schema-diff checks and concrete adapter mocked through the Python subprocess scenario |
| `bun --env-file=/tmp/vrt101-test.env run storage:bootstrap` | Passed against disposable Moto |
| `bun --env-file=/tmp/vrt101-test.env run storage:test` | Passed; 2 actual tests |
| `UV_CACHE_DIR=/tmp/vaartiva-uv-cache uv run --locked ruff check .` in worker | Passed |
| `UV_CACHE_DIR=/tmp/vaartiva-uv-cache uv run --locked ruff format --check .` in worker | Passed |
| `UV_CACHE_DIR=/tmp/vaartiva-uv-cache uv run --locked python scripts/export_openapi.py --check` in worker | Passed |
| `UV_CACHE_DIR=/tmp/vaartiva-uv-cache uv run --locked pytest` in worker | Passed; 151 tests |
| `git diff --check` | Passed |
| `UV_CACHE_DIR=/tmp/vaartiva-uv-cache uv add 'livekit>=1,<2'` in worker | Passed on follow-up; SDK installed/locked |
| `uv add 'websockets==15.0.1'` with the writable task cache | Passed; installed/locked after resolving intermittent CDN connectivity through a temporary official-host-only CONNECT relay; TLS verification remained enabled |
| `PYTHONPATH=.:tests LIVEKIT_TRANSCRIPTION_TEST_URL=ws://127.0.0.1:56380 uv run --locked python tests/transcription_livekit_scenario.py` | Passed against actual local SDK/SFU, synthetic PCM and test provider |
| `node --test tests/database/transcription-pipeline.test.mjs` in API, with the disposable test URL | Passed again after final cleanup hardening; 1 integrated scenario |

Initial sandbox runs could not create listeners or access the default uv cache.
They were rerun with authorized localhost execution and a writable `/tmp` cache;
named test counts above verify execution. An existing governed-library browser
test timed out once; its isolated rerun passed, then the entire uncached check
passed without changing that test or its timeout. Lint/type errors found during
implementation were fixed; no rules or existing assertions were disabled. The
scanner readiness helper assumed its CI port, so the local fixture was probed at
its actual port; the real scanner regression suite passed.

One database rerun also hit a 15-second timeout in the existing decision-register
browser's proposal form after the new transcription scenario had passed. The
failed output was inspected, and the full suite subsequently passed without modifying
that regression's assertions or timeout. These intermittent existing browser
failures are not treated as evidence that every run is stable under load.

### Consent browser CI regression

A subsequent CI run timed out in the consent browser test. Inspected the root/web
AGENTS, Next.js testing guide, consent operating contract/component, existing
browser fixtures and CI configuration. Repeating the original test under one-CPU
scheduling reproduced a 60-second stall on the third run at Playwright
`newPage()`, before the consent UI loaded.

The Bun test entry points now execute all three component browser/HTTP fixtures in
fresh Node test processes through one shared test runner. A full-suite rerun also
exposed the same timeout in the existing knowledge-library fixture, so the fix
covers consent, knowledge-library and knowledge-discovery consistently. Browser
bundling still uses Bun. All 30 original browser assertions, keyboard activation,
tab/reconnect checks and existing Axe rule configurations remain.
The outer timeout remains 60 seconds; the child test and process have shorter
45/55-second limits. Child errors include their TAP output, and the wrapper checks
the expected test name and that exactly one child test passed, so an empty,
skipped or misnamed fixture cannot report success.
The consent fix passed ten consecutive runs under the same constrained scheduling
that reproduced the failure. All three isolated fixtures then passed three repeats
each (nine runs). Production behavior, dependencies and CI commands did not change
for this fix.
The final uncached `TURBO_FORCE=true taskset -c 0,1 bun run check` passed all
format/boundary, lint, typecheck, 216 JavaScript test and build targets, including
all 56 web tests. A separate runner check rejected empty, misnamed, skipped and
failing child fixtures. A syntax-tree comparison confirmed that all 30 original
browser assertion predicates were preserved during migration to Node assertions.

There is no configured standalone Python static type-checker target. Existing
Ruff, strict boundary models, fixture synchronization and runtime tests passed;
mypy/pyright is **not executed**. Native builds/devices, paid STT and production
deployments/migrations are **not executed**, with deferral/blockers above.

## 14. Environment variables

Worker additions (documented in `.env.example`):

| Variable | Default / requirement |
| --- | --- |
| `TRANSCRIPTION_ENABLED` | `false`; keep disabled |
| `TRANSCRIPTION_DEEPGRAM_API_KEY` | Empty secret; worker-only, no key required for mocks |
| `TRANSCRIPTION_DEEPGRAM_ENDPOINT` | Exactly `wss://api.in.deepgram.com/v1/listen`; other values rejected |
| `TRANSCRIPTION_COST_PER_MINUTE_MICRO_USD` | Unset; optional approved contracted rate. Unknown cost is returned as null, never zero by assumption |
| `TRANSCRIPTION_API_URL` | Empty; approved callback origin required only after activation gates |
| `TRANSCRIPTION_LIVEKIT_URL` | Empty; approved media origin must match the signed job |
| `TRANSCRIPTION_MAX_STREAMS` / `TRANSCRIPTION_MAX_MEETINGS` | `12` / `4` per process |
| `TRANSCRIPTION_BUFFER_MS` | `200`, bounded 20–500 |
| `TRANSCRIPTION_PROVIDER_TIMEOUT_SECONDS` | `1`, bounded above by 5 |
| `TRANSCRIPTION_API_TIMEOUT_SECONDS` | `0.4`, bounded above by 0.5 |
| `TRANSCRIPTION_RETRY_ATTEMPTS` | `3`, bounded 1–5 |

The worker reuses `TRANSCRIPT_PRODUCER_KEY` through a secret-valued setting.
Existing API LiveKit/signing, transcript grant secret and API-to-worker verification
keys are reused. No browser/public provider secret is added. Model, multilingual
mode and improvement opt-out cannot be overridden into unapproved values. Enabled
production callback/media origins require HTTPS/WSS.

## 15. External setup required

No additional manual input is needed for adapter implementation or automated
tests. **Before production activation**, the project owner/operator must:

1. Explicitly authorize activation; the current approval covers implementation only.
2. Provision the Deepgram key through worker-only secrets management, confirm the
   account can use the India regional endpoint/model and verify residency, opt-out,
   retention and cancellation terms. Do not send credentials in chat.
3. Approve a versioned workspace notice/policy with provider ID `deepgram` and a
   positive capture lifetime. Selective exclusion needs its separate reviewed flag.
4. Review/deploy the five additive migrations through the existing target-specific
   workflow; configure existing service/grant keys, HTTPS/WSS and private connectivity.
5. Set resource limits and an approved contracted cost rate if estimates are wanted;
   schedule bounded existing maintenance and verify holds/deletion.
6. Run staged synthetic English/Hindi/Hinglish and other supported-language samples,
   cancellation/stop/failure/load checks with the actual account. Only after approval
   and successful release checks change `TRANSCRIPTION_ENABLED` from false.

Nothing seeds a policy approval, provider credential or activation automatically.

Configure existing service signing/verification and producer/grant secrets, private
service connectivity and TLS, resource limits, and schedule existing bounded
`knowledge:process` maintenance. No infrastructure or production scheduler was
created. PostgreSQL, Moto, synthetic ClamAV and the local SFU are disposable test
fixtures; the temporary package relay is stopped. Existing application containers
are untouched. All four task-owned containers, their anonymous volumes and the
temporary credential file were removed after successful checks.

## 16. Manual verification

Keep production disabled. Using local synthetic identities and an explicitly
synthetic policy, run the commands above and inspect pre-connect and in-call web
grant/decline/revoke, pending versus confirmed state, failed-revocation retry,
reload/reconnect/two-tab synchronization and keyboard/mobile layout. Confirm that
an unavailable provider reports blocked/unavailable rather than active.

Inspect own ledger decisions and privileged audit evidence; attempt another actor,
meeting and workspace and verify denial. Use the integrated scenario to observe
independent streams, replacement, failure gaps and cleanup. Confirm raw capture
creates no indexed knowledge. Read paginated historical events as an authorized
registered role, deny guest/outsider access, then delete after end and exercise an
exact hold/release with restricted maintenance.

After approval, use synthetic LiveKit microphone tracks against the locked real
SDK/provider adapter to measure wire subscription isolation, every transport
buffer, clock/capture timing, disconnect/revoke/stop latency and cancellation.
Re-run the same authorization/persistence invariants. Production activation and
native device tests remain separate release gates.

## 17. Remaining limitations and risks

- Provider implementation is approved; production activation and paid endpoint
  validation remain explicitly unauthorized/unexecuted. No credentials were supplied.
- SDK/local-SFU selective delivery passes. SDK/native queues under sustained load
  and event-loop stalls still need deployment acceptance; local success is not
  proof of every transport buffer's behavior.
- Speech timestamps currently use first eligible **worker delivery UTC plus PCM
  offsets**. Original remote capture wall time is not proven; insertion/provider
  response time is not substituted. Retrieval explicitly marks this timing basis
  and unknown original-capture uncertainty rather than inventing capture precision.
- One-second revocation and two-second observation budgets require deployment
  latency/load/clock validation; external work already accepted cannot be undone.
- Host retry is needed after a supervisor crash. Metrics are process-local, without
  fleet-wide SLO or cost evidence; multi-replica load/pricing acceptance remains.
- Consent/attribution metadata purge approval, shared account deletion and backup
  reconciliation remain policy work; exact holds may delay physical deletion.
- Native consent UI and Android/iOS device acceptance remain intentionally deferred.
- The 0.2.0 consent command requires coordinated client/API rollout and media-token
  refresh. No production data migration was attempted here.

## 18. Necessary follow-up

Keep STT disabled until the user explicitly approves activation. Complete actual
account/region/language, buffering and cancellation acceptance under staged load.
Complete approved policy,
retention, maintenance and deployment SLO setup before enabling. Resume native UI
only after the accepted ADR's reactivation criteria. Resolve the existing metadata,
account-deletion and backup policy questions before declaring production readiness.

## 19. Acceptance checklist and invariant evidence

| Criterion | Evidence / status |
| --- | --- |
| Explicit own consent; no implicit join/microphone grant | Web SSR/browser tests; own-principal SQL/HTTP checks — passed |
| Durable ordered ledger and atomic current state/audit | `consent.test.mjs`, including stale CAS, competing choices and rollback — passed |
| Unknown consent/ownership prevents processing (I1, I2, I13) | Attribution gates, denied claim in integrated scenario, worker invalid-authority tests — passed in deterministic boundary |
| Host cannot grant for another actor; occurrence isolation (I3, I4) | Consent/attribution authorization and cross-session tests — passed |
| Stale events/revocation cannot revive authority (I5, I6) | Consent CAS/idempotency; stop/start request fence; late final/renew denial — passed |
| No excluded audio replay (I7) | Fresh post-grant streams/intervals, core queue discard, provider transport abort, expiry/backpressure tests — passed; deployment-wide native-buffer load acceptance remains open |
| Verified participant/authorized interval on every final (I8, I11) | Checkpoint/track/consent relations, integrated participant checks, timestamp/impersonation failures — passed; original capture-time gate open |
| Duplicate finals and partial separation (I9, I10) | Duplicate final through real callbacks; strict API/schema validators and discarded worker partials — passed |
| Cross-meeting/workspace and guest retrieval denial (I12) | Database/RLS/scoped HTTP regression tests — passed |
| Meeting end releases resources (I14) | End trigger, worker cancellation/cleanup, integrated stopped-owner checks — passed in deterministic boundary |
| Capture never implies indexing/publication (I15) | Separate grants/consent purposes; integrated zero knowledge documents — passed |
| GAP reasons, uncertainty, deduplication, recovery | Persistence and worker failure/crash/replacement tests — passed |
| Retention, deletion, holds, pagination | Database and integrated HTTP tests, including microsecond cursor and post-end deletion — passed |
| Clean and original-51 upgrade migrations | `transcription-upgrade.test.mjs`, checksum/state/schema-diff verification — passed |
| Contracts and regression/build gates execute | 216 JS + 82 database + 2 storage + 151 Python tests and local SFU scenario; uncached root targets — passed |
| Concrete approved Deepgram adapter | Nova-3/multi/India/MIP opt-out, redirect rejection, real local TLS/WebSocket tests, confidence/usage/cost — passed |
| Native UI | **Deferred** by the user's explicit scope decision |
| Real SDK/media | Local synthetic SFU/official SDK path — passed; deployment load/clock acceptance remains a rollout gate |
| Paid Deepgram account and production activation | **Not executed / intentionally disabled** by the user; manual prerequisites in section 15 |
| Current approved web/API/worker implementation scope | Complete with the documented timing/operational limits; no production readiness or original native-inclusive completion claim |

## 20. Preserving quality across five issues

Each issue has a concrete owner, explicit invariants and focused tests, while the
shared scenario exercises their actual authenticated boundaries together. Existing
security/consent/knowledge code was reused, migration history and dependencies were
preserved, all configured gates actually ran, and production activation, deferred
native work and transport/clock limits remain explicit. Provider mocks exist only
at test boundaries; the production adapter is concrete and disabled by default.
