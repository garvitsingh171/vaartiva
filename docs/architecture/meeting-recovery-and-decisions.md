# Meeting recovery, notes history, and decisions

This is the operating contract for VRT-065, VRT-077, VRT-078, and VRT-079. See
[ADR-0007](./adr/ADR-0007-notes-recovery-and-decision-register.md) and the
[validation report](./resilience-implementation-report.md). This does not certify production scale,
provider-side LiveKit revocation, native behavior, or an approved retention duration.

## Discovery and ownership

The clean `work` branch contained Next.js in `apps/web`, an Express modular monolith and Prisma 7
in `apps/api`, Hocuspocus 4 in `services/collaboration`, and independent Python in
`services/ai-worker`. Contracts, presets, and tokens are the shared packages. Root AGENTS.md applied at discovery. Next.js generated apps/web/AGENTS.md during browser validation; its installed client-component, rewrite and Playwright guides were also inspected. Existing migrations already covered identity, scoped guests, RLS, meeting lifecycle,
occurrences, media device handoff, raised hands, persisted idempotent chat, agendas, mutable binary
notes, and admitted read-only audiences. No independent VRT-076 implementation or scope document
was located. Older repository-audit/README descriptions are historical; code and accepted ADRs govern.

Inspected documents: root README/manifests/lockfile/Turbo, API/database/service READMEs, architecture
README, ADR-0001 through ADR-0006 (including ADR-0003 supersession scope), PRD, MVP scope contract,
platform parity, authentication/account, authorization/RLS, database architecture, meeting management,
critical flows, retention/deletion and data-retention schedule, native README and recovery references,
design tokens, Compose, environment validation/examples, and CI. Inspected code: Prisma schema and
migration history; database client/context/repositories; Better Auth and guest middleware; policy,
audits, rate limits and privacy archive/cleanup; meeting/admission/media/engagement/agenda/grant/routes;
room contracts and OpenAPI generation; web meeting details/join/media/device/layout/chat/agenda/notes;
existing runtime and PostgreSQL tests; collaboration configuration and installed SDK hook/provider
source. LiveKit reconnect and Hocuspocus provider/hooks documentation were checked against installed
SDK declarations before implementation.

## Recovery ownership

LiveKit owns signaling/ICE recovery, reconnect backoff, tracks and republishing. Vaartiva retains the
same Room on temporary interruption. Its installed default policy bounds attempts and adds jitter;
there is no competing application media reconnect loop. SDK `Reconnected` enters `recovering` until
an API heartbeat revalidates current eligibility and the existing device-connection claim. SDK
terminal reasons (room deleted, participant removed, duplicate identity) dominate late callbacks.

API recovery performs one request at a time, at most six attempts, with five exponential waits
(500 ms base, 8 s base ceiling, 0.5–1.5 jitter). Cancellation dominates even a delayed successful
response. HTTP 401/403/404/409/410 are terminal; 409 identifies a replaced connection. Healthy device
leases renew every ten seconds. Exhaustion suspends automatic renewal until the explicit Retry
recovery action. Online and foreground events request revalidation; navigator.onLine is only a hint.
Leaving/unmounting aborts requests and releases the existing connection. Credential issuance remains
single-flight per view and goes through the existing API/token/admission/handoff transaction. A
manual media reconnect uses fresh credentials and the same logical identity. It never reapplies
initial microphone/camera defaults after the first join. SDK reconnect preserves existing selected
tracks; screen capture is not restarted automatically.

Chat and hand state reconcile from the existing authoritative endpoints; messages merge by durable
ID and sequence. Agenda SSE, media reconciliation, online, and foreground signals invalidate the
independent decision and document resources. An event arriving during a decision fetch forces a
second fetch before the client marks that state fresh. Mutations are not blindly retried. Chat keeps
its existing request key; proposals and restores have explicit durable idempotency identities.

Notes have their own socket, authorization, sync and durable-save status. Every sync message revalidates current API authority before pending updates are applied. Live read authority is also checked every five seconds; revocation or an unavailable authority closes the binding. Completed meetings reject old edit grants. Valid peers retain their independently authorized persistence grants after another editor is revoked. Media recovery does not
recreate their Y.Doc. Hocuspocus websocket retries are bounded at five attempts with exponential
jitter; a failed authorization disconnects the socket and offers fresh authorization through Retry.
Explicitly managed websocket providers must attach the document provider; its compatibility
connect/disconnect methods do not own that socket. A changed generation or capability destroys the
old binding and never replays queued old edits. No new IndexedDB/localStorage notes cache exists.

