# Meeting management (VRT-037/VRT-038)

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

Lifecycle transitions, media tokens/presence, host transfer, and general registered participant assignment require separate APIs and grants. Later lifecycle work must add transition-specific authorization and database protections; generic metadata PATCH cannot start, end, or cancel a meeting.

## Local verification

Apply the reviewed Prisma migration using the DDL owner and run the API with separate restricted business and authentication credentials. See [database architecture](./database-architecture.md) for provisioning and migration commands. Run `bun run check`, then `TEST_DATABASE_URL=<local database ending _test> bun run db:test`; the database tests create disposable databases and exercise restricted roles. For a manual flow, initialize a personal workspace or create an organization, POST a meeting, GET/list it, PATCH with `expectedVersion: 1`, repeat the stale PATCH to observe 409, and use the returned meeting ID in the [guest workflow](./guest-access.md).
