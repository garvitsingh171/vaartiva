# Meeting management (VRT-037–VRT-048)

## Current web entry, session state and live interaction

See the [product transformation report](../ux/PRODUCT_TRANSFORMATION.md) for routes,
screenshots and validation. The [earlier workflow report](../ux/MEETING_WORKFLOWS.md)
records the previous design. Earlier milestone descriptions below record their original scope.

A workspace link opens the preparation route in a new browsing context. The workspace
remembers handles to windows it created, clears the opener and focuses a matching hub
or live room on repeat selection. A blocked window falls back to normal navigation.
The hub navigates to `/meet/[meetingId]` for device check within that same context.
Admission links remain on `/join`. Meeting work and room panels share the existing
room owner. The live toolbar and hub show the end action to the host. Existing
server-side management authority, including the co-host policy, still applies.

Migration `20270312000000_meeting_session_overview` restricts historical reads to
meeting readers. An admission can resolve only its own authorized media session.
Managers receive a count of logical connections. This count can include departed
participants. Workspace listings expose a separate `hasConnections` boolean based
on recent observation and an active, unexpired lease. It is a presence hint.

### Business session and live call timing

A business session may remain open beyond a provider room's lifetime. Migration
`20270313000000_live_call_clock` adds nullable `call_started_at`, `room_created_at`
and `call_seen_at` to that session. It preserves `started_at`, `ended_at`, existing
audit events and historical rows. The first connected heartbeat and reconciliation
use `?clock=1`. After checking credential eligibility and connection ownership the API
reads only the matching room from the configured LiveKit service outside the database
transaction. Clients supply no timestamps. A missing room or provider error leaves the
lease valid and prompts another sync on a subsequent heartbeat.

The database rechecks ownership and open session scope before recording an observation.
An unchanged room retains its origin regardless of duration. A newer room created within
90 seconds of the last observation bridges an interruption of up to three lease periods.
A later room starts a fresh clock. This is a timing rule only. Regular 10-second renewals
return the origin and server time for local monotonic progression. The web client retries
synchronization if a renewal cannot confirm the clock. On termination the recorded
origin and end remain available. Older sessions without a call observation show their
business session timing.

After leaving, the registered and guest `GET /meetings/{meetingId}/media-session/current`
routes (guest prefix `/guest`) recheck credential eligibility without minting tokens or
claiming a connection. The browser checks for the exact departed session before showing
Rejoin and again before going to preview. Terminated calls omit Rejoin. A wall-clock
deadline controls the 60-second redirect, including after the page becomes visible again.

Start can supply `expectedOccurrenceId`. A mismatch aborts the transaction. Web termination supplies
`expectedSessionId` to prevent a stale view from ending another call. The API rechecks management
authority and serializes termination per meeting. A retry for an already ended session returns
`alreadyEnded` without repeating the terminal write. The notes daemon checks the document and
active occurrence under its write fence. Failure uses the durable checkpoint path and reports
possible unsynced edits. The existing ledger and cleanup jobs remain authoritative. Leaving
releases one connection. There is no new timeout for an empty room. A suspended tab or temporary
SFU outage is insufficient evidence to close an active session.

The registered and guest engagement routers accept a same-origin `POST` to their respective
`/meetings/{meetingId}/reactions` paths with `X-Meeting-Connection`, an event UUID and one permitted
emoji. The API resolves the active identity, checks connection ownership and applies the database
limiter per meeting and principal (five requests in five seconds). It sends a lossy LiveKit
`vaartiva.reaction.v1` packet to the resolved room. Clients reject participant-published packets,
unknown senders, wrong sessions, malformed and expired events. The reaction lifetime is 3.5 seconds.
There is no reaction history or change to client publishing grants. Hands and chat retain their
existing durable semantics. The poll dock reuses [VRT-082](./collaborative-workspace.md) and
the existing ballot and post-close results policies.

## Web room layout and media controls (VRT-054/VRT-056/VRT-058)

VRT-061's active-speaker adapter now applies LiveKit speaker identity changes to the normalized
participant state without rebuilding track snapshots. Web and native clients keep participant
order and media attachment ownership while multiple speaking indicators update.

