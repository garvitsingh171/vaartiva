# Collaboration service

The Hocuspocus process serves occurrence-scoped Yjs meeting notes. The Express API remains the only
service with Prisma access: it issues signed 90-second document grants, rechecks the meeting role on
snapshot reads and writes, and stores binary Yjs snapshots in PostgreSQL. Set
`COLLABORATION_GRANT_SECRET` to the same random value of at least 32 bytes in the API and this
process. It signs scoped grants and authenticates service-only snapshot calls; never expose it to the
browser. Set `COLLABORATION_API_URL` in this process. Configure `NEXT_PUBLIC_COLLABORATION_URL` in the web app
with the browser-reachable `ws://` or `wss://` endpoint. Production requires TLS for the API and
browser WebSocket endpoint.

For local development, copy `.env.example` to the ignored `.env`, configure the same API grant/service secret in both processes,
and run `bun run dev:collaboration` from the repository root. Without `COLLABORATION_API_URL`, the
service falls back to the bounded `dev-` document names and shared development token; that mode is
ephemeral and must not be used for meeting notes. Use `COLLABORATION_HOST=0.0.0.0` only when the
service needs to accept connections from another container.

The daemon has a 5 MiB document/frame bound, a 1 MiB pre-authentication queue bound, a five-second
maximum snapshot debounce, graceful unload/shutdown flushing, and closes connections before grant
expiry to leave time for an authorized unload flush. The API uses a database advisory lock plus revision compare-and-swap so concurrent stale
snapshots fail rather than overwrite newer state. Run one collaboration process per document set:
multi-process document fan-out is not configured; bounded same-generation reconciliation handles a lost save response. Notes
remain visible only to principals with current meeting read access. The active meeting role may edit
through the Hocuspocus read-only protocol gate. The API revalidates every sync message before it
can apply pending writes, and each live connection revalidates read access every five seconds.
An unavailable or revoked authority closes that binding. Ended meetings reject writes even under
a previously issued edit grant; completion explicitly flushes before the lifecycle transition.

Awareness is ephemeral. The service replaces client-supplied identity with the authorized API
principal, limits cursor values, rejects attempts to replace another client's awareness state, and
lets Hocuspocus clear presence on disconnect. The web editor distinguishes unsaved changes, server
confirmation, and persistence errors. Snapshots are debounced by up to five seconds, so a process
crash can lose edits that have not yet reached the API.

Admitted restricted guests and registered attendees without a durable meeting role receive
read-only notes grants scoped to their admitted meeting occurrence. The API rechecks the active
guest session or registered admission for each snapshot operation. Native UI remains deferred
under the web-first decision. Agenda changes publish process-local, occurrence-scoped reconciliation
events after successful database commits; web clients refetch canonical state on events and reconnect.
Deployments with multiple API replicas need shared event fanout for prompt cross-replica updates.

Run `bun run lint --filter=@vaartiva/collaboration`,
`bun run typecheck --filter=@vaartiva/collaboration`,
`bun run test --filter=@vaartiva/collaboration`, and
`bun run build --filter=@vaartiva/collaboration`.

## Version checkpoints and recovery

Providers bind to `documentUUID:generation`, using the generation and grant returned by the API.
The daemon exposes `/internal/notes-command` on this same HTTP listener, protected by the shared
service secret. Set `COLLABORATION_CONTROL_URL` on the API to its private HTTP origin. Do not expose
this control path through a public proxy. Full checkpoints flush the live document before the API
creates history. Restore fences and drains accepted message handlers, serializes pending stores,
flushes a pre-restore state, and commits through the API's generation-checked transaction. Retired
names/grants never target a new generation. Store acknowledgements use a synchronous document
mutation counter, including deletions, and are distinct from provider synchronization.

See [the operating contract](../../docs/architecture/meeting-recovery-and-decisions.md) for the
commit point, retry receipts, retention, failure behavior and current single-process limit.

Persistence considers the active editors' independently scoped grants. Revoking the most recently
connected editor does not prevent an authorized peer's accepted changes from being saved. No
snapshot bytes are returned by the internal access check endpoint. The extra round trip per sync
message is intentional at the current small-room scale; benchmark database capacity before scaling.

## Typed whiteboard documents

WHITEBOARD documents reuse existing API-issued generation grants, per-message authorization,
Yjs persistence and the single Hocuspocus daemon. Canvas-specific validation and monotonic deletion
markers live in `src/canvas.ts` and the shared contracts package. Coordinated meeting completion
also fences/drains/flushes live canvases in that meeting scope. Notes restore remains document-specific.
See [canvas limits, state semantics and recovery](../../docs/architecture/collaborative-workspace.md).
No second collaboration backend or multi-daemon synchronization is introduced.