## Notes versions and recovery

`CollaborativeDocument.generation` starts at 1. `DocumentVersion` stores document identity, monotonic
number, generation, durable revision, reason, optional bounded label and creator (with current display name in the authorized history list), SHA-256 digest,
creation time, and full `Y.encodeStateAsUpdate` bytes. These are not Y.Snapshot state vectors, editor
JSON, HTML, or an incremental log. Each version reconstructs in an independent Y.Doc after current
state compaction. Preview is bounded plain text from `getText('notes')`, escaped by React, never a
provider attached to the active document. List queries retrieve metadata and octet length without
loading the binary snapshots.

Every accepted current-state save considers an automatic checkpoint: at most one per configured interval (60 seconds by default, NOTES_CHECKPOINT_INTERVAL_SECONDS accepts 30..3600),
only after a change. A manual command flushes the daemon's live document before creating a version.
Meeting end requests a coordinated daemon completion command when configured. It fences and drains
inbound messages, waits for serialized persistence, and rejects a snapshot that no longer covers
the accepted mutation counter. While still fenced, it calls the API to checkpoint durable state and
commit the lifecycle transaction before resetting a
recurring series to SCHEDULED. Its boundary is durable state, not a guarantee that every browser's
unsent keystroke has reached the daemon. A failed/unconfigured flush still allows ending media; the API returns DURABLE_ONLY and the host UI reports that recent notes may not have reached the server. Current state remains limited to 5 MiB; preview is limited
to 100,000 UTF-16 code units; history pages contain 20 entries. History has 50 slots per document;
automatic snapshots stop at capacity without blocking current persistence. Manual checkpoints and
restores fail with HISTORY_FULL rather than discard protected history. Restores reserve a pre-restore
slot. New versions continue monotonically after authorized cleanup preserves the latest version.

Read history requires an active registered membership and durable HOST/CO_HOST/PARTICIPANT meeting
role. Current admission-only viewers and restricted guests cannot read earlier confidential versions.
Late durable participants can see the shared meeting history, following the durable roster audience;
there is no per-paragraph confidentiality mechanism. Editors can checkpoint during the active meeting;
only hosts/co-hosts can restore. Completed/cancelled occurrences and ended meetings are read-only.
Fresh authorization occurs both at public command preflight and at the final API transaction.

Restore uses expected generation, target version and request UUID. The daemon authenticates the
private command, fences/drains inbound work, and flushes the latest accepted state through the API.
The API locks the logical document, checks the signed generation and current permissions, resolves
the target within that document, validates Yjs bytes, saves PRE_RESTORE, replaces current bytes,
increments generation/revision, writes DocumentRecovery and the audit atomically. Failure rolls all
of those changes back; the preceding successful flush still preserves current state. A service
failure before that flush retains only the normal durable state guarantee. No persistent recovery
lock can strand a document after a process crash.

After the commit, old connections retire and clients authorize a fresh Y.Doc named `UUID:generation`.
If a persistence response is lost after commit, the daemon performs at most two reconciliation retries: it reauthorizes a same-generation snapshot read, merges that full Yjs update, adopts the authoritative revision, and resubmits. A generation change denies that read and prevents the retry from crossing the restore boundary.

Old grants cannot load or persist the new generation; delayed old store/compaction requests acquire
the same database lock before checking generation. Response loss after commit is resolved through
the durable DocumentRecovery receipt. A retry must use the same actor, target, expected generation
and request UUID. A new request against an old generation conflicts. A daemon restart loads the
committed bytes and generation from the API. Existing refresh events and short leases also recover
when a notification is missed.

## Retention and deletion

A forward migration extends the existing DOCUMENT_VERSION retention category, preview/execute
functions and legal holds. Its installed policy is DRAFT, with no automatically approved duration.
The restricted privacy maintenance role can purge only under an APPROVED policy; the existing CLI
also requires the matching operator execution version. Cleanup preserves the latest version and the
current generation's PRE_RESTORE recovery state, honors exact resource holds, uses bounded batches,
and records the existing maintenance run/security evidence. The business role has no version UPDATE
or DELETE privilege. No automatic age-based purge is enabled by this feature.

