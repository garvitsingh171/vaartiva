# Collaborative workspace implementation

## Discovery assessment (before implementation)

The initial working tree was clean on branch `work`. Runtime ownership is Next.js/React 19 in
`apps/web`, Express/Prisma 7/PostgreSQL in `apps/api`, Hocuspocus 4/Yjs 13 in
`services/collaboration`, and uv/Python in `services/ai-worker`. Contracts, design tokens and
TypeScript presets are the existing shared packages. No task, poll, canvas, workspace file,
comment, mention, or general notification implementation was found. No transactional event
outbox or Redis business persistence exists.

Existing models include workspace memberships, durable meeting participants, occurrence-scoped
admissions, guest identities, media device claims, persisted chat, agendas, collaborative
documents/state, document generations/versions/recovery, and decisions. Meeting roles and active
workspace membership are independent requirements. Admission-only audiences have read-only current
artifacts; guests do not acquire registered memberships. API policy evaluation, transaction-local
authorization context, RLS helpers, audits, AppError, rate limits and validation are reusable.

Notes use signed 90-second generation grants, per-message reauthorization, five-second live read
checks, and API-owned full Yjs snapshot persistence. One collaboration daemon per document set
and process-local, occurrence-scoped SSE invalidations are current constraints. Clients refetch
on reconnect/online/foreground. The S3 SDK and private R2/Moto configuration support avatars and
privacy exports; no general file lifecycle exists. There is no malware scanner or external mention
notification channel. The workspace experience and meeting media panels are integration points.
Native source exists, but ADR-0005 remains proposed and accepted ADR-0001 still defers new native UI.

Inspected guidance: root and web AGENTS, README, root/runtime manifests, Bun lockfile, Turbo,
architecture README/database/authorization/workspaces/guest/authentication/meeting/recovery/storage
documents, ADR-0001 through ADR-0007, PRD and MVP scope, retention/deletion/privacy schedule,
native README/restoration references, design accessibility/tokens, Compose/env validation and CI.
Inspected implementation: Prisma schema and forward migration history; database client, RLS context
and membership repositories; auth and guest middleware; policy/audit/rate limits; meeting admission,
media lifecycle, engagement, agenda, decisions, notes history and collaboration routes; storage
client/avatar/privacy processors; contracts/OpenAPI generation; workspace/meeting/notes/decision UI;
API/database/storage/web/collaboration tests.

Sequence: (1) relational tasks, permission/lifecycle/concurrency APIs and database tests;
(2) responsive workspace and meeting task boards; (3) transactional controlled polls and UI;
(4) typed canvas on existing generation-scoped collaboration; (5) workspace files/comments/mentions.
Add forward migrations only. Validate each runtime with Bun, use isolated local databases and Moto,
and preserve existing developer data. No production infrastructure changes or automatic publication.

Main risks: meeting-to-workspace confidentiality expansion, stale assignment authority, concurrent
reorders/vote-close races, anonymous ballot disclosure, stale canvas generations, untrusted uploads,
object/database partial failures, revoked mention recipients, and unapproved retention durations.
Tests must use real PostgreSQL constraints/RLS, real Yjs updates and actual Moto bytes where those
guarantees are claimed. Native, physical-device and provider-specific checks require separate evidence.

## Tasks (VRT-080/081)

`WorkspaceTask` belongs to a workspace and optionally a meeting/occurrence. The scope is immutable;
there is no implicit promotion or sharing operation. Workspace lists deliberately omit meeting
records. Meeting tasks remain actionable after completion for active members of the durable roster.
Admission-only viewers and restricted guests cannot read or own tasks. A revoked membership/session
fails the existing RLS helpers. Historical creators/assignees remain for attribution; removed assignees
are displayed inactive and gain no continuing authority. Shared records survive account closure under
the existing shared-artifact retention policy. No automatic age-based deletion is enabled.

| Actor | Read/create | Edit text, due time, authorized links | Assign/priority/order/archive | Transition |
| --- | --- | --- | --- | --- |
| Active workspace member, workspace scope | Yes | Own creations | Owner/admin | Assigned task |
| Durable meeting member, meeting scope | Yes | Own creations | Host/co-host | Assigned task |
| Scope manager | Yes | All in scope | Yes | All, including reopen |
| Admission-only, restricted guest, revoked principal | No | No | No | No |

