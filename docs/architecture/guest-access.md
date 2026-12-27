# Restricted meeting guests (VRT-030)

`User` authenticates a registered account with Better Auth. `WorkspaceMember` grants a registered account a current role in one workspace. `GuestIdentity` is a separate unregistered human, restricted to one meeting. No guest receives a User row, personal workspace, organization membership, or organization role. Express maintains distinct `principal` and `guestPrincipal` request fields; registered account middleware never accepts a guest cookie.

## Link and session lifecycle

An active meeting creator or active roster HOST/CO_HOST can create a one-use guest link for a `SCHEDULED` or `IN_PROGRESS` meeting. The link has a 24-hour expiration, 256 random bits, and a URL fragment. Only a SHA-256 digest is stored. The raw link appears once in the host creation response; subsequent list results contain metadata only. A link may be revoked before use. Inspection is a POST that does not consume the link. Redemption requires an explicit guest name and serializes on the workspace/meeting rows so competing redemptions cannot create two identities. The issuer's current meeting authority is checked again at redemption.

Redemption creates a meeting-scoped `GuestIdentity` in `PENDING` and a 12-hour `GuestSession` in one transaction. The independent `vaartiva_guest_session` cookie is HttpOnly, SameSite Strict, Secure in production, and path-limited to `/api/business/guest`. Its opaque secret is stored only as a SHA-256 digest. A valid session proves a guest identity; it does not prove admission. Session reads report `EXPIRED` after guest expiry or meeting end/cancellation. Sign-out revokes the session. Guest endpoints require the configured web Origin for mutations and use database-backed fixed-window rate limits for link inspection and redemption; rejected requests do not extend a window.

## Withdrawing a pending request

Signing out while waiting also withdraws the current unexpired request. Migration `20270309000000_pending_guest_withdrawal` adds a parameterless function limited to the authenticated guest, meeting and workspace in the current transaction. It can only change `PENDING` to `REVOKED`. It grants no general update privilege. Apply the migration before deploying the API.

`POST /guest/sign-out` keeps its existing response. The API records `guest.request.withdrawn` when applicable and revokes the session in the same audited transaction. The admission stream signals a refresh after commit. A concurrent host decision checks the previous status in the write. If admission wins first, sign-out still ends the guest session and leaves the admitted roster entry intact. The guest must explicitly connect before sharing media.

## Admission and isolation

The authorized host may move `PENDING` to `ADMITTED`, `DENIED`, or `REVOKED`; `ADMITTED` may move to `REVOKED`. Admission creates a `MeetingParticipant` with `PARTICIPANT` role in the same transaction. SQL enforces exactly one of `workspace_member_id` or `guest_identity_id`, guest meeting/workspace scope, guest-only PARTICIPANT role, and a durable roster row for every admitted guest. Prior registered participant rows retain their member reference. The API authorizes host operations through current membership plus meeting creator/roster status, and scopes every guest query to the requested meeting. Guest sessions cannot use account, workspace, member, or host routes.

Access-changing transactions write `access_audits` rows with actor, target, scope, action, state, and request ID. Audit rows omit link and session secrets and cannot be updated or deleted through normal SQL. Production retention/export policy remains to be configured.

## API and web

Host API: `GET/POST /meetings/:id/guest-invitations`, `DELETE /meetings/:id/guest-invitations/:invitationId`, `GET /meetings/:id/guests`, and `POST /meetings/:id/guests/:guestId/{admit,deny,revoke}`. All require a verified Better Auth session and current meeting host authority. The host page is `/meetings/:id/guests`.

Guest API: `POST /guest/invitations/{inspect,redeem}`, `GET /guest/{session,admission}`, `GET /guest/admission/events`, and `POST /guest/sign-out`. The browser join page is `/join`. It removes the secret from the address bar after loading, offers a browser-local device check, and requires an explicit name submission. Redemption creates the pending request. While waiting, an authorized SSE stream signals changes and the page refreshes the authoritative state on a bounded timer. A stream is session-scoped, rechecked, and closes after one minute. After admission, the browser may request a scoped media credential when the host starts a session. For scheduled meetings the guest identity binds to the currently eligible occurrence; a one-use guest link must be reissued for a later occurrence. The host page also shows registered pending requests from the separate meeting-admission API.

## Local verification

Start PostgreSQL and Mailpit using the commands in [workspaces](./workspaces.md), then apply reviewed migrations and run the API and web. Run `bun run check` and `TEST_DATABASE_URL=<local database ending _test> bun run db:test`. The guest integration suite also exercises a meeting created through the management API. To inspect the UI manually, create a meeting with `POST /workspaces/:workspaceId/meetings` while signed in as an eligible owner or admin, open `/meetings/<meeting-id>/guests`, create a link, and open it in a separate browser profile. Request admission, admit or deny from the host page, and confirm the waiting-room state changes. Guest and registered-account sessions should remain isolated.

LiveKit joining and disconnection, meeting chat, collaboration documents, private knowledge, transcripts, recording, AI actions, and consent decisions need independent capability checks when those features arrive. Admission alone grants none of them. There is no broad guest discovery endpoint or generic workspace access for guests.
