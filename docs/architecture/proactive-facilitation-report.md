# VRT-122–126 implementation report

## 1. Executive summary

**Partial implementation; the requested five-deliverable PR is not complete.**
This change adds real, disabled-by-default structured meeting reminders and a web
surface. It does not implement private conversation persistence/streaming or the
approval-dependent audio workflows. No production activation, paid call, push,
merge or deployment was performed.

## 2. Repository discovery

The initial worktree was clean. Inspected root/web AGENTS, root/API/web/worker/
collaboration/contracts READMEs, ADRs 0001–0008, PRD and MVP scope, architecture
index/system context/critical flows, authorization/RLS, trust boundaries, foundational
agents, interactive assistant, consent, knowledge access, retention, threat model,
cost budgets and CI. Read the installed Next.js use-client documentation.

Inspected actual Prisma schema and agent migration SQL, authorization context and
membership repository, agenda/decision services and authenticated SSE, agent context,
execution receipts and worker transport, Python registry/contracts/orchestrator
and assistant runtime/barge-in, public Ask routes, meeting layout, subscriptions,
client reconciliation and test fixtures. No assumption of completed issues was
used as acceptance evidence. The root README's foundation claims are stale;
existing specialized orchestration and fenced speech are implemented. Redis/BullMQ
and LangGraph are not usable installed infrastructure for this change.

The separate plans, reused components, source eligibility and delivery sequence are
in [the operating record](./proactive-facilitation.md).

## 3. Independent issue status

| Issue | Actual status |
| --- | --- |
| VRT-122 | Partial: deterministic current-state classification, bounds, deduplication, expiration and source/scope rejection. No specialized-agent generation or full cooldown/budget pipeline. |
| VRT-123 | Partial: web informational reminders, validated private snapshots, existing SSE invalidation, tab-local dismissal and responsive controls. No durable shared/private suggestion lifecycle. |
| VRT-124 | Unimplemented; explicitly unavailable. Processing/publication policy and proactive integration remain required. |
| VRT-125 | Unimplemented; explicitly unavailable. No approved keyword purpose/mechanism was found; no listening infrastructure added. |
| VRT-126 | Unimplemented. Existing agent executions were deliberately not relabeled as conversations. A separate conversation domain, private streaming, history/deletion and isolation tests remain necessary. |

## 4. Architecture and design decisions

The existing meeting module owns the API projection; contracts contain only wire
types and validation; the web owns ephemeral display/dismissal. Python, LiveKit,
Prisma ownership, consent and existing public Ask behavior retain their existing
boundaries. No parallel agent framework, queue, event broker, consent ledger or
sidebar state manager was added. No accepted ADR was rewritten.

## 5. Changed files by feature

- Detection/API: `apps/api/src/modules/meeting/facilitator-detector.ts`,
  `facilitator.service.ts`, existing `agenda.routes.ts`, API `.env.example`.
- API acceptance: `apps/api/tests/facilitator-detector.test.ts` and
  `apps/api/tests/database/facilitator.test.mjs`.
- Shared contracts: `packages/contracts/src/facilitator.js`, `facilitator.d.ts`,
  package exports, authored business OpenAPI and generated business API types.
- Web: `meeting-suggestions.tsx`, existing `meeting-media-connection.tsx`,
  `meeting-detail.tsx`, `registered-meeting-join.tsx` and `globals.css`.
- Browser acceptance: `facilitator-browser.test.mjs` and its Node fixture.
- Documentation: architecture index, operating record and this report.

## 6. Event detection mechanism

Only current structured `IN_PROGRESS` agenda items and unarchived `PROPOSED` or
`DEFERRED` decisions are candidates. These are observed application facts, not
AI interpretations. Source IDs remain UUIDs; source revision disambiguates changed
state. At most 100 sources produce four reminders, at most two per category.
Decisions sort before agenda items. A two-second settling interval and a
15-minute source-age limit bound eligibility. These are fixed implementation
bounds, not approved AI cost allocations or statistical confidence scores.

Snapshots replace delta processing: duplicate/reordered/replayed notifications
cannot create executions. Newer ineligible revisions suppress older revisions;
conflicting equal revisions fail closed. Closed scopes, mismatched tenants,
meetings/occurrences, agent/unknown origin and stale sources are rejected.
Existing business writes require human membership; future agent writes require
explicit durable origin plumbing before they can enter this source projection.

## 7. Suggestion lifecycle and delivery

`GET /meetings/:meetingId/facilitator?occurrenceId=...` returns a complete private
snapshot under current membership, durable meeting authority, agenda/decision
policy and RLS. Guests and admitted-only identities are excluded. Responses are
no-store and rate limited to 60 requests/user/meeting/minute. Existing authenticated
occurrence SSE carries reconciliation metadata; suggestion content is never
broadcast. The client debounces notifications, polls every five seconds, validates
scope/schema, replaces state and clears content on errors/offline/focus changes.
An epoch fence drops responses begun before a focus/access refresh. Cleanup aborts
requests, closes unused subscriptions and removes timers/listeners.

