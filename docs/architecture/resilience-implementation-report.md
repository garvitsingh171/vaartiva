# VRT-065 / VRT-077 / VRT-078 / VRT-079 implementation report

Date: 2026-12-12. Working branch: `work`. No push, merge, deployment, production migration or
existing-data reset was performed. Status below distinguishes feature behavior from release gates.

## 1. Executive summary

The web meeting experience now revalidates business access after media recovery and keeps notes
recovery independent. Notes have immutable full-update versions, plain-text previews, safe
pre-restore checkpoints and generation-fenced recovery. Structured decisions persist independently
of notes, with explicit lifecycle, revisions, eligible ownership, agenda links and transactional audits.
Responsive cards, forms, history, confirmations and live invalidation use the existing meeting UI.

## 2. Repository discovery

The initial tree was clean. HEAD merged VRT-075 agenda/notes work after VRT-068 engagement/handoff.
No branch switch was needed. Runtime ownership follows accepted ADR-0003: Next.js web, Express/API
Prisma, independent Hocuspocus, and unchanged Python worker. Existing admission, guest identity,
meeting/occurrence, media, chat, agenda, policy, RLS and audit implementations were reused.

The complete inspected-doc/code inventory, existing limitations and VRT-076 discovery are in
[the operating contract](./meeting-recovery-and-decisions.md#discovery-and-ownership). Only root
AGENTS.md existed initially; Next.js generated apps/web/AGENTS.md during validation, and its installed
client-component, rewrite and Playwright guides were inspected. ADR-0005 is still Proposed; accepted
ADR-0001 continues to defer native activation and artifact UI.

## 3. Issue-by-issue status

The status below covers the **web/API scope explicitly confirmed by the user on 2026-12-12**.
Native remains deferred and automatic age-based deletion remains disabled by that confirmation.
Deployment-specific production acceptance, physical-device checks and the platform-wide
shared-content review process remain release/operational gates, rather than unfinished web screens.

| Issue | Status | Implemented / evidence | Deliberate scope and deployment limits |
| --- | --- | --- | --- |
| VRT-065 | Complete for agreed web/API scope | SDK-managed media recovery, bounded business reconciliation/cancellation, real two-client SFU restart, independent notes lifecycle, current-authority checks before notes sync, live session revocation and continued persistence for authorized peers. | Native deferred. Intended production LiveKit token-revocation behavior and physical-device/network acceptance require that deployment and devices. |
| VRT-077 | Complete for agreed web/API scope | Immutable full-update history, creator names, previews, checkpoint triggers, fenced/idempotent restoration, crash/rollback/concurrency/capacity tests, current-authority checks and end-of-meeting write denial, approved-policy/hold retention and personal attribution exports. | Automatic age-based deletion disabled by user. Shared-content body export/redaction and whole-meeting/workspace purge follow the existing policy-review boundary; this feature does not invent those rights. |
| VRT-078 | Complete for agreed API scope | Relational occurrence register, permissions, owner/agenda validation, finalization/archive, revisions, request idempotency, after-commit events, audits, paginated filtering/search and personal attribution export. | One API event process unless shared fanout is added; the existing shared-content policy governs full artifact purge. |
| VRT-079 | Complete for agreed web scope | Responsive cards/forms/filter/search, contextual actions, conflict handling, read-only access, event/reconnect convergence, post-meeting view, creator/history presentation, keyboard checks and real-browser automated WCAG checks. | Native deferred by user. Synthetic-browser checks do not certify physical devices or every assistive technology. |

The initial Partial labels combined implementation gaps, native deferral and production acceptance.
The follow-up closed concrete code gaps: per-sync/live notes authorization, completion write denial,
revoked-writer persistence fallback, creator display, automated accessibility and personal metadata
export. The completion status is not a claim that deferred native work or production operations ran.

Key files:

- Recovery: `packages/contracts/src/room.ts`, `apps/web/src/lib/meeting-recovery.ts`,
  `apps/web/src/components/meeting-media-connection.tsx`, API `media.service.ts`.
- History: API `notes-history.service.ts`, `notes-history.routes.ts`, `agenda.service.ts`,
  `collaboration-grant.ts`, `collaboration.routes.ts`; daemon `src/server.ts`; web
  `meeting-notes.tsx`, `notes-history.tsx`.
- Decisions: API `decision.service.ts`, `decision.routes.ts`, `authorization/policy.ts`,
  `agenda.events.ts`; shared `decisions.js` / declarations; web `meeting-decisions.tsx` and meeting
  details, registered join and guest join integration.
- Evidence: API `tests/database/notes-history.assert.mjs`, `decision.assert.mjs`, `rls.test.mjs`,
  focused policy/config/history tests; web recovery/card tests, real provider tests and
  `meeting-browser.assert.mjs` (plus supplemental local SFU helper).

## 4. Reconnection architecture

LiveKit retains ownership of signaling/ICE/track reconnection. Vaartiva keeps the Room instance,
uses `recovering` until authoritative API lease/access checks succeed, and invalidates business
resources afterward. API retry has six attempts/five bounded exponential jitter waits. Leave,
unmount, terminal SDK reasons and generation cancellation dominate late callbacks. Terminal HTTP
failures do not retry. Explicit handoff remains the existing policy; logical admission identity is
not recreated on a transport reconnect. Fresh manual joins do not turn previously disabled devices
back on. Muting remains available while business recovery is incomplete.

Notes use a separately owned Hocuspocus websocket, bounded transport attempts, single-flight grant
lookups, and explicit provider attachment. Same-generation manual retry preserves the Y.Doc and
pending changes; a changed generation/capability discards the retired binding. Document sync and
durable-save confirmation are separate statuses. See [ownership and timings](./meeting-recovery-and-decisions.md#recovery-ownership).

## 5. Versions and recovery

Versions are independent binary Yjs v1 full updates with hashes, document-local monotonic numbering,
generation, durable revision, reason, creator ID, current creator display name, optional label, size and creation time. Metadata
pages omit snapshot bytes. Plain-text previews use an independent Y.Doc, never the active provider.

The single daemon fences and drains writes, serializes/flushes accepted state, then invokes one API
transaction. That transaction creates PRE_RESTORE, replaces bytes, advances generation/revision,
records a request receipt and appends audit evidence. Its commit is the durability boundary.
API persistence takes the same lock before generation validation. Old grants/names never bind to
new generations. No durable in-progress flag can freeze a document after a crash. Every sync message revalidates current API authority before application; live read authority renews every five seconds. Completed meetings reject existing edit grants. Persistence uses active editor grants independently, so revoking one editor does not block valid peers. Unchanged durable documents skip redundant persistence during shutdown. Same-request
retry resolves a lost response through its receipt.

History capacity is 50; automatic checkpoints pause at capacity while current persistence continues.
Approved existing privacy maintenance can clean eligible historical entries while preserving the
latest/current pre-restore state and holds. Installed expiry remains DRAFT. A completion flush is
attempted before the final lifecycle checkpoint; outages report DURABLE_ONLY without blocking media
shutdown. See [the workflow and retention contract](./meeting-recovery-and-decisions.md#notes-versions-and-recovery).

## 6. Decision register

Registered durable participants may propose text. Hosts/co-hosts manage, assign, finalize and archive
while the occurrence is open. Admitted guests/registered viewers only read their current occurrence.
Removal/revocation denies subsequent reads. Durable roles retain read-only post-meeting access.
Owner assignment grants no authority; creator, owner and finalizer remain distinct.

PROPOSED/DEFERRED can be finalized; ACCEPTED/REJECTED can only become SUPERSEDED. Final text cannot
be silently rewritten. Every update needs the current revision. Proposals use request UUID and input
digest. SQL and API guards enforce scope/lifecycle; audit and mutation commit together, followed by
minimal invalidation events. Lists are bounded at 20, use stable creation-time/UUID ordering and
support status, owner, agenda, archive and text filters. API and event details are in
[the operating contract](./meeting-recovery-and-decisions.md#decision-register) and OpenAPI.

## 7. Frontend changes

Added recovery status/retry feedback, independent notes connection/durable status, bounded history,
manual checkpoint label, safe preview, native browser confirmation, pending/error feedback and
recovered-generation notification. Decision cards display status, owner, related agenda, time and
expandable rationale, with capability-driven forms/actions. Conflicts preserve drafts and refetch
records; mutations use a synchronous submission guard. Cards escape untrusted text. Labels,
headings, live regions, keyboard focus, text statuses and 44 px actions support accessibility.
Recurring meetings require an explicit occurrence before displaying artifacts.

## 8. Database changes

All migration files that existed before this feature are unchanged. Six forward migrations were added:

1. `20261229000000_notes_version_recovery`: generation column/check; DocumentVersion full snapshots,
   digest/size/reason/revision checks, document foreign key, document/number uniqueness and list
   index; immutable runtime history grants/RLS; DocumentRecovery receipt table, checks/index/RLS.
2. `20261230000000_meeting_decisions`: MeetingDecision, scoped workspace/meeting/occurrence and
   membership foreign keys, optional agenda SET NULL, request uniqueness, list index, field checks,
   update timestamp and owner/agenda/scope integrity trigger; read/propose/manage RLS.
3. `20261231000000_notes_history_retention`: DOCUMENT_VERSION draft category, trigger/hold category
   constraints, and extension of existing bounded preview/execute maintenance functions. No broad
   privacy table grant or automatically approved duration.
4. `20270101000000_artifact_integrity`: immutable document scope/monotonic manager-controlled
   generations, decision revision/lifecycle/finalizer/finalized/archived guards, and revision
   invalidation when an agenda link is removed.

5. `20270102000000_live_document_authorization`: narrows collaborative write authorization to
   active meetings; the API also enforces occurrence closure before admitting synchronization.
6. `20270103000000_personal_collaboration_export`: narrow privacy-role helper for lease-bound,
   account-scoped checkpoint/decision attribution metadata; no shared text or binary contents.

The schema was regenerated and checked against an isolated migrated database. No migration reset,
applied-history rewrite, globally disabled RLS, new business persistence package or destructive
production operation occurred.

## 9. Dependencies and configuration

- API runtime Yjs 13: validate historical full updates and render bounded plain-text previews.
- API dependency on the existing contracts workspace: one shared decision lifecycle.
- API test Hocuspocus provider 4: actual client/server/PostgreSQL recovery tests.
- Web test Playwright 1.66.0 and axe 4.14.1: real Chrome flows and automated accessibility checks. Existing browsers or the browser installer are used.
- Existing SDK versions were retained. Bun changed where existing common dependencies are hoisted;
  it did not introduce an unrelated SDK upgrade.
- API `COLLABORATION_CONTROL_URL`: existing daemon's private HTTP origin, HTTPS in production.
- API `NOTES_CHECKPOINT_INTERVAL_SECONDS`: 60 default, validated 30..3600.
- Existing grant secret/API URL/browser websocket URL retain their established ownership.
- Supplemental `LIVEKIT_TEST_IMAGE` selects an explicitly owned loopback test SFU; no production
  Compose service was added. Default web/API development still excludes native toolchains.

## 10. Validation results

Executed final commands:

| Command | Result |
| --- | --- |
| `bun install --frozen-lockfile` | Passed; no dependency changes |
| `bun run --cwd packages/contracts generate:check` | Passed; generated types current |
| `TURBO_FORCE=true bun run check` | Passed; format, boundaries, 5 lint tasks, 6 typecheck tasks, 5 test tasks, 3 build tasks; no cached tasks |
| Workspace tests inside `check` | API 93, web 40, contracts 16, collaboration 4, existing mobile 6: **159 passed, 0 failed** |
| `LIVEKIT_TEST_IMAGE=livekit/livekit-server:v1.13.10 TEST_DATABASE_URL=<disposable-local-test-db> bun run --cwd apps/api db:test` | **Passed: 10 top-level database/integration tests, 0 failed, 0 skipped; 80.6 s**, including real SFU, response-loss, live revocation, clean shutdown, metadata export and accessibility assertions |
| `bun run db:validate` | Passed |
| `bun run db:migrate:deploy` on disposable base database | Passed; full migration tests also verify repeat deployment |
| `bun run db:migrate:status` | Passed; all 36 migrations applied and up to date |
| `bun run db:diff:check` | Passed; no difference detected |
| Existing Moto `storage:bootstrap` / `storage:test` | Passed; **2 tests, 0 failures**, including storing and deleting the new export archive |
| `git diff --check` | Passed |

The database suite uses isolated databases and real restricted business/auth/worker roles. Its
10 top-level tests include numerous assertions for the three Chrome contexts, actual provider
synchronization, save-response loss after commit, before/after-commit hard crashes, competing
restores, stale writes, rollback, capacity, history pagination, retention holds and live completion
checkpoints. The SFU helper actually restarts a versioned, labeled loopback container and checks
muted microphone, disabled camera and exactly two participant identities after recovery. No
production service or existing database is used.

Final measured browser run: **3 clients**, **390 px** mobile width, decision reconciliation
**194 ms** after online, total browser scenario **48,324 ms** including supplemental media.
Real LiveKit v1.13.10 restart recovery: **21,960 ms**, **2 media clients**, microphone muted,
camera off, and exactly two participant identities. Tiny notes checkpoint: **430 ms**, **34 bytes**.
These are local fixture measurements, not production latency/throughput guarantees.

The final save-response fault injection destroys the HTTP response only after PostgreSQL commits.
The daemon reauthorizes and merges the authoritative state, adopts its revision, and completes the
checkpoint without a stuck persistence conflict. At most two reconciliation retries are allowed;
generation reauthorization prevents this path from crossing a restore boundary. The full suite,
including stale-generation writes and hard crashes, passed with this regression enabled.

Initial failures were corrected, not skipped: sandbox socket restrictions required normal local
socket access; the sandboxed Next build could not parse a TypeScript subprocess (the production
build passed with normal process access); real Chrome found buffered SSE and missing explicit
provider attachment; an offline API error incorrectly stopped notes; recurring completion used a
forbidden media-table read; test fixtures needed isolated cleanup queue handling; and the initial
SFU host-network probe was replaced with published loopback ports. A resumed test attempt found its
disposable database had been removed and failed to connect; that fixture was recreated and the
suite rerun. The final results supersede those intermediate failed attempts. Python processing was unchanged and its separate suite was not rerun. Object-storage/privacy processing was rerun against Moto after the export addition.

## 11. Manual verification

The exact local sequence is in [manual verification](./meeting-recovery-and-decisions.md#manual-verification):
network interruption/retry, leave cancellation, removal during reconnect, labeled checkpoints,
preview, two-editor restore, stale offline reconnect, daemon crash/restart, decision proposal,
revision conflict/finalization, cross-client invalidation and post-meeting retrieval. Repeat media
and device tests against the intended LiveKit deployment; headless synthetic devices do not prove
physical microphone, camera, output-device, screen-share or mobile OS behavior.

## 12. Security review

Verified with actual restricted PostgreSQL roles and API authentication: scoped decision/history
reads; admission-only history exclusion; guest mutation denial; removed-principal denial; version
immutability; cross-document version rejection; cross-meeting decision rejection; scoped owner/agenda
validation; stale generation persistence rejection; stale revision conflicts; transactional rollback
and no event on failed mutation; service authentication; holds and approved-policy purge boundaries.
Binary snapshots and private decision bodies are absent from event/log payloads and version lists.
Credentials remain in memory and server-only configuration; no local notes cache was added.

Remaining release risks: provider-side media stale-token rejection/removal requires the intended production deployment; notes now revalidate before sync and every five seconds for live readers (plus the bounded API deadline). One daemon per document set and
process-local API fanout remain; full shared-content deletion/redaction/body-export/backup workflows remain policy-reviewed; personal collaboration attribution export is implemented; no legal retention policy was silently approved.

## 13. Remaining work

Native UI/recovery stays deferred. Validate intended browsers/devices, physical media permissions,
screen capture restrictions and the actual production LiveKit revocation/transport path. Approve a
retention duration through the existing process before enabling cleanup. Obtain reviewed scope/rights before implementing or operating full shared-artifact deletion/redaction/body-export and restored-backup reconciliation. Personal attribution exports are implemented and tested. Add
shared event fanout/document coordination before multi-replica deployment; sticky sessions alone
would not provide consistency. History now shows current creator display names without introducing a separate historical identity directory.

## 14. Git summary

Changes remain uncommitted on `work`. Recommended review/commit order: web/API recovery and tests;
notes schema/generation/daemon/history/retention plus evidence; decision model/policy/APIs/contracts;
web cards/integration/browser evidence and operating documentation. Review generated OpenAPI types
with their source and apply all forward migrations before a coordinated API/daemon/web rollout.
Next.js generated apps/web/AGENTS.md while starting the real web app; it is retained with its guidance.
No push, merge or deploy was performed. The disposable PostgreSQL/SFU fixtures were cleaned up; the pre-existing local stack was not modified.

## Follow-up scope confirmation and manual prerequisites

The user explicitly chose to keep native deferred and keep automatic age-based deletion disabled.
No further manual input is required to use or review the completed web/API feature locally.
The report's production gates remain factual: actual production SFU/proxy credentials are needed
to validate that deployment's stale-token enforcement, physical devices are needed to accept
hardware/OS/assistive-technology behavior, and destructive shared-content/backup operations need
the existing reviewed policy. None of those checks was falsely marked as executed or silently
approved. The local suite uses a real SFU with synthetic devices and automated accessibility; it
also proves current API/notes authorization with an actual revoked session, plus metadata-export
isolation under the restricted privacy role. During follow-up, one test fixture exceeded signup
rate limits and was changed to use a separate real session instead; another run exposed redundant
post-completion persistence during teardown, which was fixed and rerun with a clean-exit assertion.
The automatic approval review for a combined migration check timed out; its narrower allowed retry
succeeded. No permission blocker remains.
