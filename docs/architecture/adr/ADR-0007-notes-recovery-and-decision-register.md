# ADR-0007: Generation-scoped notes recovery and independent decisions

- **Status:** Accepted for this implementation; release evidence is tracked separately
- **Date:** 2026-12-12
- **Related:** [ADR-0003](./ADR-0003-repository-ownership.md), [ADR-0006](./ADR-0006-agenda-and-collaborative-notes.md), [operating contract](../meeting-recovery-and-decisions.md)

## Decision

Retain API-owned PostgreSQL persistence and the single Hocuspocus process per document set.
Historical notes versions contain independent, full Yjs v1 updates. Restoration increments a logical
document's generation; the provider name and signed grant include that generation. A document's
transaction-scoped PostgreSQL advisory lock serializes persistence, checkpoint creation, and restore.
Generation authorization happens after acquiring that lock, including on reads. Applying an old
update to the current Y.Doc is never a restore operation.

The existing daemon exposes a private, service-authenticated HTTP command on its existing listener.
For restore it fences inbound messages, drains handlers already admitted, serializes and flushes the
latest accepted document, and asks the API to atomically save a pre-restore version, replace current
bytes, advance the generation, record an idempotency receipt, and append the audit. That database
transaction is the restore commit point. Stale persistence fails against the generation check.
Clients discard the retired Y.Doc and its pending changes before obtaining a new generation grant.

Structured meeting decisions are relational records independent of notes text. They use existing
workspace memberships, meeting/occurrence ownership, agenda associations, policy evaluation,
transactional audits, and the existing occurrence event bus. Decision revisions prevent lost updates;
final decisions can be superseded and archived but their text cannot be silently rewritten.

## Consequences

The API adds Yjs for validation and safe plain-text historical previews. The daemon has no database
credential. No additional WebSocket, event ledger, distributed lock service, job platform, or shared
business persistence package is introduced. Events carry identifiers and revisions, not private
notes or decision descriptions. Clients refetch canonical resources after notifications and reconnect.

A single daemon remains mandatory; PostgreSQL fencing alone does not synchronize multiple live
Y.Docs. Ordinary crash loss remains bounded by the existing five-second snapshot debounce. A restore
response can be lost after commit; a durable request receipt makes the same request safe to retry.
Retention uses the existing approved-policy/hold maintenance boundary, with no new approved duration.
Native UI remains deferred under accepted ADR-0001; proposed ADR-0005 is not silently accepted here.

## Live authorization follow-up

For this implementation, per-sync API authorization supersedes ADR-0006's bounded post-end edit
lease: completed meetings reject writes from existing grants as well as new grants. Completion
fences inbound notes messages, drains admitted handlers, and flushes accepted state before transition.
The daemon then invokes the API's authorized completion transaction through its private command
callback while retaining that fence through commit. Disconnecting/unloading the live document does
not release an active command fence. Only this coordinated command can report `FLUSHED`; an
unconfirmed command retains the existing `DURABLE_ONLY` outage fallback. The daemon checks read authority every five seconds and
closes bindings whose authority cannot be renewed. Snapshot persistence can use any currently
connected authorized editor grant, preventing a revoked editor from blocking valid peers. The
service receives only a 204 authorization result from the access endpoint, not snapshot contents.
The user explicitly retained native deferral and disabled automatic age-based deletion on
2026-12-12; these are scope decisions, not missing native or automatic-expiry implementations.