TODO and IN_PROGRESS may move to one another, DONE or CANCELED. DONE/CANCELED may reopen to TODO
only through management authority. Completion time is server-owned and cleared on reopen. Priorities
are LOW/MEDIUM/HIGH/URGENT. One assignee references an existing workspace membership; meeting tasks
require that assignee's durable meeting role. Assignment does not grant visibility or management.
Decision/agenda links require the identical meeting occurrence; SQL triggers and API checks enforce
this. Source deletion clears the link and advances the task revision.

Each scope accepts at most 500 tasks including archived records. Position is an integer with UUID
as stable tie-breaker; ties are permitted. A transaction-scoped advisory lock serializes mutations.
Every update requires expectedRevision. Managers move relative to a target task ID and target revision,
or explicitly append, and displaced positions/revisions change atomically. Assignees can change their
status without changing other tasks' ordering. A creation request UUID and canonical digest provide
response-loss idempotency. Audits commit with changes. Minimal `task.changed` invalidations publish
after commit through the existing event bus; dedicated authorized subscriptions prevent admission-only
agenda listeners from observing task identifiers. Best-effort events require refetch after reconnect,
online, foreground, and a 15-second fallback. Multi-API fanout remains a deployment limitation.

HTTP under `/workspaces/:workspaceId/tasks`: GET/POST collection; GET/PATCH `/:taskId`; GET `/events`.
Meeting/occurrence are explicit scope fields, never inferred from a task ID. PATCH supports validated
text, assignment, priority, absolute due timestamp, lifecycle, movement and separate archival. Physical
DELETE is intentionally absent. Unknown fields and client-controlled attribution are rejected.
Lists use bounded offset pagination (50 records), deterministic status/position/ID sorting, filters
for status/priority/assignee/creator/search/due range/overdue/archive, and counts computed independently
of pagination/status selection. Completed and canceled work is never overdue. Due values are absolute
ISO timestamps with explicit timezone, not calendar-date deadlines; web forms label local timezone.

The responsive board is embedded in workspace detail and meeting detail. Cards expose priority,
assignee/inactive attribution, due/overdue, scope and optional links. Controls support create/edit,
assignment, priority and due-time editing, archive, status select and keyboard-accessible Move up.
No drag dependency was introduced. Only the visible preceding record is used as a move anchor;
incomplete pages are never sent as a whole-board reorder. Counts do not come from loaded cards.
Filters and load-more preserve authoritative state. Mutations are single-flight, drafts survive
conflicts, and refreshed revisions must be reviewed before retry. Decision cards offer an explicit
Create linked task action. Native board UI remains deferred; responsive web is not native parity.