The available state expires or disappears with source invalidation. Dismissal is
local to the tab, bounded to 100 revision keys and lost on reload. It performs no
application mutation. There is no accept button, viewed receipt, shared dismissal
or durable lifecycle. Those remain acceptance gaps rather than simulated features.

## 8. Spoken facilitation controls

The snapshot truthfully returns `proactiveSpeech: false`; the UI explains its
unavailability. No speech configuration/dispatch, new turn arbitration or audio
publication path was introduced. Existing explicit Ask speech and barge-in remain
the implemented paths. This does not satisfy VRT-124's valid-intervention tests.

## 9. Keyword activation and consent

The snapshot returns `keywordActivation: false`. No new purpose, consent receipt,
opt-in control, phrase recognizer, audio capture, track subscription or external
speech call was introduced. Existing transcription/caption/speech consent is never
treated as keyword consent. Real phrase/track/revocation acceptance is outstanding.

## 10. Private assistant architecture

There is no private-chat implementation in this change. The reusable execution
infrastructure provides private source resolution, versioned agents, leases,
cancellation and output validation, but cannot substitute for a conversation
domain. The remaining implementation needs owner-scoped conversations/messages,
idempotent submissions, bounded authorized context, deletion fencing, retention
integration, private streaming/cancellation and an independently scoped composer.
Host status must never grant ownership. Database validation is a technical gate
for that work, not an approval to repurpose execution receipts as conversations.

## 11. Public/private context isolation

The new reminder projection never reads private knowledge, notes bodies, transcripts,
chat, captured audio, public Ask history or agent output. Only source titles and
structured state reach the caller. It never writes to chat, decisions, tasks,
activity feeds, memory or LiveKit. No private assistant information can enter this
path because no private assistant execution pathway was added.

## 12–15. Contracts, persistence, dependencies and flags

- Added `FacilitatorSnapshot` / `FacilitatorSuggestion` and strict consumer validation
  of UUIDs, version, scope, recipient, audience, actions, bounds and dates. Public
  audience expansion and invented acceptance actions fail validation.
- Business OpenAPI documents the implemented GET route; generated TypeScript is
  current. This is a snapshot contract, not a durable CloudEvents publication claim.
- **No Prisma/schema/migration changes.** The active schema file is unchanged.
- **No new dependencies or lockfile changes.** Native dependencies/builds remain deferred.
- `FACILITATOR_REMINDERS_ENABLED=false` is the new API default. Only exact `true`
  enables the structured projection in active meeting scopes. It enables no AI,
  speech, transcript processing or keyword capability. No new client secret exists.

## 16. Security and privacy review

Reviewed object/tenant/occurrence authorization, guest exclusions, recipient-only
HTTP delivery, replay, source deletion, conflicting revisions, untrusted titles,
late client responses, origin filtering and bounded resource use. Titles render
as React text; a synthetic HTML injection payload remained text in Chromium.
No model or autonomous tool surface exists in this projection, so source text
cannot override model capabilities or application policy. No raw messages, prompts,
audio, credentials or source bodies are added to telemetry.

Revocation after an authorized read cannot recall already received content. The
client reconciles at five-second intervals; no claim of instantaneous recall is
made. Production/multi-process SSE reliability remains the existing best-effort
process-local model. Real PostgreSQL authorization and deletion assertions remain
unverified locally; mocked browser responses are not database authorization proof.

## 17. Exact validation commands and results

