# Collaborative workspace implementation report

Validation date: 12 December 2026 (Asia/Kolkata). Branch: `work`. No commit, push, merge or deployment
was performed. This report describes repository implementation and local evidence, not production
operational acceptance. The [domain and operating guide](./collaborative-workspace.md) is the detailed
source for policies, limits, lifecycle and recovery semantics.

## 1. Executive summary

Workspace and meeting views now support durable tasks, controlled meeting polls, a shared canvas
proof of concept, private file upload/download, file discussions and authorized mention indicators.
The API remains the sole business-data and authorization owner. Canvas traffic reuses the existing
Hocuspocus/Yjs service; private bytes reuse the existing R2-compatible storage integration. No new
service, queue, production cloud infrastructure, external library upgrade or speculative AI feature
was introduced. Native UI remains deferred under accepted ADR-0001.

## 2. Repository discovery

The initial working tree was clean. Discovery covered root/web AGENTS, runtime manifests, Bun/Turbo,
Prisma and migration history, the PRD/MVP scope, ADR-0001–0007, authorization/RLS, meeting/recovery,
privacy/retention, storage, native recovery and design/accessibility documents. Relevant implementation
included memberships/rosters/admissions, policy and transaction-local authorization, audits, agenda
SSE, notes grants/generations/history, decisions, S3 avatar/export processors, workspace/meeting UI,
OpenAPI generation, and database/browser/collaboration/storage tests. The complete inspected-area
inventory is in the [discovery assessment](./collaborative-workspace.md#discovery-assessment-before-implementation).

Actual owners are `apps/web`, `apps/api` (including every Prisma artifact),
`services/collaboration`, and `services/ai-worker`. Shared packages hold contracts/presets/tokens.
No prior task, poll, canvas, workspace-file, comment, mention or general notification subsystem existed.
ADR-0003 supersedes only ADR-0002's package location. Existing native source/proposed ADR-0005 does
not authorize new native features. No Python code was changed.

## 3. Issue completion

| Issue | Status | Implemented capability and primary source | Evidence and limits |
| --- | --- | --- | --- |
| VRT-080 | Complete within documented registered-member policy | `apps/api/src/modules/task/`, `WorkspaceTask`, shared tasks contracts | Actual PostgreSQL/RLS/API lifecycle, assignment, scope, revision, idempotency, rollback and ordering tests; at most 500 tasks per scope. |
| VRT-081 | Complete for accepted web-first scope; native deferred | `task-board.tsx`, `workspace-collaboration.tsx`, meeting/decision integration | Actual two-browser task creation, assignment, movement and synchronization; component, automated accessibility and 390px layout checks. Keyboard movement, no drag requirement. Physical-device/manual assistive-technology acceptance remains separate. |
| VRT-082 | Complete within documented final-ballot policy | `poll.service.ts`, `poll.routes.ts`, `meeting-polls.tsx`, relational poll models | Real duplicate/vote-close race, deadline, revocation/readmission, recreated membership, result visibility and named/anonymous privacy tests; browser voting. No replacement, cryptographic anonymity or automatic decision finalization. |
| VRT-083 | Complete as a bounded proof of concept | `whiteboard-editor.tsx`, `whiteboard.service.ts`, collaboration `canvas.ts` and server | Actual Yjs convergence, read-only raw protocol, persistence/restart, grants, tombstones, live revocation and browser drawing controls. No enterprise-editor, native, export/history/undo/resize or scale claims. |
| VRT-084 | Complete within documented private-storage policy | `apps/api/src/modules/file/`, `workspace-files.tsx`, `file-discussion.tsx` | Actual Moto bytes, API/RLS, immutable writes, finalization, downloads, upload/delete race, hold/retry/expiry cleanup, mentions and browser workflow. No malware scanner or external notification channel; internal indicators are implemented. Production R2 acceptance remains separate. |

“Complete” concerns the implemented scope and executed gates. It does not imply the deferred native,
provider-specific, physical-device or production deployment checks listed below have been performed.

## 4. Architectural decisions

Relational tasks/polls/files/comments use the existing API client, policy engine, RLS context,
AppError, audit trail and event bus. Business persistence was not moved into shared packages.
Identifier/revision invalidations publish after transaction commit; authoritative refetch handles
lost events. One shared EventSource per artifact scope avoids duplicated browser connections.

Canvas uses native SVG with existing React/Yjs. Excalidraw still needs host-owned collaboration;
Konva still needs tools and reconciliation. Bounded SVG primitives fit this POC without another
library/backend. Shape properties use nested Y.Maps and monotonic deletion markers. Existing notes
commands explicitly exclude WHITEBOARD. Meeting completion fences/drains/flushes all live scoped
canvases together with notes and retains the existing DURABLE_ONLY fallback when unconfirmed.

Files use authenticated bounded multipart API uploads rather than browser presigned writes. The
extra API bandwidth buys immediate current-authority checks, controlled memory bounds and no stale
upload URL overwrite capability. Conditional immutable keys and stored-byte verification protect
finalization. Existing restricted privacy maintenance recovers partial object/database failures.
These decisions extend accepted ADR-0003/0004/0006/0007 and are documented in the operating guide.

## 5. Database changes

Eight new models: WorkspaceTask, MeetingPoll, PollOption, PollBallot, PollSelection, WorkspaceFile,
FileComment and CommentMention. User gains ballot attribution; CollaborativeDocument admits WHITEBOARD.
Five forward migrations, all under `apps/api/prisma/migrations`:

- `20270104000000_workspace_tasks`: task scope, assignment/link constraints, indexes, lifecycle/revision
  guards and RLS helper/policies.
- `20270105000000_controlled_polls`: polls/options/ballots/selections, stable-user uniqueness,
  composite selection constraints, deferred complete-ballot check, narrow submission/results functions,
  frozen options and transactional meeting/occurrence close triggers.
- `20270106000000_whiteboard_documents`: extends the existing typed document domain.
- `20270107000000_workspace_files_and_comments`: scoped metadata, upload declarations/status/revisions,
  idempotency indexes, comments/mentions, RLS, narrowly authorized recipient discovery, maintenance
  leases/backoff, retention holds and cleanup security-event support.
- `20270108000000_collaborative_activity_export`: requesting-user-only artifact attribution/participation
  metadata, under the existing export lease/account lifecycle checks.

The application receives no direct ballot/selection write privilege and no other voters' raw ballot
reads. Cleanup uses function grants, not broad table privileges. Runtime startup verifies the expanded
RLS inventory. Forward migration application, historical upgrades, constraint tests and schema drift
checks execute in disposable databases. No applied migration was rewritten and no developer database
was reset.

## 6. APIs, contracts and events

The [OpenAPI contract](../../packages/contracts/openapi/business-api.yaml) adds 22 paths and 32 schemas;
existing path/schema semantics were compared against the original and preserved. Generated TypeScript
was regenerated and checked. Shared `tasks`, `polls`, `canvas` and `files` exports contain wire contracts,
not persistence or authorization implementations.

- Tasks: GET/POST `/workspaces/:id/tasks`, GET/PATCH `/:taskId`, GET `/events`.
- Polls: GET/POST `/meetings/:id/polls`, PATCH `/:pollId`, POST `/:pollId/vote`,
  GET `/:pollId/ballots` (closed named polls, result-policy audience only), GET `/events`.
- Canvas: GET `/meetings/:id/whiteboard`, GET `/guest/whiteboard`; existing internal generation-bound
  access/snapshot APIs carry trusted document type. Notes history rejects canvas commands.
- Files: workspace `/files` list, `/files/uploads` initialization, `/:fileId` metadata/rename/delete,
  `/content` PUT, `/finalize` POST, `/download` GET, `/comments` GET/POST,
  `/comments/:commentId` PATCH/DELETE, `/mentionable-members` GET; workspace `/mentions` GET;
  file `/comments/:commentId/mentions/read` POST.

Explicit meeting/occurrence scope accompanies artifact operations. Mutations use existing registered
session and same-origin checks, bounded validation/rate limits, server attribution and revision or
idempotency fields. Guests/admission-only viewers do not acquire task/poll/file access. Narrow canvas
read grants reuse admitted guest/read-only audience policy.

Events are minimal `task.changed`, `poll.changed`, `file.changed`, `comment.changed` invalidations.
No poll vote emits a per-voter event. Private artifact identifiers are excluded from admission-only
agenda subscriptions. Events remain process-local/best effort, with canonical reconnect reconciliation.

## 7. Tasks

Scopes never widen implicitly. Workspace lists omit confidential meeting tasks. Current durable roster
members retain actionable meeting tasks after completion. Creators edit their own text/links/due time;
workspace owners/admins or meeting hosts/co-hosts assign, set priority, reorder/archive and reopen.
Assignees transition active assigned tasks. Removed identities remain historical attribution only.
TODO/IN_PROGRESS may finish/cancel; managers reopen terminal tasks to TODO. Completed timestamps are
server-owned. Decision/agenda links must match the same occurrence. An explicit decision action creates
a linked task; it does not silently derive tasks from prose.

Per-scope advisory locks, expected revisions, anchor IDs/revisions and atomic displaced-row revisions
protect movement. Paginated subsets are never treated as complete board order. Counts are independent
of loaded cards. Bounded filters cover status, priority, assignee, creator, search, archive, overdue,
upcoming deadlines and due-time range. Due values are absolute instants with a labeled local-time form.

## 8. Polls

Voting requires active registered workspace membership, durable meeting role, IN_PROGRESS scope,
nonterminal occurrence, open poll and unexpired deadline. If admission history exists, the latest scope
admission must be ADMITTED and unexpired. Revocation is checked dynamically. Stable User ID uniqueness
prevents another ballot after membership recreation or another device connection. Final ballots cannot
be replaced. Same-request/choice retries reconcile lost responses.

Meeting-share then poll-update locks serialize voting, closing and meeting completion. Membership and
admission share locks serialize revocation against submission. The SQL entry point derives voter identity
and writes all selections atomically; complete-ballot constraints reject partial commits. Poll options
freeze at opening. End closes open polls and cancels drafts in the lifecycle transaction.

Anonymous participant/host APIs expose only aggregates after closure under AFTER_CLOSE or HOST_ONLY.
Identity remains stored for uniqueness; administrators can correlate it. This is not cryptographic
anonymity. Named closed polls have a separate paginated identity/selection view under the same results
policy. Anonymous endpoint requests return unavailable. Multiple-choice percentages use ballots as
denominator, may sum over 100%, and do not invent participation percentages.

## 9. Whiteboard

One canonical document per meeting/occurrence/type reuses existing uniqueness. The canvas has pen,
rectangle, ellipse, line and text objects, color/stroke controls, selection, move/delete, pan/zoom and
authenticated ephemeral cursors. Different objects/properties converge via Yjs; same-property concurrent
writes use Yjs ordering. Stable UUID ordering determines layers. Monotonic tombstones suppress stale
recreation. Object/stroke previews stay local until a completed action commits.

The daemon validates real candidate updates before applying; the API independently validates durable
snapshots. Limits are 1,000 objects, 5,000 tombstones, 2,048 points/stroke, 100,000 total points,
500 text units, 256 KiB/update and 2 MiB/document. Presence has server rate/identity/entry bounds and
safe authenticated fields. Read-only protocol writes are rejected even with forged clients. Per-message
reauthorization and live read checks reject revoked grants; authorized peers continue saving.

Persisted snapshots recover after an actual daemon restart. Ordinary unsaved crash loss remains the
existing up-to-five-second debounce window. Coordinated meeting end makes canvas read-only and flushes
accepted changes when confirmed. Multi-daemon synchronization, scene export, undo/redo, resize, canvas
history and nonvisual spatial parity are outside this POC.

## 10. Files

The browser hashes, reserves, uploads and finalizes explicitly. Server-generated immutable private keys,
conditional puts, cryptographic digest/size/type verification, format checks and post-I/O authorization
protect READY publication. Attachment downloads reauthorize and never reveal object keys or signed URLs.
There are no stale browser write grants. Downloaded bytes cannot be remotely recalled.

The default 10 MiB limit (maximum configured 20 MiB), quota reservations, active-record cap and pre-buffer
upload lease bound admitted work. Deployment concurrency/request limits remain necessary. Format checks
are not malware scanning; PDF active content is not certified safe. No in-browser file execution or
inline HTML preview is added. Leased, verified deletion retains recoverable metadata on failure.
Expired pending uploads are cleaned through `files:cleanup`; READY files have no unapproved age purge.
Retention holds and existing shared-artifact account closure rules remain in effect.

## 11. Comments and mentions

Plain escaped comments have immutable author identity, revision/idempotency controls and soft deletion.
Per-file serialization and bounded pagination prevent silent conflicts/unbounded lists. Explicit mention
membership IDs are checked for independent current access, both in service validation and a SQL trigger.
File-scoped identity discovery does not grant general meeting roster access. Persistent internal
indicators use a unique comment/recipient join and recipient-only mark-read. Retaining a mention during
edit preserves read state. Deleted files/comments and revoked memberships hide indicators. No email,
push, automatic sharing or invented delivery-success state exists.

## 12. Frontend integration and accessibility

Workspace detail has explicit Tasks/Files and meeting/occurrence selection. Meeting detail includes all
four features; decision cards offer linked tasks. The canvas editor loads on demand. Forms expose busy,
read-only, conflict, loading, empty, failure and recovery states. Mutations are single-flight, idempotent
creation IDs survive response loss, and drafts survive failures. Successful refetch clears transient
load errors without erasing mutation conflicts. Selected mentions fetch one file's metadata, rather than
loading all file pages. Missing/deleted selected resources close the discussion safely.

Native selects, labeled forms, fieldsets/legends, live statuses, keyboard movement and text results
provide accessible controls. Actual browser Axe checks cover new panels plus notes/history/decisions;
390px layout is checked for overflow. Automated checks do not establish screen-reader or physical touch
acceptance. No native code was added; accepted web-first deferral and native recovery documents remain.

## 13. Configuration and deployment

No new external package or version upgrade. Collaboration declares the existing internal contracts
package. Bun lockfile changes only that workspace dependency.

- `WORKSPACE_FILE_MAX_BYTES`: default 10 MiB, maximum 20 MiB.
- `WORKSPACE_STORAGE_QUOTA_BYTES`: default 100 MiB, maximum 2 GiB.
- `WORKSPACE_UPLOAD_TTL_SECONDS`: default 1,800; range 60–3,600.

Existing R2/Moto storage credentials stay server-side. Web proxy maximum is 21 MiB for multipart overhead.
Run forward migrations with the migration owner; retain restricted runtime/auth/maintenance roles.
Schedule `bun run files:cleanup --batch=10` using existing deployment job machinery and
`PRIVACY_DATABASE_URL`. CI now supplies Moto to database/browser tests. Production still requires a
single collaboration daemon per document set and API-local event limitations must be respected.
No production R2 bucket, credential, permission or infrastructure was modified.

## 14. Executed validation

All commands ran from the repository root with Bun 1.3.14 and Node 24 on local Linux. Tests used a
separate pgvector PostgreSQL 17 container on 55436 and Moto 5.2.6 on 55437, random databases/roles/buckets,
and real Chromium/Yjs clients. Existing developer containers/data were not used or reset. The two disposable containers were removed
after the final successful run.

| Command | Actual outcome |
| --- | --- |
| `bun install --frozen-lockfile` | Passed; 1,265 installs checked, no dependency changes. |
| `bun run architecture:check` | Passed source ownership boundaries. |
| `bun run db:format`, `bun run db:validate` | Passed Prisma format and validation. |
| `bun run lint` | Passed all five declared runtime/contract targets; final run executed API/collaboration/web and reused two earlier successful cache results. OpenAPI valid. |
| `bun run typecheck` | Passed all six declared targets; final run executed API/collaboration/web and reused three earlier successful results, including actual Prisma generation and Next route types. |
| `bun run test` | Passed 180 tests: API 101, web 49, collaboration 8, contracts 16, existing mobile 6; zero failures. |
| `bun run db:test` with isolated `TEST_DATABASE_URL` and Moto env | Passed 10 tests, zero failures/skips; about 87 seconds. Includes migration/constraint/drift tests and large API/RLS/browser integration assertions. |
| Final focused `node --env-file-if-exists=infra/.env --test apps/api/tests/database/rls.test.mjs` with isolated env | Passed one integrated test with zero failures/skips in about 79 seconds, including actual canvas session revocation, rejection of reused grants, nested Yjs validation and durable continuation by authorized peers. |
| `bun run storage:bootstrap`, `bun run storage:test` with isolated Moto env | Passed bootstrap and two storage/privacy processor tests; zero failures/skips. |
| `bun run --cwd packages/contracts generate`, `generate:check` | Regenerated and verified current TypeScript. |
| `bun run format:check` | Passed repository formatting after focused fixes. |
| `bun run build` | Passed API, collaboration and optimized Next.js build; three targets executed, no cache hits; 14 web pages generated. |
| `bun run build --filter=@vaartiva/api --filter=@vaartiva/collaboration` after final input hardening | Passed both server build targets; both actually executed. |
| `git diff --check` | Passed whitespace review. |

Earlier failures were fixed and rerun: non-host mention lookup was blocked by manager-only roster RLS;
Prisma rejected nested unchecked mention fields; export fixtures had an invalid key and retained active
request; a browser assertion could match an unsubmitted textarea; a new schema used OpenAPI 3.0
nullable syntax in a 3.1 contract. The final results above do not count failed runs as passing evidence. Final review also added full image
decoding and rejection of plain JSON objects masquerading as nested Yjs maps, with actual-byte/CRDT tests.
The first concurrent web build encountered Next type-output contention; the isolated production build
passed after browser development processes stopped. Restricted-sandbox Node runner output that only
listed file-level tests was not accepted as evidence; actual named tests ran with local process/socket
permissions. No R2 production smoke or native/physical-device test was run.

The existing database suite exercises agenda, media lifecycle/token permissions, chat, notes restore,
decisions and recovery alongside new artifacts. It starts actual API/web/collaboration processes.
This does not prove real LiveKit A/V provider operation or Redis availability; no live A/V or Redis
integration test was added or claimed. Python targets were unchanged and were not rerun.

## 15. Manual verification

Use the repository's existing local database-role/bootstrap, Moto and auth instructions in
[API README](../../apps/api/README.md), [infra README](../../infra/README.md) and
[collaboration README](../../services/collaboration/README.md). Apply migrations to a chosen development
database with `bun run db:migrate:deploy`; do not run a reset. Bootstrap Moto with
`bun run storage:bootstrap`. Start API/web and `bun run dev:collaboration` with matching grant secrets,
control URL and private storage configuration. Sign in two current members in separate browser profiles,
assign both to the same durable meeting roster, and start the meeting through the existing media flow.

1. Open workspace detail → Tasks. Create an unassigned task; verify it appears in the other profile.
   As manager assign a registered eligible member, set priority and due time; the assignee changes its
   status. Use the status select and Move up; submit an old revision from another profile and verify
   conflict/review rather than silent overwrite. Filter by creator, assignment, due range and status.
2. Open a meeting decision card and use Create linked task. Review the form and submit. Verify the
   task's decision link and that the workspace-wide list does not disclose it. Remove roster access
   from another current workspace member and verify private tasks remain unavailable.
3. In meeting polls create two options with participant-anonymous/AFTER_CLOSE, open it, vote in each
   profile, then attempt a new request/choice from the same user in another device/profile. It must be
   rejected; replaying the identical request reconciles. Close as host. Check aggregate counts and no
   named ballot retrieval. Repeat with a named poll and HOST_ONLY; only the permitted host results
   audience may use View named ballots. Revoke an admission and verify voting stops.
4. Open whiteboard in both profiles. Draw different objects concurrently, change different properties,
   add text, select/move/delete, and verify convergence. Disconnect/reconnect one profile. Wait for
   durable save, stop/restart only the collaboration daemon, and verify durable objects recover. Treat
   the up-to-five-second unsaved interval as lossy. An admitted read-only viewer must lack write tools;
   a raw attempted update must not reach another client. Revoke an editor session and verify no later
   update persists; authorized peers must continue editing.
5. Choose Files in workspace or the meeting file panel. Upload a small supported UTF-8/PDF/PNG/JPEG
   file; observe checking → upload → stored verification → READY. Download from the second authorized
   profile and compare bytes. Interrupt after upload before finalization, refresh and Retry file
   verification. A changed file/declaration must fail; an existing finalized object must not overwrite.
6. Open comments, post text and search at least two characters for a mention. Select an eligible
   identity and submit. The recipient sees an internal indicator, opens it and marks it read. Edit
   while retaining the mention; it must not re-notify. An unrostered workspace member must not appear
   in meeting file suggestions or access the resource by guessed ID.
7. Revoke a membership/session while the file discussion is open. Subsequent metadata/download/comment/
   indicator requests must fail and refetch removes protected content. Already downloaded local bytes
   cannot be recalled. Delete a file; simulate storage unavailability and verify DELETING/202 with no
   downloads, then restore storage and run `bun run files:cleanup` with the restricted privacy role.
   Expired abandoned uploads should also be removed; a retention-held file must remain protected.
8. Take a client offline while another changes tasks, closes a poll, draws and comments. Reconnect,
   foreground/refresh and verify canonical data, no duplicate mutation and canvas convergence. Repeat
   after access revocation: reconnect must not restore unauthorized resource access.

## 16. Security review

Verified: tenant/meeting isolation, explicit registered/guest boundaries, server-owned attribution,
revision conflicts, creation replay, rollback without events, final-ballot uniqueness, anonymous-result
privacy, closed named-result policy, protocol read-only enforcement, generation fencing, live revocation,
actual durable recovery, private conditional object writes, integrity verification, recoverable cleanup,
retention holds, eligible mentions and requesting-user-only export metadata. No raw comment bodies,
canvas bytes, anonymous selections with identities, credentials, signed URLs or storage keys are placed
in new public events/logs. Failure logs use resource IDs and low-cardinality reason codes.

Known limits: database administrators can inspect anonymous ballot identity; no malware scanner exists;
PDF signatures are not a security certification; admitted concurrent uploads still consume API memory;
browser downloads cannot be recalled; no multi-instance event fanout or multi-daemon canvas coordination
exists; shared-content erasure/retention follows existing policy rather than an invented duration.
Production provider semantics, operational scheduling and human acceptance must be verified separately.

## 17. Remaining work

Native UI is deferred under accepted ADR-0001; physical touch/accessibility acceptance, R2 conditional
write/retention smoke evidence, live LiveKit A/V/Redis operational checks, deployment job scheduling,
production concurrency/load measurements and any future notification delivery channels remain outside
local evidence. Canvas enterprise features and cryptographic polling anonymity were not part of this
bounded implementation. No external notification channel or scanner was fabricated. Scale benchmarks
were not performed; local test timings are regression observations, not capacity claims.

## 18. Git summary and suggested review boundaries

Changes remain uncommitted in the shared working tree: 88 tracked-modified/new files, including this report and the domain guide. New work is owned by the existing API, web,
collaboration and contracts packages; no top-level package/service was created. Five forward migrations,
eight relational models, shared wire contracts/OpenAPI generation, API policy/RLS, web panels,
collaboration validation/flush integration, maintenance script/CI config, tests and documentation form
the change. Existing notes/history/decision/media queries were narrowed by document type where needed.

Suggested logical commits, with generated contract changes accompanying their owner:

1. Tasks domain, RLS, API and lifecycle/concurrency tests (VRT-080).
2. Shared task board, decision integration and browser/component tests (VRT-081).
3. Controlled polls, stable voter identity, privacy/results and UI/tests (VRT-082).
4. Typed Yjs canvas, authorization/persistence/completion and actual-client tests (VRT-083).
5. Private files, verified storage lifecycle, comments/mentions, cleanup/export metadata and tests (VRT-084).
6. Integrated operating documentation, CI environment and final evidence.

No automatic commit, push, merge, infrastructure change or deployment is authorized by this report.