Validation: all runtime tests, real database/browser workflow and production builds passed.
Actual commands, counts, limitations and resolved failures are recorded in the
[implementation report](./collaborative-workspace-implementation-report.md#14-executed-validation).

## Controlled polls (VRT-082)

Polls are relational, occurrence-scoped meeting artifacts, separate from decisions. Current registered
workspace members with a durable HOST/CO_HOST/PARTICIPANT meeting role may read; hosts/co-hosts manage
while the scope is open. Voting requires the meeting to be IN_PROGRESS and the occurrence not ended.
Eligibility is dynamic, based on current membership/role, independent of device/connection identity.
If an admission record exists for that scope, the latest admission must be ADMITTED and unexpired;
explicit revocation blocks voting. Admission and membership rows are share-locked during submission.
Admission-only attendees and restricted guests are excluded from this MVP's voting audience. No claim
of one vote per physical person is made. Meeting end closes OPEN polls and cancels DRAFT polls in the
lifecycle transaction; occurrence completion/cancellation does the same for that occurrence.

DRAFT accepts editing; opening freezes question/settings/options; OPEN may become CLOSED or CANCELED.
No reopening or ballot replacement exists. Single-choice requires exactly one choice; multiple-choice
uses bounded configured minimum/maximum. Options are distinct, 2–10 per poll; a scope is capped at 100
polls. Creation is idempotent by actor/request UUID/digest. Lifecycle edits require expectedRevision;
closing an already closed poll is idempotent. Dates are server-enforced absolute instants. Reads can
materialize a passed deadline as CLOSED; voting checks the database clock even if nobody read first.

Poll transactions acquire a workspace key-share lock and then a meeting-share lock before taking
poll-update locks. This order matches admission and lets eligible voters take the required shared
locks without meeting update authority. The database helper verifies the current meeting scope and
registered roster access. Apply the additive poll lock migration before releasing the API.
Meeting termination waits for accepted in-flight ballots. Closing serializes on the same poll row
as submission. A
unique `(pollId,voterUserId)` constraint enforces stable registered-user identity across devices and recreated memberships. Composite
foreign keys prevent cross-poll selections. A deferred constraint verifies complete selection count.
The ordinary application role has no direct INSERT/UPDATE/DELETE privilege on ballots/selections;
`vaartiva_cast_poll_ballot` derives the current member and writes all choices in one transaction.
The same request UUID and identical choices can reconcile a lost response. A new ballot attempt is
409. Ballots remain final even if another device reconnects. There is no partial committed ballot.

Participant-anonymous means other participants and hosts cannot retrieve individual identities or
ballots through these APIs. Underlying records retain identity for eligibility/uniqueness: database
administrators can technically correlate them. This is not cryptographic anonymity. Named mode exposes voter attribution and choices only after closing, to the permitted results
audience through a separate 50-record paginated endpoint and explicit View named ballots action.
RLS exposes only the current principal's own ballot. A narrow SECURITY DEFINER aggregate function
checks current audience/result policy and returns counts only after CLOSED. AFTER_CLOSE is visible
to authorized roster members; HOST_ONLY remains host/co-host only. Neither mode publishes live counts,
per-voter events, selected options in events, or anonymous selection audit payloads. Multiple-choice
percentages use accepted ballots as denominator and can exceed 100% in total. Dynamic eligibility
makes a participation percentage inappropriate; none is fabricated.

Routes: GET/POST `/meetings/:meetingId/polls`, PATCH `/:pollId`, POST `/:pollId/vote`, GET `/:pollId/ballots` (closed named polls only), GET `/events`.
List responses contain the current principal's own submission and only permitted aggregates; no raw
anonymous ballot endpoint exists. Lifecycle changes audit and publish identifier/revision invalidations after
commit. Votes emit no event identifying a participant's voting behavior. The web polls panel supports
draft editing, selection/anonymity/results/deadline settings, open/close/cancel, final ballots, submitted
states and accessible aggregate text. Reconciliation reuses SSE/online/foreground and a five-second
fallback for deadlines and missed lifecycle notifications. No poll result automatically creates or
finalizes a decision, task, or AI action.

## Whiteboard proof of concept (VRT-083)

The existing CollaborativeDocument now accepts WHITEBOARD as well as MEETING_NOTES. Existing partial
unique indexes already include type and enforce one canonical document per meeting/occurrence/type.
Metadata, generation grants, access checks, read-only protocol enforcement, persistence, reconnect,
revocation, and the single daemon are reused. GET `/meetings/:id/whiteboard` resolves metadata and a
signed grant; admitted guest GET `/guest/whiteboard` derives scope from its session. Notes grants
cannot be used against another document ID. Notes/history/media checkpoint lookups explicitly filter
MEETING_NOTES, and notes history commands reject canvas documents. Canvas history restoration and
undo/redo are deliberately outside this proof of concept.

Library evaluation: [Excalidraw's integration FAQ](https://plus.excalidraw.com/docs/sdk/excalidraw/faq)
requires host-owned collaboration, so it would still require a scene reconciliation adapter.
[React Konva](https://github.com/konvajs/react-konva) is MIT and supports the repository's React 19;
its [React integration](https://konvajs.org/docs/react/index.html) provides rendering primitives but
would still require the same synchronization, tools and accessible object controls. For the bounded
primitive-only proof of concept, native SVG plus existing React/Yjs avoids a new external library,
canvas rendering dependency, editor branding, license/deployment requirement, and second backend.
The existing contracts package is now a declared collaboration dependency; no new external package
or version upgrade was added. SVG text is escaped React content; no HTML, embeds or image URLs exist.

The scene is `Y.Map('canvas')` keyed by UUID, with independent nested Y.Map shape properties. Objects
are pen/rectangle/ellipse/line/text, with finite bounded coordinates, six no-green palette colors,
integer strokes, bounded text and finalized pen point arrays. Different objects merge independently;
disjoint properties on one object merge; concurrent writes to the same property use Yjs's deterministic
conflict resolution. Layers use stable UUID order. Deletion writes a true marker in `Y.Map('deleted')`
and removes the active object. Markers are monotonic; stale edits or recreation of the same UUID cannot
make a deleted shape visible. No per-pointer scene replacement occurs. Pointer movement previews stay
local; completed strokes/moves commit atomically, with bounded freehand points. Presence is ephemeral,
limited to 20 messages/second, 16 state/removal entries per message and eight client IDs per
authenticated binding on the server, throttled in the client, and sanitized by the daemon to authenticated identity and finite cursor
coordinates. Disconnect removes awareness. Presence is never a durable audit record.

Limits: 1,000 active objects, 5,000 deletion markers, 2,048 points per stroke, 100,000 total active
points, 500 UTF-16 text units, 256 KiB incoming canvas update, 2 MiB encoded document. These fixed
contract limits are not new deployment environment settings. The daemon validates a candidate real
Yjs document before synchronously applying an update; the receiver's duplicate apply is idempotent.
This ensures the next handler validates against accepted state, including concurrent object limits.
Unsupported roots/properties, nonfinite coordinates and removed tombstones are rejected. The API
validates the full snapshot again, against previous durable tombstones, under the generation/state
lock before persistence. Notes retain their existing 5 MiB limit and protocol.

The meeting entry point loads the client editor only when opened. Freehand, rectangle, ellipse, line,
text, color/stroke, selection, movement, deletion, pan and zoom are implemented. The SVG has a labeled
surface; a separate object selector and movement/delete buttons provide a keyboard alternative to
pointer dragging. Camera/mic shortcuts are not captured globally. Read-only and disconnected states
prevent editing; connection and durable-save status are separate. Providers, sockets, listeners,
timers, documents and awareness are destroyed on close/unmount. A changed generation/capability
creates a fresh binding; pending old document state is discarded. No browser document cache is added.

Normal persistence keeps the existing debounce (up to five seconds); daemon crash can lose that
recent unsaved interval. A restart reloads durable canvas bytes through the API. Coordinated meeting
completion fences and drains all live documents in the same scope, flushes changed canvases using
currently authorized writer grants, and holds those fences through lifecycle commit. An unconfirmed
flush retains the existing DURABLE_ONLY fallback; it is not mislabeled FLUSHED. Ordinary notes restore
fences only its own document and never restores canvas data. Meeting completion makes both read-only.

Limitations: a bounded shared canvas rather than an enterprise editor; stable UUID layer order; no
resize/undo/history/export/embeds; no spatial index or high-participant performance claim. Screen
reader users can select/move/delete objects, but spatial drawing is not an equivalent nonvisual
experience. Shape count, point and encoded-state limits can require an operator-reviewed new generation
before further large-scale editing. Production scale, physical touch devices, assistive technology,
and multi-daemon synchronization need separate acceptance evidence.

## Workspace files, comments and mentions (VRT-084)

`WorkspaceFile` owns metadata in the API; bytes remain private objects in the existing R2-compatible
bucket (Moto locally). File scope is immutable: workspace-wide or one meeting/occurrence. Workspace
lists exclude meeting files. Current active members may create workspace files; meeting files require
a durable registered meeting role. Admission-only members and guests cannot access files/comments.
Uploader or scope manager may rename, finalize or delete. Attribution references memberships, including
inactive historical memberships. Sharing, mentions and foreign keys never grant access.

The browser computes SHA-256, initializes an idempotent reservation, sends one authenticated multipart
file to the API, then explicitly finalizes. The server chooses an unguessable immutable key under
`workspaces/{workspaceId}/files/{fileId}/{randomUUID}`. Object keys and credentials never appear in public
responses. There are no browser presigned write or download URLs. Every upload checks current authority
before allocating the bounded multipart buffer. A per-file lease excludes simultaneous writes. The SDK
uses conditional `If-None-Match: *`; a response-loss retry verifies the existing object instead of
replacing it. Finalization rereads the stored object, checks declared size/type/SHA-256 and validates
bytes, then rechecks authority and lifecycle before setting READY. Downloads likewise verify bytes and
reauthorize after I/O, return attachments with nosniff/octet-stream, and never expose a durable URL.
Revocation prevents subsequent authorized reads; downloaded bytes cannot be recalled.

Formats are nonempty UTF-8 text without NUL, PDF with signature/end marker, and bounded PNG/JPEG decoded
with the existing sharp dependency. These checks are not malware detection or a guarantee of safe PDF
content. No scanner exists, no clean/scanned claim is made, and the interface discloses this. Browser
preview/HTML execution and arbitrary embedded remote URLs are absent. An SDK request timeout and an
upload abort deadline bound storage operations. The authenticated upload API buffers at most the
configured file size per admitted request; deployment request/concurrency limits still matter.

Lifecycle: PENDING → UPLOADING → READY → DELETING → DELETED, with cancellation to DELETING from either
pending state. Initialization is idempotent by request UUID/digest and uses a workspace quota advisory
lock. Revision checks protect metadata/deletion. Reservations count toward the quota, including
confidential files and pending/failed cleanup; at most 1,000 active reservations are allowed. The quota
function returns only capacity, not restricted file details. Download/comment access ends at DELETING.
External deletion plus HeadObject absence verification precede DELETED. A failed operation retains the
key, status, lease/backoff and retry inventory. Cleanup cannot race an active upload lease. Crashes
leave bounded leases; expired pending uploads and failed deletions are recoverable by the existing
restricted privacy maintenance identity, with no direct file-table privilege.

Run `bun run files:cleanup` with the existing `PRIVACY_DATABASE_URL` and object-storage configuration.
The script claims bounded work, deletes/verifies, records a SYSTEM security event, and retries failures
with backoff. It does not create a daemon, queue, Redis dependency or new database role. Schedule it
with the deployment's existing job mechanism; it must actually run to remove abandoned objects.
WORKSPACE_FILE retention holds prevent deletion and cleanup. A hold cannot retroactively undo an
external deletion already leased/in flight; inserting such a hold is rejected. No unapproved age-based
purge of READY shared files is enabled. Shared file/comment/task records follow the existing shared
artifact account-closure policy, and restrictive foreign keys prevent accidental cascaded deletion.

`FileComment` is plain escaped text, at most 2,000 units, with an author membership, revision,
idempotent request UUID/digest and soft deletion. A per-file advisory lock serializes edits; at most
500 comments, including deleted records, are accepted per file. Lists return 20 with deterministic
pagination. Authors or scope managers edit/delete. Deletion removes visible text and mention indicators;
it is not a claim of physical erasure from backups. No arbitrary HTML is rendered.

`CommentMention` references a concrete active membership, not a parsed name. Up to ten explicit
recipients must independently have current file access. Recipient discovery requires access to that
READY file, at least two search characters and bounded pages; a narrowly authorized SQL function
reads only eligible registered identities, without widening meeting roster permissions. A database
trigger repeats recipient eligibility on insertion. Duplicate joins are impossible. Internal indicators
are durable, recipient-scoped and reauthorized on every read; revocation and file deletion hide them.
Mark-read applies only to the current recipient. Retaining a mention during editing preserves seenAt
and does not notify again. There is no email, push, external delivery, or mention-created access grant.

Routes under `/workspaces/:id`: `/files` list, `/files/uploads` initialization,
`/files/:fileId` metadata/rename/delete, `/content` multipart PUT, `/finalize` POST,
`/download` GET, `/comments` GET/POST, `/comments/:commentId` PATCH/DELETE,
`/mentionable-members` GET, `/mentions` GET and
`/files/:fileId/comments/:commentId/mentions/read` POST. Scope is explicit on each request.
Minimal file/comment invalidations publish after commit. Shared frontend subscriptions coalesce
same-scope task/poll/file listeners into one EventSource, with reconnect/foreground/online refetch and
bounded polling fallback. No event contains private comment bodies or ballot choices.

The workspace Tasks/Files selector preserves explicit scope; meeting detail embeds the private file
panel. Upload states distinguish hashing, bytes and verification; users can cancel, retry verification,
rename, download, delete/retry deletion and discuss files. Drafts survive failures. Mention checkboxes
use server-filtered identities. File/comment pagination, search, empty states, errors and refresh are
explicit. Load errors clear on successful reconciliation; mutation conflicts require user review.

## Configuration and operation

Existing storage settings are reused. Three new validated settings live in `apps/api/.env.example`:
`WORKSPACE_FILE_MAX_BYTES` (default 10 MiB, maximum 20 MiB),
`WORKSPACE_STORAGE_QUOTA_BYTES` (default 100 MiB, maximum 2 GiB), and
`WORKSPACE_UPLOAD_TTL_SECONDS` (default 1,800, range 60–3,600).
The web proxy accepts 21 MiB to accommodate the largest configured multipart body. Deploy matching
reverse-proxy limits, keep the bucket private, and provide the restricted API/auth/maintenance database
identities already required by this repository. Migrations are forward-only. No production bucket,
permission, secret or external infrastructure was changed. The only new dependency is the existing
workspace contracts package declared by collaboration; no external library upgrades were introduced.

Personal export includes only the requesting user's artifact attribution/participation metadata, bounded
to 10,000 entries per category. It excludes file bytes/names/keys, shared comment bodies, ballot choices,
and other members' shared artifacts. Existing export lease and ACTIVE-account checks remain authoritative.
Underlying stored anonymous voter identity is accessible to database administrators; exports do not reveal
it together with selected options. Retention, legal erasure and provider-specific operational acceptance
remain governed by the existing policy documents rather than invented deadlines here.
