# VRT-122–126 implementation and review report

## 1. Executive summary

Implemented the authorized web/API/worker workflows for structured facilitation,
durable participant suggestions, controlled local mock speech, opt-in synthetic
keyword activation and owner-private assistant conversations. All new processing
switches default off. The owner approved adding `KEYWORD_ACTIVATION` and
`PROACTIVE_FACILITATION` purposes for synthetic local tests, with real processing
disabled. Live keyword listening and production speech are therefore **not
operational claims**. Native development remains deferred. No deployment, paid
provider call or production migration was performed.

## 2. Repository discovery findings

Read root/web AGENTS and root/API/web/worker/collaboration/contracts READMEs,
ADRs 0001–0008, PRD/MVP scope, architecture index/system context/critical flows,
authorization/RLS, consent, trust boundaries, knowledge, retention, threat model,
cost budgets and CI. Actual code inspection included Prisma/migrations, membership
and authorization context, LiveKit identities and attribution, consent functions,
public Ask/context/turn/voice, Python provider adapters and registry/orchestrator,
knowledge/evidence, execution leases, agenda/decision services, occurrence SSE,
web meeting layout, recovery and browser fixtures. The Next.js client guide was
read. Existing signed specialized executions and fenced speech were reusable;
roadmap Redis/BullMQ/LangGraph descriptions did not justify new infrastructure.
ADR-0003 supersedes only ADR-0002's package location; accepted policy stays intact.

Baseline worker suite: 244 passes. Initial JavaScript validation required local
socket/browser permissions. The earlier partial implementation report is replaced
by this report. Docker Desktop was unavailable, but the system Docker daemon
supports a disposable pgvector fixture; actual database validation is now executed.

## 3. Independent issue status

| Issue | Implemented scope | Operational boundary |
| --- | --- | --- |
| VRT-122 | Structured agenda/decision taxonomy, current-state reconciliation, priority, source/revision identity, expiration and persistent cooldown budgets | No transcript or AI interpretation |
| VRT-123 | Durable recipient lifecycle, authorized snapshots/invalidation, reviewed/dismiss controls and responsive web tab | Native clients deferred; acknowledgement is informational |
| VRT-124 | Host/policy/roster consent, existing queue and publication fences, human-turn proof, deterministic concise text and mock TTS path | Local synthetic mode only; no live SFU/provider qualification |
| VRT-125 | Separate ledger receipts, configurable approved fixture phrases, own current track, explicit destination, idempotency/cooldown and withdrawal | Synthetic finalized text endpoint only; no continuous listener or real recognition |
| VRT-126 | RLS owner conversations, bounded private retrieval/history, specialized agents, lifecycle SSE, evidence, cancel/delete/export and web UI | Existing local mock agent provider gate; no autonomous writes |

## 4. Architecture and design

API/Prisma stay in `apps/api`; web stays in `apps/web`; Python processing stays in
`services/ai-worker`. Contracts contain wire schemas and validators. No business
persistence moved into a shared package. Hocuspocus is unchanged. Detection,
receipt delivery, consent controls and private execution are separate modules.
Existing registry, provider adapters, error contracts, authorization context,
Prisma client, execution poller, occurrence SSE and speech fencing are reused.
See [the operating record and sequence diagram](./proactive-facilitation.md).

## 5. Changed files grouped by feature

- Detection/receipts: API `facilitator-detector.ts`, `facilitator.service.ts`,
  `agenda.routes.ts`, validated settings, tests; contracts `facilitator.js/.d.ts`.
- Web suggestions: `meeting-suggestions.tsx`, meeting media/detail/join integration,
  responsive CSS and facilitator Chromium fixture.
- Speech/keyword: `facilitation-controls.ts`, `assistant.routes.ts`, assistant
  service, capture routes; worker assistant runtime/media/provider and transcription
  runtime/client/media/config; web controls and shared facilitation contract.
- Private chat: `private-assistant.service.ts`, `private-assistant.routes.ts`,
  app routing, agent context/execution, pre-ranking knowledge filter, web private
  component and meeting assistant integration, shared private contract.
- Persistence/privacy: Prisma schema, ten additive migration directories
  `20270202`–`20270211`, runtime role checks, privacy archive/export processing.
- Validation/docs: API pure and database fixtures, private/facilitator browser
  fixtures, Python proactive fixture, business OpenAPI/generated types, environment
  examples, architecture index, operating record and this report.

## 6. Facilitator detection

Eligible sources are current human-authored `IN_PROGRESS` agenda items and
unarchived `PROPOSED`/`DEFERRED` decisions in an active authorized scope. They are
observed structured facts. Notes, transcripts, chat and private knowledge are
excluded. Unknown/agent origin, scope mismatches, conflicting duplicate revisions,
stale records and closed meetings fail closed. Source timestamps accompany
revisions so same-revision changes cannot retain an old receipt. At most 100
sources produce four candidates, two/category; unresolved decisions rank first.
No agent is called for deterministic facts and no confidence score is fabricated.

