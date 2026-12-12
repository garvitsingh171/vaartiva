# ADR-0006: Structured agendas and occurrence-scoped collaborative notes

- **Status:** Accepted
- **Date:** 2026-12-11

## Context

Meeting agenda items have bounded business fields, ordering, status transitions, and host-managed
permissions. They need relational integrity and predictable conflict handling. Meeting notes are
unstructured concurrent content and need Yjs synchronization. A recurring meeting's occurrences are
distinct confidential sessions, so sharing one notes document across the series would leak content
between sessions.

## Decision

Keep agendas as API-owned PostgreSQL records. Protect item ordering with an agenda revision, a
transaction-scoped lock, and atomic reorder requests that contain every item exactly once. Keep the
collaboration service separate from the business API and use a binary Yjs state snapshot in
PostgreSQL as the durable synchronization state. Resolve one agenda and one notes metadata
record per meeting occurrence; meetings without an occurrence use the meeting ID scope. Composite
foreign keys enforce workspace and meeting ownership, while partial unique indexes enforce canonical
records for both null and non-null occurrence scopes.

## Consequences

The API remains the authorization and migration owner. Agenda mutation conflicts are explicit 409
responses. The binary snapshot table preserves Yjs state without converting the document to JSON.
The API issues signed, document-scoped grants with a 90-second lease and rechecks current meeting
permissions on snapshot operations. A private shared service key protects snapshot routes from
direct browser writes. The collaboration process has no database credentials and flushes snapshots
through API routes. Hocuspocus gates read-only writes and awareness identity is
derived from API-authenticated context. Admitted registered attendees without a durable meeting
role and admitted restricted guests receive read-only agenda and notes access scoped to their
current meeting occurrence. They cannot mutate agenda data or persist collaborative updates.
Committed agenda changes publish occurrence-scoped in-process events; clients refetch authoritative
state after each event and reconnect. The runtime is single-process per document set; five-second
snapshot debounce bounds the recent-edit loss window but cannot eliminate loss on a crash. Native
agenda and notes UI remain deferred under the web-first decision.

Alternatives considered: implementing agenda ordering as a CRDT (unnecessary for small structured
lists); sharing a single recurring-series notes document (confidentiality risk); storing only editor
JSON (loses Yjs synchronization state); and placing Prisma ownership in the collaboration service
(conflicts with ADR-0003).