The [web room interaction report](../ux/MEETING_INTERACTIONS.md) describes the docked tools, mobile controls and browser checks. The server remains authoritative for membership, admission, hands and chat. [Guest withdrawal](guest-access.md#withdrawing-a-pending-request) uses the existing sign-out endpoint.

## Meeting engagement and connection ownership (VRT-061–VRT-068)

The existing LiveKit room connection remains the source of active speaker and live publication
state. The business API resolves the admitted logical identity through
`vaartiva_media_credential_state`. Session-scoped `meeting_hands` stores the raised-hand queue;
a session row lock serializes successful raises, and the database `hand_order` breaks ties without
client clocks. Repeated raises keep their position. Admission revocation and session end clear
hands. Queue reads exclude identities whose admission has expired without a status update. The API
only permits a host or co-host to lower another admitted participant's hand.

`meeting_chat_messages` stores plain text, the authoritative logical sender identity, request ID,
session, creation time, and session-serialized sequence. The unique
`(session_id,author_identity,request_id)` key makes retries idempotent. Authorized active
participants can page backward or catch up forward in batches of 50. Web clients poll every three
seconds; each response is database backed, so missed messages can be recovered across API
processes. There is no new WebSocket or Redis broadcaster; delivery latency is the polling
interval plus network time. Writes are limited to 20 per 10 seconds per participant. The web
panel safely renders text, keeps a failed draft for retry, and merges pages by message ID.

The participant panel merges the authorized admitted participant list with LiveKit connection
and speaker state. It shows disconnected admittees separately from connected presence and uses
the existing admission and guest queues for host waiting-room actions. Host removal reuses guest
revocation or registered admission revocation, then attempts a provider participant removal.
Admission denial prevents new API tokens even if provider removal fails. The host gets a 503 in
that case; the panel retains a retry control for the revoked identity while it remains open.
Media-side reconciliation is not yet durable.

`meeting_connections` has one row per session and logical identity. A client-generated opaque
connection ID is the joining instance, while the existing `r_`/`a_`/`g_` identity remains the
LiveKit identity. An initial token claim establishes the owner. A competing claim receives
`409` with an ownership revision; cancel does not mutate the owner. Explicit confirmation uses
the revision under a row lock, fences old application writes, attempts LiveKit removal, then
atomically assigns the new owner. A failed provider operation restores the prior owner when
possible. A transfer stalled by process failure expires after 30 seconds and can be retried.
An active owner is never silently replaced merely because its heartbeat is late. A matching
connection can reconnect, and an intentional leave releases ownership. Old chat and hand writes
receive `OBSOLETE_CONNECTION`; read-only history remains governed by admission.

The LiveKit JWT remains valid until its configured 60–600 second expiration. LiveKit participant
removal is not token revocation, so an old signed token can be replayed before expiration and
may displace a target sharing the same LiveKit identity. There is no verified pre-join provider
fence or webhook reconciliation in this repository. This limits the handoff to application-level
ownership and best-effort media removal; **strict single-connection media safety is not verified
and production handoff must remain gated** until that risk is resolved. The client displays
connected only after its SDK connects. No camera, microphone, or screen capture is copied to the
target device; its own pre-join choices control local capture.

Meeting chat is shared durable content with no approved age-based purge policy. Only currently
admitted active-session participants can read it. Registered account export includes that
account's authored messages, not the entire shared transcript. Guest export and shared-content
deletion policy require a separate privacy decision. The migration is additive and must be
applied by the migration owner; do not reset existing databases. To recover from a failed deploy,
fix forward with a new migration and keep the session-scoped rows for policy review.

Manual verification remains **Not run** without a configured LiveKit environment and multiple
devices. The database suite covers authorization, durable chat/hand state, connection races,
stale application writes, and revocation. It cannot prove that a stale LiveKit token cannot
rejoin. To exercise the flow locally, start PostgreSQL and LiveKit using the existing
infrastructure instructions, run `bun run dev`, start a host meeting, admit another account and
a guest, connect each in separate browsers, and check hands, chat refresh/catch-up, waiting-room
actions, removal, and the switch/cancel prompt on a second device. Repeat from an installed
native build and test stale-token replay in an isolated media environment before release.

The existing `MeetingMediaConnection` remains the sole LiveKit room owner. It now measures its
content container for a bounded gallery (16 visible participants per page), orders the local tile
first and remote identities consistently, and switches to a contained presentation stage when a
subscribed screen video is available. Concurrent presentations are retained; the selected source
stays selected until it disappears, then the first stable identity/SID becomes primary. Camera
tracks stay in participant tiles. Screen content is never cropped. Remote audio tracks attach once
by SID, including optional screen audio. Browser-native screen stop relies on LiveKit local-track
events to reconcile the publication and presentation state.

The API now grants admitted participants microphone, camera, screen video, and screen audio
sources in the same scoped token. Existing admission checks, role checks, and LiveKit room scope
still control token issuance. The web UI reads current LiveKit publishing permissions and checks
them before each operation. There is no new moderation policy or persistent screen-share state.
Microphone/camera toggles and device switches serialize local operations; the UI confirms results
from LiveKit state, while selected device IDs remain in page memory only. The pre-join preview
releases its capture tracks on unmount before the room starts its own tracks. Muting a microphone
uses LiveKit `setMicrophoneEnabled(false)`, which mutes the publication; the room disconnect and
LiveKit SDK own final local resource cleanup. Camera disable uses `setCameraEnabled(false)` and
the same SDK ownership. Screen capture begins only from the button. Share audio is off by default
and requested only when the checkbox is selected; actual availability depends on the browser and
selected capture source. No media bytes, device IDs, or capture source titles reach the API.

For a local manual check, start PostgreSQL with
`docker compose --env-file infra/.env -f infra/compose.yaml up -d postgres`, provision the reviewed
API database roles and migrations as described in [database architecture](./database-architecture.md),
then run `bun run dev` from the repository root. Join an active meeting in two separate verified
browser sessions. Admit the invited account from the host controls before connecting media. Test one, two, and many
participants; resize at phone, tablet, and desktop widths; toggle mic/camera, change available
devices, start and stop screen sharing, stop from the browser capture indicator, and end the
meeting from the host session. Repeat with browser permission denial and disconnected hardware.
The automated web suite checks ordering, layout calculation, presentation fallback, and existing
admission/room-state behavior. Browser-specific capture, real two-party media, Safari, and mobile
browser operation have not been manually verified in this environment.
The API still has no per-source host moderation policy. A host cannot revoke only one
participant's microphone, camera, or screen grant.

## Client room state (VRT-051–VRT-053)

The native workspace proposed in VRT-053 requires project-owner acceptance of
[ADR-0005](./adr/ADR-0005-native-meeting-client-exception.md) before merge. ADR-0001 remains the
accepted native-development sequence until then.

`packages/contracts/src/room.ts` owns portable connection, participant, publication, and
subscription state. The Express API remains authoritative for admission and meeting lifecycle;
LiveKit owns live media presence and tracks; local UI events own only presentation state. A
LiveKit identity is the admission or roster identity selected by the API, distinct from the
account or guest ID. Publications use LiveKit track SIDs, never names or email addresses.
The meeting UUID identifies the durable business record; the media session and server-generated
LiveKit room name are scoped to it and never chosen by a client.

The web room in `apps/web/src/components/meeting-media-connection.tsx` requests credentials from
the existing same-origin media-token route only after admission. It creates one owned SDK room per
join attempt and uses LiveKit automatic subscription for the current 3–6 participant target.
The adapter snapshots current remote participants and publications after connect and reconnection,
so participants already present are rendered. It detaches media elements, removes listeners,
aborts pending credential requests, and disconnects on leave or unmount. Local microphone and
camera begin disabled and require explicit user actions. The pre-join preview is released before
the room becomes available. The host can connect from the active meeting detail page.

```mermaid
sequenceDiagram
  participant Client
  participant API
  participant LiveKit
  Client->>API: POST media-token (browser session, admitted participant)
  API-->>Client: Short-lived room grant
  Client->>LiveKit: Connect and auto-subscribe
  LiveKit-->>Client: Current roster and track publications
  Client->>Client: Reconcile normalized snapshot
```

The SDK's reconnection does not end the durable meeting. The admission views continue to refresh
authoritative state and remove a client when admission is revoked or expired. The native client uses
a Better Auth bearer session stored in Expo Secure Store. Its credential call is accepted only with
that bearer, the `vaartiva://` origin, and no browser cookie; `requireAuth` still verifies the
session and the media service still checks admission in the database. The native room uses the
same normalized snapshot shape, LiveKit auto-subscription, and explicit microphone/camera controls.
It leaves on background and requires fresh authorization on return. Native restricted guest access
and complete participant moderation remain outside this change; neither client-side state nor
deleting a token from memory revokes an already signed LiveKit grant.
Physical-device and two-browser media verification remain required. The VRT-058 web implementation
above adds browser screen publication and device controls; native screen publication remains deferred.

### Manual media verification (pending)

All checks below are **Not run** in this change; they require a configured LiveKit server and
representative devices. Record browser/device, OS, outcome, and sanitized evidence when executed.

| Check | Status |
|---|---|
| Two browser sessions join one admitted meeting; presence and remote audio/video work both ways | Not run |
| Toggle microphone/camera, leave, and rejoin in both browsers | Not run |
| Browser and native device join the same room; audio/video and track removal work both ways | Not run |
| Two native devices join; audio/video work both ways | Not run |
| Interrupt and restore network; roster and tracks reconcile | Not run |
| Deny microphone/camera access; recover through device settings | Not run |
| Host removes a participant and ends meeting during another participant's connection | Not run |
| Navigate away during credential request; background and foreground native application | Not run |

For the currently implemented web path, configure the API's `LIVEKIT_*` settings, start API and web
with `bun run dev`, create a meeting as a verified host, start it, and admit a second verified
account or restricted guest from an independent browser session. Open the active meeting detail
page as host and the admission page as participant, then select **Connect to meeting** in both.
Inspect the participant grid, audio/video, controls, and leave behavior. Repeat after a network
interruption and after ending the session. Never paste media tokens into a URL or test report.

## Lifecycle ledger and terminal media cleanup (VRT-050)

`meetings`, `meeting_occurrences`, and `meeting_media_sessions` remain authoritative. The additive `20261223000000_meeting_lifecycle_cleanup` migration records post-migration creation, schedule and occurrence changes, status transitions, and per-session start/end events in `meeting_lifecycle_events`. Database triggers write the event inside the state-changing transaction. Each event has a source ID, source version and type uniqueness constraint, tenant-scoped foreign keys, server-supplied actor and optional request ID, and no arbitrary metadata or credentials. Prior activity is deliberately not backfilled; existing ended sessions receive cleanup intents so their room state can be verified. The business role cannot insert, change or delete ledger rows. Existing security audits remain separate.

Ending a media session inserts a `meeting_media_cleanup` intent in the same transaction. Run `bun run --cwd apps/api meetings:cleanup 25` on an external recurring scheduler using a dedicated login role granted only `vaartiva_meeting_worker` and `MEETING_WORKER_DATABASE_URL`. Provision that group before migrating. Configure existing LiveKit variables on the job. The job claims at most the supplied batch (1–100) with a two-minute lease, verifies the exact ended session and unique provider room, deletes that room, and marks completion only after success or a provider lookup confirms absence. Failures retry with bounded backoff up to five attempts; the `FAILED` row remains for operator diagnosis. After resolving a provider issue, use `bun run --cwd apps/api meetings:cleanup --retry-failed=<session-uuid>` for a controlled retry. An API crash after commit cannot lose the intent. The existing immediate best-effort room deletion may finish first; the job then verifies absence. Schedule the command regularly; the API process has no in-memory cleanup timer.

The forward migration `20261224000000_recover_exhausted_media_cleanup_leases` handles a crash after the fifth claim: each claim reclassifies up to 100 expired fifth-attempt leases as `FAILED`. The normal claim cannot silently strand those rows, and the controlled retry command can reset them after an operator resolves the underlying failure.

No age-based meeting expiration or LiveKit webhook state changes are implemented: the current model has no reliable activity signal or verified webhook receiver. A temporarily empty room, active session, future occurrence and historical meeting record are never deleted by this job. Privacy retention and deletion remain separate controlled workflows. Existing access to a meeting does not grant direct ledger or cleanup-table access.

## Scheduled occurrences (VRT-047/VRT-048)

The existing `Meeting` remains the logical room, workspace owner, and invitation context. An optional
`MeetingSchedule` stores a validated local ISO date, `HH:mm` wall time, canonical IANA timezone,
elapsed duration in minutes, finite structured recurrence, version, and cancellation time. An
instant meeting has no schedule. Legacy `scheduledAt` without a schedule remains metadata for older
clients; new scheduled meetings use the `schedule` request object. `MeetingOccurrence` stores a
stable UUID and original `YYYY-MM-DDTHH:mm` recurrence key, plus UTC `timestamptz` start/end,
status, version, override and cancellation times. The key never changes when that occurrence is
rescheduled. A unique `(schedule_id, recurrence_key)` constraint prevents duplicate generation.
There is no background expansion: at most 100 valid occurrences are materialized in the creation
transaction within a 24-month horizon. A finite COUNT or local UNTIL date is required. Daily,
weekly (selected weekdays), and monthly (original day of month) rules support intervals 1–24.
Missing monthly dates and recurring spring DST gaps are skipped without consuming COUNT. Repeated
recurring local times use the earlier offset. This is an RFC 5545-inspired subset, not iCalendar
import/export or complete RFC 5545 support.

The API uses `@js-temporal/polyfill` 0.5.1 in `apps/api` because the pinned Node runtime does not
provide browser-compatible native Temporal. It validates IANA zones with `Intl` and resolves local
wall times with Temporal. New manually selected DST gaps fail; ambiguous starts require explicit
`earlier` or `later` selection. End instants add elapsed minutes to start instants, so meetings
crossing a DST transition keep their elapsed duration. Temporal's timezone results follow the
runtime timezone database; update the dependency and Node/runtime images together when timezone
rules change, then rerun the timezone tests. No timezone offset is persisted as a substitute for
the IANA zone.

`POST /workspaces/:workspaceId/meetings` accepts `schedule` while preserving instant creation.
`POST /meetings/schedule-preview` returns ten authoritative candidates without persistence.
`GET /workspaces/:workspaceId/meetings/upcoming` lists authorized materialized occurrences in a
bounded 93-day range with a start/ID cursor. `GET /meetings/:id` includes schedule and up to 100
occurrences for readable rooms. `GET /meetings/:id/occurrences/:occurrenceId` retrieves an
authorized occurrence by identity even when retained history fills the bounded detail list.
A series edit must leave at least one persisted future start. Hosts may reschedule or cancel
one future occurrence using its
version, edit all future series occurrences using the schedule version, or cancel the series.
The legacy `PATCH /meetings/:id` route rejects `scheduledAt` changes for rooms with a schedule;
the occurrence and series routes own those instants. Cancelling the sole one-time occurrence also
cancels its schedule and logical meeting.
Changing a rule preserves completed, cancelled, individually overridden, and active occurrences.
Obsolete unmodified future keys are cancelled, common keys are updated, and new keys are inserted.
The database trigger increments versions on updates; stale versions return 409. Splitting at a
selected occurrence is not supported. Cancelled series are not restorable. Access changes append
meeting-scoped audit rows without schedule content or credentials.

The existing invitation and passcode remain meeting scoped. For scheduled meetings, registered
admission requests and restricted guest identities bind to the single occurrence eligible from 30
minutes before its start through its end, or while its media session remains active. An expired or
cancelled occurrence cannot be newly joined. The SQL media session function creates one LiveKit
room per occurrence only when a host starts it; future occurrences receive no room or token.
Verified invitation inspection returns the next uncancelled occurrence's UTC instants and organizer
timezone; the join page renders those instants in the viewer's local timezone. The server still
decides whether a request is within the admission window.
Admission and media credential queries match the exact occurrence ID, so a prior admission cannot
authorize the next session. Ending a recurring session marks that occurrence complete and returns
the logical meeting to scheduled status when future occurrences remain. Series cancellation leaves
an active session running and cancels only future inactive occurrences. Restricted guest links stay
one use and need a new issuance for a later occurrence; the registered `mi_` invitation remains
stable. Scheduled occurrence identity is never an invitation credential.

The forward migration is `20261222000000_meeting_schedules`. It adds schedule/occurrence tables,
occurrence scope to admissions, guests, and media sessions, constrained indexes and foreign keys,
RLS policies, and occurrence-aware session functions. Historical meetings and their admission/media
rows retain null occurrence scope and the instant flow. Apply reviewed migrations with the owner
connection; never reset a populated database. The disposable `_test` database suite validates
Prisma drift, restricted grants, and cross-occurrence media authorization. A real two-participant
LiveKit browser test remains necessary before claiming full production media readiness.

For a manual web check, start the existing PostgreSQL/API/web stack and apply the forward migration
with the reviewed owner URL. In a workspace, use **Schedule a meeting** to enter a future local
date/time, IANA zone and duration; preview the UTC/viewer-local conversion before submitting.
Try a weekly rule with selected weekdays and COUNT. The upcoming list should show each occurrence.
Open **Manage occurrence** to reschedule or cancel one future entry; edit **All future occurrences**
to change the series and verify earlier/cancelled entries remain intact. Cancel the series and
verify future entries disappear. Copy the creation-time invitation, open it in another browser
context and compare the displayed local time. Within 30 minutes of a scheduled start, request
admission, admit from the host controls and start media. End the session, then confirm the old
admission cannot receive a token for another occurrence. A new occurrence requires a new admission;
restricted guests also require a new one-use guest invitation.

`Meeting` is the durable business record and product-facing room. It belongs to one personal or organization workspace and references the creator's workspace membership. `MeetingParticipant` is a durable roster relationship; Better Auth sessions and future LiveKit media sessions are separate concepts. There is no second room table or media side effect during creation.

## API and authorization

All management routes require a verified registered session. Mutations require the configured web origin. Responses use `Cache-Control: private, no-store` and explicit DTOs without participant details or credentials.

| Route | Behavior |
| --- | --- |
| `POST /workspaces/:workspaceId/meetings` | Personal OWNER or organization OWNER/ADMIN creates a `SCHEDULED` meeting, initial HOST roster row, and access audit atomically. A null/omitted scheduled time makes an instant-ready record. Limited to 20 requests per user per minute. |
| `GET /meetings/:meetingId` | Current registered creator, HOST, CO_HOST, or PARTICIPANT retrieves meeting metadata and `myRole`. Other users receive 404. |
| `GET /workspaces/:workspaceId/meetings` | Active members list only meetings they can read, ordered by creation time and ID descending. Supports `limit` (default 25, maximum 100), `cursor`, and `status`. |
| `PATCH /meetings/:meetingId` | Current HOST/CO_HOST edits title, description, or scheduled time while `SCHEDULED`. Requires `expectedVersion`; stale versions return 409. A no-op returns the current version without a new audit event. |

Title is trimmed and limited to 200 Unicode characters; description allows line breaks and 5,000 characters. An explicitly supplied scheduled time must be a valid future RFC 3339 timestamp with timezone, returned in UTC. `description` and `scheduledAt` may be null. Unknown properties, including ownership, roster role, status, and lifecycle timestamps, are rejected.

The API resolves current membership and meeting role inside a transaction. RLS separately checks current membership and meeting grants. Creation uses a narrowly scoped `meeting_create` context to permit the initial insert and HOST row. Runtime grants allow only meeting metadata column updates, with no meeting deletion or lifecycle-column writes. A trigger increments `version` for material metadata and eventual lifecycle changes. Audit rows record creation and changed field names/version, never meeting content.

Historical meetings start at version 1 after the forward migration. Active creators retain HOST authority even if an older fixture lacks a HOST roster row; removed members lose current access. Guest links and admission work for API-created meetings, but a guest cookie cannot call the registered management routes.

## Meeting discovery (VRT-049)

The workspace meeting list additionally accepts trimmed, case-insensitive title `search` (up to 120 characters), `scope=all|upcoming|active|previous`, and `sort=newest|oldest`. `status` and a non-`all` scope cannot be combined. Both sort directions use creation time plus UUID as a stable tie-breaker; `limit` and `cursor` remain bounded. Search, status and scope are applied in PostgreSQL under current membership and meeting RLS before pagination. The API batches role and schedule lookups for each page and returns `meetingType=INSTANT|SCHEDULED|RECURRING`; historical meetings with a scheduled timestamp but no schedule row are classified as scheduled. It does not return invitation tokens, passcodes or participant details. Workspace-scoped substring search is sufficient for the MVP, so no search extension or new index is introduced.

Upcoming scheduled series require an uncancelled future occurrence; previous scheduled series have no such occurrence. Legacy meetings without a schedule row use their stored scheduled timestamp. Metadata PATCH responses resolve recurrence from the persisted schedule, including no-op updates.

The web routes `/workspaces/:workspaceId/meetings` and `/workspaces/:workspaceId/meetings/:meetingId` present discovery and detail. Search/filter state stays in the URL and returns from detail. The API exposes the creator's display name as `organizerName` through readable workspace membership, without exposing their email or participant roster. A recurring series is one logical list row; its detail displays a bounded occurrence sample and an occurrence-specific URL uses the existing authorized occurrence lookup. All displayed instants are formatted for the viewer. The organizer IANA timezone remains visible. Joining still requires the separately delivered invitation; read access never recreates its secret.

## Agenda and collaborative notes foundation (VRT-071–075)

`MeetingAgenda` and `AgendaItem` are structured API-owned records. Agenda rows are scoped to one meeting occurrence when an `occurrenceId` is supplied; non-recurring and instant meetings use the meeting scope. Partial unique indexes guarantee one canonical agenda per scope. Composite foreign keys keep workspace and meeting ownership aligned. Agenda items have a stable UUID, bounded title/description/duration, integer position, status, creator membership, and server timestamps. The agenda revision is the concurrency token. Reorder accepts the complete item ID list, checks exact membership and uniqueness, stages positions to avoid transient unique collisions, and commits with the revision bump in one transaction. A transaction-scoped advisory lock serializes first initialization and mutations for a scope. Maximum agenda size is 100. Stale revisions return 409; transitions are validated by the API. The audit records item IDs and revisions, not agenda text.

The API exposes `GET /meetings/:meetingId/agenda`, item `POST`/`PATCH`/`DELETE`, and `PATCH /meetings/:meetingId/agenda/reorder`. An optional `occurrenceId` selects a recurring occurrence. Host and co-host may change an agenda while the meeting is scheduled or in progress. Current meeting participants can read; ended meetings are read-only. Admitted registered attendees without a durable meeting roster row and admitted restricted guests receive read-only access scoped to their active meeting occurrence. The API checks live admission, session validity, workspace and meeting scope in its policy and RLS context. Knowing an ID is insufficient. Mutations require the same-origin guard and responses are private/no-store.

The web meeting detail contains a responsive agenda panel with loading/error states, completed count, host-only create/edit/delete/status/reorder controls, and a read-only view. Reordering uses accessible up/down buttons. Native agenda parity is deferred under the web-first plan. The shared mobile app remains in its existing opt-in status.

`CollaborativeDocument` identifies one notes document per meeting scope, with a separate `CollaborativeDocumentState` storing binary Yjs snapshots in PostgreSQL. Recurring notes are occurrence-scoped to prevent one session from inheriting another session's confidential content. `GET /meetings/:meetingId/notes` checks current meeting access and returns a signed, document-scoped 90-second grant. Hocuspocus validates that grant through API snapshot reads, applies the protocol read-only bit, and persists snapshots through API writes. The API rechecks current authorization on each read and write. Each connection lease ends at the signed grant expiry, at most 90 seconds after authorization; a closed connection must obtain a fresh API grant to reconnect. A database advisory lock and expected revision reject stale writes; the collaboration runtime is currently a single-process deployment per document set. Its five-second maximum debounce and asynchronous API write define the bounded unsaved window. A crash before a snapshot reaches PostgreSQL can lose those recent edits.

Hosts, co-hosts, and participants with a durable meeting role can read notes. Active meeting roles may edit during an in-progress meeting. Admitted guests and registered attendees without a durable meeting role receive read-only grants. Newly issued grants are read-only after the meeting ends; an already-issued edit grant may flush for the remainder of its 90-second lease. Awareness identities are assigned from the authorized API principal on the server; client-supplied names are overwritten. The web meeting detail and admitted join page include notes editors with reconnect, presence, and persisted/error states. The two-provider integration test exercises concurrent sync, server-enforced read-only behavior, persisted snapshot recovery after service restart, and expired-grant socket closure/reconnect denial. Mobile remains deferred.

The forward migrations are `20261226000000_agenda_and_collaborative_documents`, `20261227000000_collaboration_write_policy`, and `20261228000000_admitted_collaborative_read_access`. They add the new enums/tables, ownership foreign keys, partial canonical-scope indexes, item ordering and validation constraints, RLS, the active-document write policy, and occurrence-scoped live-admission read policies. They are forward-only; use the existing migration deployment workflow and never reset a populated database.

The OpenAPI source is `packages/contracts/openapi/business-api.yaml`; generated types are committed under `packages/contracts/src/generated`. Agenda mutations use `expectedRevision`. Successful commits publish occurrence-scoped metadata over `GET /meetings/:meetingId/agenda/events`; the web panel refetches authoritative state on each event and after reconnect. The in-memory event publisher is best-effort and process-local, so multi-replica deployments need shared fanout for prompt cross-replica updates. A reconnect reconciliation fetch recovers missed or reordered messages.

### Manual agenda and notes verification (pending)

The automated suite covers database authorization and RLS for registered attendees without meeting roles and restricted guests, plus two-provider Yjs sync, read-only enforcement, restart recovery, and grant expiry. A browser-level UI pass is still **Not run**. Before deployment, apply the three forward migrations with the reviewed migration-owner workflow and configure the same `COLLABORATION_GRANT_SECRET` in the API and collaboration service, plus the API origin and browser-reachable WebSocket URL. For a manual UI pass, start a host session and open the same admitted meeting in separate registered-attendee and restricted-guest browsers. Confirm both can read agenda items and notes, neither can change the agenda or edit notes, revoked access stops at the 90-second grant lease and is denied on reconnect, a recurring occurrence cannot read another occurrence's work, and authorized host controls still update the shared agenda and notes. Native agenda and notes UI remain deferred by the accepted web-first architecture.

## Creation credentials (VRT-039/VRT-040)

Creation now issues a globally unique twelve-digit public meeting ID, shown as four groups of three. The room UUID remains the management API identifier and is never used as an invitation credential. The API draws the public ID and optional six-digit passcode with `crypto.randomInt`; leading zeroes are preserved. It issues an independent `mi_` token containing 32 random bytes, persists only its purpose-scoped SHA-256 digest, and builds `WEB_APP_URL/join#meeting=<token>` from the validated trusted origin. The fragment keeps the token out of HTTP requests and access logs. Tokens and passcodes are returned only by the successful creation response, with `Cache-Control: private, no-store`; general meeting reads and listings expose `meetingId` and `requiresPasscode` but no secrets.

Passcodes default to enabled and may be disabled by the creating host. The API stores a uniquely salted scrypt representation (N=32768, r=8, p=1, 64-byte output), never plaintext. Disabled passcodes have no active hash. Meeting invitation resolution and admission requests rate-limit each account to ten attempts per minute. The public ID alone grants no access. Invitation rotation, media tokens and actual room connectivity remain separate work.

The forward migration `20261219000000_meeting_credentials` adds nullable unique public IDs and token digests to preserve historical rooms without inventing credentials. Historical rooms have no creation link or passcode to recover. A database insert policy requires both identifiers for new API-created rooms. Uniqueness constraints are authoritative; the service retries only recognized generated-credential conflicts, with a fresh transaction each time, at most five attempts. The HOST row and access audit commit in the same transaction. Existing rows can receive credentials only through a separately reviewed secure backfill and delivery process; no automatic backfill is performed.

The web workspace page offers creation to personal owners and organization owners/admins, submits through the existing same-origin API client, and keeps the one-time sharing details in component memory only. Closing the sharing view discards the plaintext credentials. Browser clipboard failure exposes a selectable text fallback. A lost creation response cannot be reconstructed; the host must create a new meeting until credential rotation/re-sharing is designed. Production telemetry must not collect URL fragments or send invitation links to third-party analytics. The join page sets `Referrer-Policy: no-referrer`; HTTPS is required for the configured production origin.

## Waiting-room admission (VRT-042/VRT-043)

A verified registered account with the `mi_` token and correct optional passcode can resolve only minimal meeting details and request admission. The API accepts the token only in a same-origin POST body, hashes it before lookup, never stores the plaintext in the admission row or audit, and returns 404 for unavailable links. A registered `AdmissionRequest` stores a 30-minute pending attempt with versioned state. A partial unique index prevents concurrent active attempts for the same account and meeting; retries return the existing active attempt. The participant may cancel while pending. A current creator/HOST/CO_HOST may admit or deny a pending request. RLS, a transition trigger, access audit, and current membership checks protect decisions. An admitted state is an authorization fact for a future media-token endpoint; this issue does not issue media credentials or connect to LiveKit. That future endpoint must recheck meeting status, participant identity, admission state, and expiry at issuance time.

`GET /meetings/:id/admissions/:admissionId` is participant-only and supports recovery after refresh. `GET /meetings/:id/admissions` lists at most 100 current registered pending requests for hosts. Host and participant SSE endpoints carry only IDs, status, and version. The guest SSE endpoint uses the restricted guest session. Each stream rechecks authorization, expires after one minute, and is paired with authoritative GET refresh every five seconds to recover missed events. Events use an in-process bus: deployments with more than one API instance need a shared event broker for prompt cross-instance delivery; the GET fallback remains authoritative.

The `/join` page clears the invitation fragment, checks the invitation, offers a local device preview, and submits an explicit request. It retains only meeting and admission IDs in the refresh URL. The preview acquires camera and microphone independently after user interaction; turning a device off stops its track. Microphone level analysis stays in the browser and is never connected to audio output or sent to the API. Device changes and unmount release tracks and close the audio context. `navigator.mediaDevices` requires a secure context (localhost or HTTPS); output-device selection is browser-dependent and is not offered here. The host controls live at `/meetings/:id/guests`. Approved participants see an honest admitted state until a later media implementation.

## Media-session foundation (VRT-045 work in progress)

The API now has one media session per meeting, with a server-generated room name. A current host starts or ends it through explicit actions. A registered account or restricted guest receives a five-minute (configurable 60–600 second) LiveKit token only after a fresh database check finds an active session and its own unexpired `ADMITTED` record; the active host roster is documented auto-admission. Tokens identify the admission, guest, or host roster record and grant microphone, camera, screen video, and screen audio publishing and subscription in that room. Browser tokens contain no room administration grant. `LIVEKIT_URL`, `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET`, and `LIVEKIT_DEPLOYMENT_MODE` (`cloud` or `self_hosted`) are configured on the API; production requires WSS. No credentials are committed. A supported LiveKit server is still required for manual connectivity testing.

The web presents a Connect action after admission and keeps microphone and camera disabled until the participant explicitly enables them. Admission loss disconnects the local client. Ending the Vaartiva session blocks new application-issued tokens. LiveKit token expiry governs initial connection, not an established connection; deleting the room is best effort, and deployment-specific stale-token rejection still needs validation. Host role changes, persistent publishing restrictions, mute, removal, provider webhooks, and durable enforcement retries are not yet implemented. Do not deploy this foundation as a complete VRT-046 moderation feature.

## Local verification

Apply reviewed Prisma migrations using the DDL owner with `bun run db:migrate:deploy` after confirming the target URL, then run the API with separate restricted business and authentication credentials. See [database architecture](./database-architecture.md) for provisioning. Run `bun run check`, then `TEST_DATABASE_URL=<local database ending _test> bun run db:test`; the database tests create disposable databases and exercise restricted roles. For a manual flow, create a meeting and copy its one-time invitation and passcode. Open the link as a second verified account, grant camera/microphone permissions separately, switch available devices, then request admission. On the host page, admit or deny; refresh the participant page and confirm the state recovers. Retry a request to confirm the active attempt is reused, and withdraw a fresh pending attempt. Test permission denial, missing devices, and camera/microphone shutdown in supported browsers. No physical-device or full media-connection E2E is automated. The separate [guest workflow](./guest-access.md) uses `gi_` invitations.