Defaults are 2-second settling, 15-minute source age, 30-second meeting/recipient
and 60-second category cooldown, 40 new receipts/hour. Validated environment bounds
allow tighter settings only. Proactive source sampling is reserved once/5 seconds,
with a separate 60-second spoken cooldown. Persistent identities and advisory locks
prevent duplicate generation across replay/concurrent workers.

## 7. Suggestion lifecycle and delivery

Recipient-scoped forced RLS protects `AVAILABLE`, `ACCEPTED`, `DISMISSED`, `EXPIRED`
and `INVALIDATED` receipts. “Mark reviewed” means acknowledgement, never decision
approval. Own acknowledgement/dismissal is durable and cannot affect peers. Source
locks/current permission/expiry/CAS protect actions. Source removal invalidates old
receipts; closed scopes return no available content. Guests are excluded.

Authenticated occurrence SSE contains invalidation metadata; content comes only
from an authorized private no-store snapshot. Debouncing and five-second polling
restore state after missed notifications and expire content. Shared validators,
request epochs, aborts, listener cleanup and navigation keys prevent stale delivery.
The web provides loading/empty/error/disabled states and keyboard-accessible actions.

## 8. Spoken controls

Host configuration is revision checked and default off. Independent policy flags,
all-roster proactive processing consent and separate playback consent are required.
Admitted guests suppress proactive delivery. Eligible source and meeting state,
current dispatch/owner/generation/lease, providers, cooldown and AI turn are checked
again at work/publication boundaries. Explicit requests take priority; no second
turn orchestrator is introduced. Fixed short public wording contains no private
source title or evidence and makes zero LLM calls.

Existing capture subscriptions may supply SFU human-speaker metadata only under a
short separate-purpose observer lease. No audio subscription is added. Complete
current unmuted track coverage, current independently authorized capture leases,
request epoch, consent and subsecond freshness are mandatory to prove a free turn.
Unknown/partial/stale observations suppress speech. Worker chunk checks and existing
API voice permits both apply. Human activity, revoke, disable, source changes,
termination and stale ownership cancel/fence output. Existing text receipts remain
independently authorized fallback; failed audio is not counted as delivered speech.

## 9. Keyword consent and activation

Existing immutable ledger purposes are extended through forward migrations, with
independent version/revision CAS and withdrawal. Host enablement is insufficient.
Policy-versioned phrase subsets are constrained to English and two Hindi synthetic
fixtures. Phrase configuration changes require a new policy version. Matching
requires a leading explicit phrase, separator and bounded finalized question.
Incidental mentions, partials and agent origin do not trigger work.

The synthetic-only endpoint checks own fresh attributed unmuted microphone track,
current connection, exact keyword consent sequence and timestamp before matching.
Public/private destinations are explicit. Private conversation ownership/scope is
checked and never falls back to public. A transactional shared ten-second cooldown
prevents switching destinations to bypass budgets. Request replay binds payload,
track, consent and destination. Revocation invalidates work and late completion.
No listener, audio storage, biometrics, accent/noise qualification or real STT
integration is added or claimed.

## 10. Private conversation architecture

Forced-RLS owner conversations contain bounded authored messages and validated
saved responses. Limits: ten active conversations/owner/workspace, 20 turns per
conversation, one active response, separately budgeted 20 inference requests/day.
Messages bind idempotency to question, agent and activation metadata. Existing
knowledge specialist and decision analyst use versioned registry/signed transport,
execution deadlines, bounded retries, output validation and evidence resolution.

Private SSE sends lifecycle snapshots after validation, not raw provider token
JSON. It polls active executions every two seconds and idle authorization every
five seconds, renews after 55 seconds, and ends with `unavailable` on revocation.
Cancel fences receipt writes even if transport cancellation is unavailable. Delete
atomically tombstones the conversation and purges messages/execution receipts;
late providers cannot recreate it. Logout cancels session-bound work while saved
history survives for the same owner in a new valid session. Account closure and
workspace/meeting deletion propagate cleanup. Export leases expose authored
questions only, never source bodies or derived answers requiring live permission.

## 11. Public/private isolation

Pre-ranking retrieval intersects existing ACLs with permitted personal,
organization and current-meeting documents. No host override permits private
access. Only the last three authored questions enter bounded untrusted context;
generated responses do not become evidence or background memory. Each delivery
revalidates ACL, current version/run and text hash. Changes conservatively invalidate
saved derived responses. Transcript/live notes remain excluded. Private composer,
SSE, evidence cache, cancellation and identity cleanup do not call public Ask or
LiveKit. Public proactive text is fixed structured wording without private context.

