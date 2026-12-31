# Local startup and deployment

No hosted resources have been provisioned. These steps apply to a new installation. The intended web origin is `https://vaartiva.garvitsingh171.com`. Obtain approval for the target accounts, data, costs, deployment and DNS before making remote changes.

## Local database switch

1. Keep any existing checkout, secret files and Docker volumes intact. Use a clean worktree of this branch. Inspect `docker compose ls`, `docker volume ls` and `bun run infra:check-ports`. The new PostgreSQL volume is `vaartiva_postgres_mvp_v1`. If that volume already contains another database or the old stack owns the ports, stop here and select a separate environment. Never use `down -v`, reset Prisma or edit migration history.
2. Run the [README setup](../README.md). `bun run infra:setup` writes local URLs and independent passwords to ignored files, creates service keys under `infra/secrets/service-auth` and backs up changed files under `infra/backups`. It preserves existing optional credentials and switches. Review which are enabled before starting an existing checkout. Keep backups private. The setup script does not connect to a database.
3. For a manual identity check before the first migration, start PostgreSQL alone and verify the database is `vaartiva`, the operator is `vaartiva_local` and the public table count is zero. An existing table means stop and identify the volume.

```sh
docker compose up -d --wait postgres
docker compose exec -T postgres psql -U vaartiva_local -d vaartiva -c "SELECT current_database(), current_user, count(*) FROM pg_tables WHERE schemaname='public'"
bun run db:validate
bun run db:generate
bun run db:migrate:deploy
bun run db:migrate:deploy
bun run db:migrate:status
bun run db:diff:check
bun run dev:local
```

Compose boots the migration container automatically on normal startup. The second deploy must report zero pending migrations. The last diff must report no change. Never aim this branch at an existing historical database. To return to the old environment, stop the new stack, restore the old checkout and point its configuration at its original database and volume. The five-file schema has no in-place downgrade or data import.

The verified disposable database was `vaartiva_release_test` on loopback port 57439. This was isolated from the normal local port 5433. The old 117 migrations were replayed separately. The new empty target passed deploy, second deploy, status, Prisma diff, client generation and integration tests. Catalog checks found 218 foreign keys, 145 RLS policies, 176 non-internal triggers, 313 indexes including Prisma metadata and five retention defaults.

## Fresh Neon project

Use a new project or a genuinely empty database on an isolated branch. A branch cloned from an old database may contain all of its tables. Confirm PostgreSQL 17, the `vector` extension and the expected **direct** hostname, database and owner in the console. Use a secret manager or libpq service configuration to supply connection details. Avoid printing credentials in shell history and logs.

| Variable | Local identity on 127.0.0.1:5433 | Hosted use |
|---|---|---|
| `MIGRATION_DATABASE_URL` | `vaartiva_local` | Direct schema owner, migration shell only |
| `DATABASE_URL` | `vaartiva_app_local` | Restricted business login in `vaartiva_app` |
| `AUTH_DATABASE_URL` | `vaartiva_auth_local` | Separate Better Auth login in `vaartiva_auth` |
| `PRIVACY_DATABASE_URL` | `vaartiva_privacy_local` | Job login in `vaartiva_privacy` |
| `MEETING_WORKER_DATABASE_URL` | `vaartiva_meeting_worker_local` | Cleanup login in `vaartiva_meeting_worker` |
| `TEST_DATABASE_URL` | Local operator on `vaartiva_test` | Leave unset on hosted services. Tests require isolated loopback databases. |

1. Export the intended direct owner URL as `MIGRATION_DATABASE_URL` in an isolated migration shell. Use `postgresql://USER:URL_ENCODED_PASSWORD@DIRECT_HOST/NEW_DB?sslmode=verify-full`. Prisma loads `infra/.env` when present. An explicitly exported migration URL takes precedence. Never rely on a remembered default.
2. In an authenticated `psql` session connected to that same owner endpoint, check the following before writing anything. Compare `\conninfo` with the expected direct host. Expect the intended database and role, zero public tables and a vector version.

```sql
\conninfo
SELECT current_database(), current_user, count(*) FROM pg_tables WHERE schemaname='public';
SELECT default_version FROM pg_available_extensions WHERE name='vector';
```

