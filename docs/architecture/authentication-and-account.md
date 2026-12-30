# Authentication and account settings

VRT-027 uses self-hosted Better Auth in the Express API. The existing `users` table remains the only person identity. Better Auth stores credential or Google provider accounts, PostgreSQL sessions, verification tokens, and rate limits in API-owned tables. Prisma Migrate is the only schema migration authority.

Next.js serves branded pages and forwards `/api/auth/*` and `/me*` to Express from one public origin. Browser cookies are HTTP-only. Express checks the database-backed Better Auth session on every account request and rejects unverified identities. It derives the user ID from that session. Account mutations also require the configured `WEB_APP_URL` Origin. Session lifetime is seven days with a one-day refresh interval and no cookie cache.

Authentication rate limits use PostgreSQL and default to the direct Express peer. A shared Next.js proxy therefore shares a rate bucket. For a dedicated private reverse proxy see [trusted auth ingress](../deployment/production-runbook.md#trusted-auth-ingress). With that opt-in, the peer must match the configured IP and supply exactly one valid client IP. Other peers and malformed headers are refused before Better Auth. Ordinary forwarding headers have no authority.

Email/password accounts require verification before sign-in. Better Auth hashes passwords and manages verification/reset tokens. The API delivers links through SMTP. Google OAuth is enabled only when both Google credentials are configured; Google identities must have verified email. Implicit account linking and native profile mutation endpoints are disabled. Existing users have no credential/provider account and remain unverified after migration. Matching an existing email does not grant account access; resolve legacy identities through a separate verified ownership process.

The API owns `GET/PATCH /me`, `GET/PATCH /me/settings`, and `GET/PUT/DELETE /me/avatar`. Only display name, theme, and IANA time zone are editable. Email and identity metadata are read-only. The avatar bucket remains private: the server decodes and re-encodes uploaded JPEG/PNG/WebP images as bounded WebP, writes a server-generated R2/Moto key, updates the user's key with a compare-and-swap write, and best-effort deletes old objects. Avatar reads use the authenticated account's key and stream through Express. Failed cleanup logs a key for manual reconciliation.

Use the authoritative [local development guide](../../infra/README.md) to configure and start local PostgreSQL, Moto, and Mailpit with Compose. Mailpit's inbox is at `http://127.0.0.1:8025`; its SMTP listener is `127.0.0.1:1025`. Set `DATABASE_URL` and auth/SMTP variables in ignored `apps/api/.env`. Keep `WEB_APP_URL` and `BETTER_AUTH_URL` equal to the public Next.js origin, normally `http://localhost:3000`. Set `API_INTERNAL_URL` for Next.js if Express is not at `http://127.0.0.1:5000`. Generate `BETTER_AUTH_SECRET` with a cryptographic random generator. In production, use HTTPS, a secret manager, authenticated TLS-capable SMTP, and a private R2 bucket. The Google OAuth redirect URI is `<BETTER_AUTH_URL>/api/auth/callback/google`; configure it in Google Cloud Console before enabling Google sign-in.

## Local acceptance

From the repository root:

```bash
bun run infra:setup
# Generates synchronized local settings and backs up existing files; no secret is printed.
bun install --frozen-lockfile
docker compose up -d postgres db-init object-storage storage-init mailpit
bun run db:validate
bun run db:migrate:deploy
bun run storage:bootstrap
bun run dev
```

Check that the reviewed migration is targeting only the intended local development database before `db:migrate:deploy`. Then open `http://localhost:3000/sign-up`. Register, open Mailpit at `http://127.0.0.1:8025`, follow the verification link, sign in, edit profile and preferences, upload/replace/remove an avatar, sign out, and request a password reset. Confirm a second account cannot read the first account's avatar. `bun run db:test` uses disposable local PostgreSQL databases; `bun run storage:test` tests the object-storage integration against Moto. Production Google OAuth, SMTP delivery, HTTPS cookie behavior, and R2 access need separate live verification. Guest meeting participation is future work and does not create a user or Better Auth session here.

## Verification screen

The API sets a signed, HttpOnly, SameSite=Lax cookie scoped to `/api/auth`
after signup or a correct password on an unverified account. The cookie expires
after 30 minutes and uses Secure in production. The name comes from the current
signup submission. A duplicate registration cannot reveal a stored name.
`GET /api/auth/pending-registration` returns only that browser's unexpired context
with private, no-store caching. The browser cannot substitute an address or
verification result through the query string.

Resend requires the matching address and the fixed callback
`/verify-email?verified=1`. A one-minute resend cooldown supplements the database
rate limit of five requests in 15 minutes. The server recognizes Better Auth's
successful callback from its response headers. It replaces the pending context
with a five-minute confirmation and clears it on successful password sign-in or
sign-out. Direct visits with no context offer sign-in and fresh registration.
Verification remains entirely within Better Auth.