## 12. API/shared contract changes

Business OpenAPI/generated types cover facilitator snapshots/actions, facilitation
status/settings/consent, synthetic keyword activation, workspace private CRUD,
messages/cancellation and authenticated private SSE. Strict consumer validators
reject scope/audience/source/output mismatches. Internal optional extensions carry
the metadata observer lease, turn observations, silence-proof duration and
structured deterministic speech text. Missing optional proof suppresses proactive
work and preserves existing feature-disabled clients. Existing error contracts,
same-origin mutations, no-store responses and bounded rate limits are reused.

## 13. Database and migration changes

Ten additive migrations introduce three domain tables and forced RLS; composite
workspace/meeting/occurrence foreign keys; owner/source indexes; lifecycle and
idempotency constraints; two independently versioned purposes; host controls;
invocation provenance; publication fences; sampling budgets; durable history;
lease-bound authored-question export; shared keyword destination budgets; authorized
turn observations; policy-versioned phrase configuration. Runtime role checks now
include 67 protected tables. Fresh isolated databases deploy all migrations and
the existing schema-drift assertion passes. Applied migrations were not rewritten.
No shared database reset or production migration was run. Deployment still requires
the project's reviewed migration procedure; feature flags remain off throughout.

## 14. Dependencies

No new dependencies, package manager changes, lockfile upgrades, broker or service.
Bun and uv remain the prescribed tools. Native dependencies are untouched.

## 15. Configuration and jobs

API `FACILITATOR_REMINDERS_ENABLED=false`, API/worker
`FACILITATION_ENABLED=false`; optional conservative `FACILITATOR_*` thresholds are
in `.env.example`. Existing `AGENTS_ENABLED`, assistant/capture switches and
`ASSISTANT_PROVIDER=mock` are required independently for applicable local fixtures.
Production facilitation activation is rejected. Policy flags and host settings
also default false. Existing `bun run --cwd apps/api agents:process --batch=10`
processes queued private executions using existing restricted maintenance and
signed worker credentials; schedule repeated batches through existing operations.
No new queue daemon or automatic activation is introduced.

## 16. Security/privacy review

Reviewed BOLA/tenant/occurrence scope, host access, forced RLS/restricted roles,
consent-versus-read-versus-delivery separation, track spoofing, public/private
confused deputy, replay/concurrency, source revocation, deletion during execution,
late output, account changes, prompt injection and evidence fabrication. Tests
exercise these through real PostgreSQL plus signed mock worker dispatch. Content
renders as text and model output must cite supplied authorized evidence. Agent
capabilities remain draft-only; no autonomous mutation or memory publication.
Metrics/logs contain categories, IDs, outcomes/counters and usage, not raw messages,
prompts, audio, transcripts or secrets. Source invalidation is deliberately
conservative and may invalidate more answers than strictly necessary.

## 17. Validation commands and results

Commands run from repository root unless a directory is stated. Database commands
use `TEST_DATABASE_URL` pointing to the disposable local `vaartiva_test` container;
fixtures create/drop randomly named databases, not existing application data.

| Command | Result |
| --- | --- |
| `bun run test --filter=@vaartiva/api --filter=@vaartiva/web --filter=@vaartiva/contracts` | Passed: 146 API, 64 web (including browser fixtures), 17 contract tests; all three runtime tasks executed. |
| `bun test tests/private-assistant-browser.test.mjs` (web directory) | 1 passed; actual Chromium/Axe/mobile/identity lifecycle assertions executed. |
| `bun run lint --filter=@vaartiva/api --filter=@vaartiva/web --filter=@vaartiva/contracts` | Passed. |
| `bun run typecheck --filter=@vaartiva/api --filter=@vaartiva/web --filter=@vaartiva/contracts` | Passed, four graph tasks including design tokens. |
| `bun run build --filter=@vaartiva/api --filter=@vaartiva/web` | Passed, both runtime builds executed. |
| `bun run db:validate` | Passed. |
| `bun run --cwd packages/contracts generate:check` | Passed. |
| `bun run architecture:check` | Passed. |
| `bun run format:check`; `git diff --check` | Passed. |
| `node --test apps/api/tests/database/{assistant,facilitation-controls,facilitator,private-assistant,private-assistant-http}.test.mjs` | 6 passed; migration/schema drift, restricted runtime roles, real authenticated lifecycle SSE, consent/destination fences, signed Python mock dispatch, history/export/deletion races. |
| `node --test tests/database/{agents,assistant-context,assistant-voice,assistant-barge,assistant-turns,consent,attribution,transcription}.test.mjs` (API directory) | 33 passed, including nested security/concurrency cases. |
| `UV_CACHE_DIR=/tmp/vaartiva-uv-cache uv run --locked pytest -q` (worker directory) | 248 passed, one pre-existing Starlette cookie deprecation warning. |
| `uv run --locked ruff check .`; `uv run --locked ruff format --check .` (worker, temporary uv cache) | Passed after formatting the new observer test. |
| `uv run --locked python scripts/export_openapi.py --check`; `uv run --locked python scripts/export_agents.py --check` (worker, temporary uv cache) | Passed. |