3. From the repository root, use the following in that verified session. [Neon's role documentation](https://neon.com/docs/reference/compatibility) explains why SQL-created roles avoid the elevated privileges granted to many console-created users. Choose independent passwords interactively. If the host rejects a grant, stop and resolve its role requirements before continuing.

```sql
\set ON_ERROR_STOP on
\i infra/postgres/provision-roles.sql
CREATE ROLE v_app LOGIN INHERIT;
CREATE ROLE v_auth LOGIN INHERIT;
CREATE ROLE v_privacy LOGIN INHERIT;
CREATE ROLE v_cleanup LOGIN INHERIT;
GRANT vaartiva_app TO v_app;
GRANT vaartiva_auth TO v_auth;
GRANT vaartiva_privacy TO v_privacy;
GRANT vaartiva_meeting_worker TO v_cleanup;
\password v_app
\password v_auth
\password v_privacy
\password v_cleanup
```

4. Run the six Bun database commands from validation through diff above. Run each runtime login through `SELECT current_database(), current_user` and verify it belongs only to its intended group. Use the corresponding hosted credentials in the table. Prefer pooled application URLs after testing transaction-scoped tenant context. Keep the direct URL for migrations. Each process opens its own connections, so count all API, auth and job pools against project limits. Remove the owner URL from the runtime environment.
5. Run the API configuration check and start the new preview against these restricted logins. Confirm readiness, register a test user, verify workspace isolation and guest expiry, and exercise a temporary file and a task. Keep the old database untouched until the owner accepts the switch.

## Hosted configuration

Use server secret stores. Every origin below is a bare HTTPS or WSS origin without a path. Generate distinct 32-byte or longer secrets. No database URL or provider credential belongs in a public Next.js variable.

| Runtime | Configuration |
|---|---|
| Next.js on Vercel | Root `apps/web` with workspace sources included. Install from the repository root using `bun install --frozen-lockfile`, build `bun run --cwd apps/web build` from root or `bun run build` from the app directory. Set build-time `API_INTERNAL_URL` to the Express HTTPS origin and `NEXT_PUBLIC_COLLABORATION_URL` to the WSS service. Rebuild on origin changes. |
| Express on Render | Use Node 22.13+ with Bun 1.3.14. Set `NODE_ENV=production`, `HOST=0.0.0.0`, platform `PORT`, application and auth database URLs, `BETTER_AUTH_SECRET`, `WEB_APP_URL` and `BETTER_AUTH_URL` both equal to the intended web origin. Probe `/ready`. Google login uses `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` and the web origin plus `/api/auth/callback/google`. |
| Collaboration | Set `NODE_ENV=production`, `COLLABORATION_HOST=0.0.0.0`, `COLLABORATION_PORT`, `COLLABORATION_API_URL` and shared `COLLABORATION_GRANT_SECRET`. Express needs that same secret and `COLLABORATION_CONTROL_URL`. Forward WebSocket upgrades and restrict internal control paths at the proxy. |
| LiveKit Cloud | Express needs `LIVEKIT_URL=wss://PROJECT_HOST`, `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET`, `LIVEKIT_DEPLOYMENT_MODE=cloud`. The browser receives a short-lived scoped token. Use the same WSS origin for the worker. |
| Cloudflare R2 | Keep the bucket private. Set `OBJECT_STORAGE_PROVIDER=r2`, `OBJECT_STORAGE_ENDPOINT=https://ACCOUNT_ID.r2.cloudflarestorage.com`, `OBJECT_STORAGE_REGION=auto`, `OBJECT_STORAGE_BUCKET`, scoped `OBJECT_STORAGE_ACCESS_KEY_ID`, `OBJECT_STORAGE_SECRET_ACCESS_KEY`, `OBJECT_STORAGE_FORCE_PATH_STYLE=true`. Omit `OBJECT_STORAGE_PUBLIC_ENDPOINT`. Allow only the exact web origin for signed PUT, GET and HEAD with the required content and signed headers. Verify a denied unsigned request and a successful signed download. |
| Resend SMTP | Verify a sender on a dedicated mail subdomain. Use `SMTP_HOST=smtp.resend.com`, `SMTP_PORT=2465`, `SMTP_SECURE=true`, `SMTP_USER=resend`, the API key as `SMTP_PASSWORD` and a verified `EMAIL_FROM`. Test verification, reset and invite delivery. Render blocks common SMTP ports. Confirm [Resend's alternate TLS port](https://resend.com/changelog/smtp-service) works from the selected service before launch. |
| FastAPI | Set `AI_WORKER_ENV=production` and `SERVICE_AUTH_PUBLIC_KEYS` as a JSON map from `api-v1` to the mounted public PEM path. Express and signing jobs need `AI_WORKER_INTERNAL_URL`, `SERVICE_AUTH_KEY_ID=api-v1` and `SERVICE_AUTH_PRIVATE_KEY_FILE` pointing to a protected PKCS8 Ed25519 key. Only the public SPKI key goes to Python. Use a fresh deployment pair. Probe `/health`. |
| Optional processing | Enable `KNOWLEDGE_PROCESSING_ENABLED=true` only with a reachable private ClamAV host and port. Set `ASSISTANT_API_URL` and `TRANSCRIPTION_API_URL` to the API origin, `ASSISTANT_LIVEKIT_URL` and `TRANSCRIPTION_LIVEKIT_URL` to the media origin. Share `TRANSCRIPT_PRODUCER_KEY` with the worker. Keep a distinct `TRANSCRIPT_GRANT_SECRET` on Express. See [AI configuration](AI.md) for provider keys, OAuth callbacks and limits. |

### Build and run

Run from the repository root. The API and collaboration service can use separate native Render web services with the following build and start pairs. Supply the pinned Bun binary in each build environment.

```sh
bun install --frozen-lockfile && bun run --cwd apps/api build
node apps/api/dist/server.js

bun install --frozen-lockfile && bun run --cwd services/collaboration build
node services/collaboration/dist/server.js
```

For Python, choose the repository root as Docker context and `infra/docker/ai-worker.Dockerfile` as the Dockerfile. Its production target binds port 8000. These commands also build the optional single-host images for [production Compose](../infra/compose.production.yaml). That alternative expects private files under `/etc/vaartiva`, a TLS proxy and separately managed data services. Verify file ownership for the non-root container users.

```sh
docker build -f infra/docker/node.Dockerfile --target api -t vaartiva-api:release .
docker build -f infra/docker/node.Dockerfile --target collaboration -t vaartiva-collaboration:release .
docker build -f infra/docker/ai-worker.Dockerfile --target production -t vaartiva-worker:release .
docker build -f infra/docker/node.Dockerfile --target web --build-arg API_INTERNAL_URL --build-arg NEXT_PUBLIC_COLLABORATION_URL -t vaartiva-web:release .
docker compose -f infra/compose.production.yaml config --quiet
docker compose -f infra/compose.production.yaml up -d
```

Jobs are separate processes. Supply only the necessary restricted login, storage, signing and provider settings to each. Run `bun run --cwd apps/api agents:process --batch=10 --watch` during private demos. Run `knowledge:process`, `actions:process` and `activity:process` with `--batch=10` for ingestion and cleanup, approved work and notifications. Run `meetings:cleanup 25` with the media cleanup identity. Review the privacy export, deletion, file cleanup and retention scripts in [the API manifest](../apps/api/package.json) before scheduling. Missed worker windows can leave jobs queued or expired. Stopping a worker mid-write can require provider reconciliation. No always-on background service is provisioned.

## Free-tier planning

Reviewed against the linked published terms. Dashboard limits, eligibility, regions, overage settings and prices must be checked again before activating an account.

| Service | Practical limit and consequence |
|---|---|
| [Vercel Hobby](https://vercel.com/legal/terms) | Personal or non-commercial use. Check eligibility before a startup launch. Keep uploads direct to private storage and test proxy limits, including [function payload limits](https://vercel.com/docs/functions/limitations). Media and shared-edit sockets connect to their own services. |
| [Render Free](https://render.com/docs/free) | 750 shared instance-hours per workspace per month. Idle web services sleep after 15 minutes. Three continuously active services over 30 days would need 2,160 hours. Cold starts can exceed job deadlines. Long-running audio, collaborative sockets, scanning and continuous queues have no guaranteed free uptime. No artificial keep-alives. |
| [LiveKit Build](https://docs.livekit.io/deploy/admin/quotas-and-limits/) | 5,000 participant-minutes and 50 GB downstream. Count bots and extra capture connections. A 30-minute call with seven connections consumes 210 participant-minutes before any additional connections. Video can exhaust transfer first. |
| [Neon Free](https://neon.com/docs/introduction/plans) | 100 CU-hours, 1 GB Postgres storage and 5 GB transfer per project. Vectors, indexes and transcripts compete for storage. Avoid idle polling and expect database wake-up delay. |
| [R2 Standard](https://developers.cloudflare.com/r2/pricing/) | 10 GB-month, one million Class A and ten million Class B operations in the free allowance. Enforce upload and workspace limits. Check account billing requirements. |
| [Resend Free](https://resend.com/docs/knowledge-base/account-quotas-and-limits) | 100 messages per day and 3,000 per month. Invitations, retries and resets share that allowance. |
| [Upstash Redis](https://upstash.com/pricing/redis) | 500,000 monthly commands on the listed free plan. One command every five seconds is already 518,400 per 30 days. This project uses PostgreSQL job rows. |

A sensible no-subscription demo uses short test windows, small fictional files and local processing where cloud memory is insufficient. The free providers cannot guarantee a continuous full stack. Keep uploads disabled on a host without a private scanner. Keep the local demo ready if a service sleeps. Never buy a plan or run paid AI checks as a side effect of boot.

## DNS and launch checks

After express approval, add **only** `vaartiva.garvitsingh171.com` to the intended Vercel project. In the authoritative DNS zone for `garvitsingh171.com`, use the exact CNAME target Vercel displays for host `vaartiva`. If verification requires a TXT record, inspect the requested name before adding it. Do not replace nameservers, wildcard, apex, mail or `pravaah` records. Do not move the existing Pravaah project. Verify TLS, same-origin cookies, OAuth callbacks, WSS, signed upload CORS and two real user sessions on the final hostname. Only then publish the demo link.

Before making GitHub public, review local and remote history, old screenshots, fixtures, provider output and author metadata. A local pattern scan is incomplete assurance. Rotate any exposed credential before publication and obtain approval for any history rewrite. Never publish backups or secret files.