| Command | Observed result |
| --- | --- |
| `bun run test --filter=@vaartiva/api --filter=@vaartiva/web --filter=@vaartiva/contracts` | Passed with normal local socket/browser access: 142 API cases, 63 web cases, 17 contract cases. The web suite includes the new Chromium dismissal/revocation/scope/injection/responsive/axe fixture and existing regression fixtures. |
| `node --import tsx --test tests/facilitator-detector.test.ts` (API directory) | Initial four focused cases actually executed and passed outside the restricted runner; later full API suite includes six cases after contract/measurement additions. |
| `bun run lint --filter=@vaartiva/api --filter=@vaartiva/web --filter=@vaartiva/contracts` | Passed. |
| `bun run typecheck --filter=@vaartiva/api --filter=@vaartiva/web --filter=@vaartiva/contracts` | Passed when run separately from Next.js build. Four graph tasks including design tokens. |
| `bun run build --filter=@vaartiva/api --filter=@vaartiva/web` | Passed. |
| `bun run format:check` | Passed. |
| `bun run architecture:check` and `git diff --check` | Passed. |
| `bun run db:validate` | Passed; no database required. |
| `bun run --cwd packages/contracts generate:check` | Passed. |
| `UV_CACHE_DIR=/tmp/vaartiva-uv-cache uv run --locked pytest -q` (worker directory) | Baseline: 244 passed, one existing Starlette cookie deprecation warning. Worker source was not changed. |
| `UV_CACHE_DIR=/tmp/vaartiva-uv-cache uv run --locked ruff check .` | Passed. |
| `UV_CACHE_DIR=/tmp/vaartiva-uv-cache uv run --locked ruff format --check .` | Passed: 66 files already formatted. |
| `UV_CACHE_DIR=/tmp/vaartiva-uv-cache uv run --locked python scripts/export_openapi.py --check` | Passed. |
| `UV_CACHE_DIR=/tmp/vaartiva-uv-cache uv run --locked python scripts/export_agents.py --check` | Passed. |
| `node --env-file-if-exists=../../infra/.env --test tests/database/facilitator.test.mjs` (API directory) | Failed before fixture setup: `ECONNREFUSED 127.0.0.1:55432`. Zero database assertions passed; no migration or reset ran. |

Initial restricted JavaScript runs failed on listener/browser access; Python's
default cache was read-only. Retrying with normal local access and a temporary uv
cache resolved those environment failures. A concurrent Next.js build/typegen run
collided over generated `.next` files; sequential reruns passed. React purity lint
initially caught a render-time clock read, which was moved into synchronization.
The new browser fixture initially had a temporary bundle-string error; corrected
before its passing run. None of these failures was hidden by disabling a check.

Docker Desktop's daemon socket is absent. The configured PostgreSQL test listener
at port 55432 is unavailable. A different listener exists on 5432, but it was not
substituted for the configured isolated test target. Installed PostgreSQL 16 has no
pgvector extension. No shared/production database was reset or modified.

## 18. Performance validation

The deterministic local fixture projected 100 synthetic sources 1,000 times in
223.45 ms in one observed full-suite run, emitting 2,000 bounded reminders and
making zero provider calls. Timing varies with local load. This measures the pure
projection only, not database/network latency, concurrent users, SFU behavior or
production capacity. No provider cost or speech quality benchmark is claimed.

## 19–21. Limitations, pending approvals and merge readiness

The full five-issue PR is **not merge-ready**. Besides the database validation
failure, VRT-122/123 have the narrower scope described above; VRT-124/125/126 remain
unimplemented. Native integration remains deferred under ADR-0001. There are no
new worker jobs, AI suggestions, production load results or real speech results.

Required approvals before activation remain: new keyword/audio-processing purpose,
approved keyword mechanism, transcript-derived facilitation/publication and any
real-provider/production activation. Proactive speech needs its separate approved
processing/audience policy and integration with existing turn/publication fences.
No broad approval, new retention duration or autonomous capability is requested
or inferred. A working isolated local pgvector test target is required to execute
the new RLS integration fixture and validate future conversation persistence.

### VRT-122 acceptance

- [x] Structured fact taxonomy, bounded priority, revision deduplication, debounce/expiry.
- [x] Unit coverage of scope, origin, conflicts, deletion snapshot and closed scope.
- [ ] Real database authorization/revocation/source-deletion acceptance.
- [ ] Full cooldown/budget processing pipeline and specialized-agent suggestions.

### VRT-123 acceptance

- [x] Validated recipient-private web snapshots using existing invalidation stream.
- [x] Per-tab dismissal, cleanup, unavailable/error/empty states and mobile controls.
- [x] Chromium checks for dismissal isolation, revocation, wrong scope and axe.
- [ ] Durable lifecycle, authorized acceptance and shared/private AI suggestion delivery.
- [ ] Real database-to-browser end-to-end acceptance.

### VRT-124 acceptance

- [x] Unavailable status; no silent enablement or unauthorized audio publication.
- [ ] Host configuration, approved proactive policy, valid interventions and fallback.
- [ ] Concurrency, turn-taking, cancellation and publication-revocation integration tests.

### VRT-125 acceptance

- [x] Unavailable status; no reused transcription consent or new listening path.
- [ ] Approved purpose, explicit opt-in/out ledger workflow and detection mechanism.
- [ ] Phrase, attribution, track replacement, revocation and invocation acceptance.

### VRT-126 acceptance

- [x] Existing private executions remain separate from public Ask and chat.
- [ ] Conversation/message domain, owner-only APIs and idempotent private submissions.
- [ ] Authorized bounded history/context, evidence, private streaming and cancellation.
- [ ] Deletion fences, retention and cross-user/tenant/host isolation tests.
- [ ] Private web panel and navigation/logout cleanup acceptance.

NOT READY — IMPLEMENTATION OR VALIDATION FAILURES
