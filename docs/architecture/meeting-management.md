# Meeting management (VRT-037–VRT-040)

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

## Creation credentials (VRT-039/VRT-040)

Creation now issues a globally unique twelve-digit public meeting ID, shown as four groups of three. The room UUID remains the management API identifier and is never used as an invitation credential. The API draws the public ID and optional six-digit passcode with `crypto.randomInt`; leading zeroes are preserved. It issues an independent `mi_` token containing 32 random bytes, persists only its purpose-scoped SHA-256 digest, and builds `WEB_APP_URL/join#meeting=<token>` from the validated trusted origin. The fragment keeps the token out of HTTP requests and access logs. Tokens and passcodes are returned only by the successful creation response, with `Cache-Control: private, no-store`; general meeting reads and listings expose `meetingId` and `requiresPasscode` but no secrets.

Passcodes default to enabled and may be disabled by the creating host. The API stores a uniquely salted scrypt representation (N=32768, r=8, p=1, 64-byte output), never plaintext. Disabled passcodes have no active hash. A passcode is a limited-entropy challenge: any future verifier must use rate limits, bounded attempts and abuse monitoring. Neither the public ID, invitation token nor passcode grants workspace or meeting access by itself. Guest admission, participant joining, invitation expiration/revocation/rotation and media tokens remain separate work. The `/join` web page currently gives a truthful unavailable state for meeting links and clears the fragment from browser history; it does not redeem the token.

The forward migration `20261219000000_meeting_credentials` adds nullable unique public IDs and token digests to preserve historical rooms without inventing credentials. Historical rooms have no creation link or passcode to recover. A database insert policy requires both identifiers for new API-created rooms. Uniqueness constraints are authoritative; the service retries only recognized generated-credential conflicts, with a fresh transaction each time, at most five attempts. The HOST row and access audit commit in the same transaction. Existing rows can receive credentials only through a separately reviewed secure backfill and delivery process; no automatic backfill is performed.

The web workspace page offers creation to personal owners and organization owners/admins, submits through the existing same-origin API client, and keeps the one-time sharing details in component memory only. Closing the sharing view discards the plaintext credentials. Browser clipboard failure exposes a selectable text fallback. A lost creation response cannot be reconstructed; the host must create a new meeting until credential rotation/re-sharing is designed. Production telemetry must not collect URL fragments or send invitation links to third-party analytics. The join page sets `Referrer-Policy: no-referrer`; HTTPS is required for the configured production origin.

Lifecycle transitions, media tokens/presence, host transfer, and general registered participant assignment require separate APIs and grants. Later lifecycle work must add transition-specific authorization and database protections; generic metadata PATCH cannot start, end, or cancel a meeting.

## Local verification

Apply the reviewed Prisma migration using the DDL owner with `bun run db:migrate:deploy` after confirming the target URL, then run the API with separate restricted business and authentication credentials. See [database architecture](./database-architecture.md) for provisioning. Run `bun run check`, then `TEST_DATABASE_URL=<local database ending _test> bun run db:test`; the database tests create disposable databases and exercise restricted roles. For a manual web flow, sign in, open a personal workspace or an organization where you are owner/admin, select **Create meeting**, enter a name, choose whether to require a passcode, and submit. Copy the link, ID, passcode, or complete invitation from the success panel before selecting **Done**. The meeting then appears in the workspace list without its one-time credentials. The link currently opens an unavailable join state. For API management, GET/list the meeting, PATCH with `expectedVersion: 1`, and repeat the stale PATCH to observe 409. The separate [guest workflow](./guest-access.md) uses its own `gi_` invitations.