Foreign keys restrict document, meeting and workspace deletion while dependent artifacts exist.
Account deletion retains shared records and historical membership identities, following the existing
shared-artifact review policy; it does not erase a meeting's notes or decisions for every participant.
Workspace closure and membership/session revocation deny future access through existing RLS helpers.
Personal export now includes the requesting account’s checkpoint and decision-attribution metadata through the existing leased privacy processor. Shared note bytes, historical text, decision bodies and other principals are deliberately excluded, matching the existing shared-content review policy. Whole-meeting/workspace artifact purge, historical redaction and backup expiry still require that policy review. Do not claim this feature
implements those absent deletion workflows.

## Decision register

`MeetingDecision` is independent of Yjs. It belongs to one workspace, meeting and optional occurrence.
Creator, owner and finalizer reference existing workspace memberships; restricted guests acquire no
fake user account. Owner eligibility requires active membership and a durable meeting roster role.
Owner assignment grants no permission. A related agenda item must share the workspace, meeting and
occurrence; API validation and a SQL trigger enforce that scope. Deleting an agenda item clears the
link without deleting the decision. Removing an owner retains the historical association and marks
the displayed owner inactive. Account anonymization follows existing account policy.

| Audience/action | Read | Propose | Edit/assign/finalize/archive |
| --- | --- | --- | --- |
| Active host/co-host | Yes | Yes | Yes, while scope open |
| Active durable participant | Yes | Yes, text only | No |
| Current admission-only registered viewer | Current occurrence | No | No |
| Admitted restricted guest | Current occurrence | No | No |
| Removed member, revoked admission/session | No | No | No |
| Ended/completed occurrence, durable role | Yes | No | No |

PROPOSED may become ACCEPTED, REJECTED or DEFERRED. DEFERRED may return to PROPOSED or be finalized.
ACCEPTED/REJECTED may become SUPERSEDED; SUPERSEDED is terminal. Finalized text/rationale/ownership
cannot be rewritten. Correction requires a new proposal and explicit supersession. Finalizer and
time are assigned by the API. Archival is a separate explicit command and retains the record.

Create uses a UUID request key and canonical input digest; the same actor/input returns the existing
record after response loss. Changed input with the same key conflicts. Updates require expectedRevision;
per-scope advisory locking plus a revision condition prevents concurrent lost updates. Audit and
business changes commit together; minimal occurrence-scoped `decision.changed` events publish only
after commit. The process-local event bus is best effort, with authoritative refetch on connect,
notification, foreground and online. Multi-API fanout still needs a broker before horizontal rollout.

The API returns 20 records per page, ordered by immutable createdAt descending with UUID tie-breaker.
The before cursor is an authorized record ID. Background reconciliation refetches the loaded page
range, including its oldest displayed boundary when new records arrive. Loading older records uses
the same cancellable reconciliation path; only scope/filter changes reset pagination depth.
Filters include status, owner, agenda item, archived,
and a bounded title/description search. A register accepts at most 500 records, including archived.
There is no external search engine. Returned capabilities drive UI affordances; the backend remains
the authority. The shared lifecycle lives in `packages/contracts/src/decisions.js` with declarations
and an explicit Node-compatible package export.

## HTTP and events

Use the existing `/api/business` web proxy for these API routes:

- `GET/POST /meetings/:id/decisions`; `GET/PATCH /meetings/:id/decisions/:decisionId`.
- `GET /guest/decisions`, scoped entirely by the guest session.
- `GET/POST /meetings/:id/notes/versions`; `GET /meetings/:id/notes/versions/:versionId`.
- `POST /meetings/:id/notes/versions/:versionId/restore` with expectedGeneration and requestId.

Occurrence IDs are explicit query/body fields. Unknown fields, identity/ownership mass assignment,
invalid statuses, oversized text and invalid revisions are rejected. Mutations reuse same-origin
checks, server-side rate limits, central AppError envelopes, and private/no-store responses.
OpenAPI and generated types describe browser-facing contracts. Internal snapshot/command routes
require both the service key and a valid signed document grant. Keep both directions private.

The existing agenda SSE carries agenda, notes-restored/checkpoint and decision-change invalidations.
SSE needs unbuffered WebSocket-capable ingress, `no-transform`, and identity encoding through the
Next.js proxy; compressing its small messages can delay delivery. Reauthorization precedes each
notification and heartbeat. Streams renew after 60 seconds and are not durable replay cursors.