Failures fixed during validation: Prisma compound FK naming drift; test fixture
syntax/retrieval query; stale browser assumptions about a single assistant panel;
ambiguous text/select selectors; new test missing explicit local mock settings;
formatting and environment DTO compatibility. Restricted-runner socket/cache
failures were rerun with local test permissions and a temporary cache. No tests or
checks were disabled to pass. Runs actually executed assertions, rather than
accepting an empty test-file discovery result.

## 18. Performance

The deterministic fixture ran 1,000 projections of 100 synthetic sources in
221.93 ms in one observed run, with zero provider calls. This measures pure local
projection CPU only; timing varies. Source count, output count, polling, execution,
streaming, speech and activation budgets are bounded. Structured speech bypasses
LLM inference; private inference uses existing usage metrics. No production
scalability, SFU latency, recognition accuracy or paid cost measurement is claimed.

## 19. Known limitations

Real microphone keyword detection is intentionally absent. Proactive speech and
private inference remain local mock processing only. The complete browser-to-real
SFU-to-provider loop has not been qualified; tests use deterministic adapters and
SDK authorization fixtures. Native clients remain deferred. Lifecycle SSE streams
validated completed responses and states, rather than incremental model tokens.
Private context excludes live discussion/transcripts/notes and reuses only authored
questions as dialogue history. Source changes invalidate derived responses broadly.
Existing occurrence invalidation remains process-local best effort, backed by
periodic authoritative reconciliation. Already-received content cannot be recalled;
revocation checks fence new delivery/publication within existing short lease/poll
windows. New public/private shared suggestion mutations are not introduced;
currently supported suggestions are recipient-private informational facts.

## 20. Pending approvals

No approval is required to review the implemented synthetic local workflows.
Separate approval remains necessary for real/production providers, paid calls,
new real microphone listening, transcript-derived facilitation/publication,
production migrations, autonomous mutations, privacy/retention changes or native
reactivation. The purpose implementation approval grants none of these.

## 21. Independent acceptance checklists and review readiness

### VRT-122

- [x] Authorized structured source taxonomy; human provenance and scope gates.
- [x] Bounded priority, duplicate/reordered revision handling, settling and expiry.
- [x] Persistent concurrency/cooldowns; source deletion and closed-scope invalidation.
- [x] Unit, contract and real database isolation tests; no disabled-provider calls.
- [ ] Transcript/AI-derived detection: outside approved processing scope.

### VRT-123

- [x] Durable recipient lifecycle and independent acknowledgement/dismissal.
- [x] Authorized snapshots and invalidation, reconnection/expiry/cleanup fences.
- [x] Web loading/error/disabled/empty states, mobile width, keyboard/Axe checks.
- [x] Peer isolation, source/revocation tests and existing public assistant regression.
- [ ] Native-client UI: deferred under ADR-0001.

### VRT-124

- [x] Default-off host policy controls and separate all-audience processing/playback grants.
- [x] Existing queue/publication leases, explicit priority, source/current-turn checks.
- [x] Unknown/stale/incomplete turn metadata suppresses; current human activity cancels.
- [x] SQL queue/consent and Python mock TTS/no-LLM/chunk interruption tests.
- [ ] Real SFU/provider delivery qualification: unauthorized and untested.

### VRT-125

- [x] Independent revision-checked purpose, visible settings/notice and withdrawal.
- [x] Policy-versioned phrase fixtures and incidental/partial/agent-origin rejection.
- [x] Own current attributed track, exact consent and explicit destination gates.
- [x] Public/private HTTP paths, retry idempotency, shared cooldown and revoke tests.
- [ ] Real live listener and acoustic accuracy tests: outside granted approval.

### VRT-126

- [x] Owner-only RLS conversation/history; cross-user/tenant/host rejection.
- [x] Bounded ACL-before-ranking context, validated evidence and specialized agents.
- [x] Signed API-to-Python mock dispatch, private SSE, cancellation and late-write fences.
- [x] Delete/export/logout/source-revocation behavior and actual HTTP/DB tests.
- [x] Separate private composer, stream/evidence, account cleanup and accessible browser flow.
- [ ] Production provider operation: deliberately disabled.

The authorized implementation is suitable for review with the explicit operational
limits above. This is not approval to deploy migrations or activate real processing.