## Configuration and deployment

Add `COLLABORATION_CONTROL_URL` to the API, pointing to the private HTTP origin of the existing
collaboration listener. HTTPS is required in production. Keep COLLABORATION_API_URL on the daemon,
COLLABORATION_GRANT_SECRET on both services, and NEXT_PUBLIC_COLLABORATION_URL in the web build.
The browser receives no service credential. Retain one daemon per document set, private authenticated
control ingress, WebSocket upgrade support, and proxy timeouts longer than the lease/heartbeat.
No Redis, Python, Compose service or background platform is needed for these features.

## Native scope

The checked-in Expo VRT-053 client is proposed, not approved as an active release capability:
ADR-0005 remains Proposed and ADR-0001 is accepted. Native recovery, version UI and decision cards
are deferred. Shared serializable contracts and responsive web are implemented; they are not proof
of Android/iOS functionality. The native archive/restoration documents are unchanged. The user explicitly reconfirmed native deferral and keeping automatic age-based deletion disabled on 2026-12-12.

## Manual verification

1. Start isolated local PostgreSQL, apply migrations with the DDL owner, and run the API with its
   restricted business/auth roles. Start the existing daemon and web using the configuration above.
2. Create/start a meeting as a verified host. Admit a second account. Connect media with LiveKit
   configured; toggle microphone/camera off, interrupt the network, and recover. Confirm SDK recovery,
   disabled devices, business reconciliation and independent notes status. Exhaust connectivity,
   retry manually, then leave during another recovery and verify no late reconnect.
3. While an attendee is offline, remove it as host. Restore connectivity; media credentials, notes,
   versions and decisions must deny that attendee. Repeat with session/membership revocation.
4. Open two authorized notes editors. Enter known text, wait for the second editor, save a labeled
   checkpoint, change text, and preview the saved version. Preview must be read-only and unchanged.
5. Restore with both editors connected. Confirm a PRE_RESTORE version contains current accepted
   edits, both editors show historical content, and a stale offline client cannot reintroduce edits.
6. Stop/restart the daemon after restore. Confirm the committed generation and text survive. Retry
   the same restore request UUID after simulated response loss; it must not advance generation twice.
7. Create a decision with an eligible owner and agenda item. Verify the other client receives it
   exactly once. Submit simultaneous revision-based changes; one must conflict. Finalize, supersede
   and archive using server capabilities; try equivalent requests as an admitted read-only viewer.
8. End the meeting/occurrence. A durable completion checkpoint exists; history and decisions remain
   readable to durable authorized roles and read-only, with admission-only access removed.
9. At 390 px width, inspect cards/forms/history, tab through actions, open/cancel confirmations,
   and confirm loading, errors and statuses are announced without relying on color.
10. Preview DOCUMENT_VERSION retention with the existing privacy CLI. Execution of its installed
    DRAFT policy must fail. Only test approved cleanup/holds in a disposable database unless a real
    policy has separately been approved.

## SDK references checked

- [LiveKit connection recovery](https://docs.livekit.io/intro/basics/connect/) and [Room events](https://docs.livekit.io/reference/client-sdk-js/enums/RoomEvent.html).
- [Hocuspocus provider events](https://tiptap.dev/docs/hocuspocus/provider/events) and [server hooks](https://tiptap.dev/docs/hocuspocus/server/hooks).
- [Yjs full document updates](https://docs.yjs.dev/api/document-updates).

Installed declarations/source were authoritative for the exact provider attachment, retry configuration,
message-drain hooks and SDK terminal reasons used here. A state vector alone does not prove that
pending delete sets were durably saved; the daemon uses a synchronous mutation counter instead.

## Additional acceptance evidence

The real browser suite runs axe WCAG 2 A/AA and WCAG 2.1 AA checks on the decision register,
current notes and historical preview before restoration. It also verifies the checkpoint creator's
display name. The database/provider tests revoke a real authenticated editor session while it has
pending changes: those changes reach neither other clients nor persistence, while a still-authorized
peer continues editing and saving. A separate assertion denies the old edit grant after meeting
completion. Privacy export checks prove lease and account isolation and exclude shared content;
the existing Moto suite verifies the resulting archive is stored and then removed.
