# Local development

This is the authoritative local setup guide. `infra/compose.yaml` owns the single
Compose project **`vaartiva`**. Run commands below from the repository root. Root
`.env` selects that file and `infra/.env`; there is no second Compose configuration.
For every setting, complete templates, required/optional status and provider setup,
see [the environment reference](ENVIRONMENT.md). See [the consolidation report](CONSOLIDATION_REPORT.md)
for the previous environment, cleanup, inspected sources and actual verification.

## Prerequisites and initial setup

Use local Docker Desktop with Compose v2.30+, Bun 1.3.14 and Node >=22.13.0. Docker
builds install isolated locked dependencies; host development also needs
`bun install --frozen-lockfile`. Host Python development requires Python 3.12 and uv.
The worker container uses Python 3.12 and uv 0.9.30, matching the prior local image;
the CI-specified uv 0.13.10 combined Bookworm image tag was unavailable.
The [official uv Docker guide](https://docs.astral.sh/uv/guides/integration/docker/)
describes its derived images and version pinning. No application dependency was upgraded.

```bash
docker context show
docker context inspect desktop-linux --format '{{.Endpoints.docker.Host}}'
# Confirm a local unix Docker Desktop socket, not a remote engine.
bun run infra:setup
bun run infra:check-ports
# Optional Redis requires checking its port as well:
# bun run infra:check-ports -- --redis
docker compose config --quiet
docker compose up -d --build
docker compose ps -a
bun run infra:smoke
```

Setup generates independent cryptographic local secrets, preserves existing API auth
and collaboration secrets and external credentials, synchronizes local routing,
and backs up changed environment files privately under ignored `infra/backups/`.
It never changes a database. Do not copy examples over existing secret files.
Do not run `docker compose config` without `--quiet` in shared logs: resolved
configuration includes credentials. Review optional flags in existing files before
starting; setup preserves them. New files leave external processing disabled.

The normal daily start command is `docker compose up -d --build`. Named volumes
persist; repeated startup applies only pending committed migrations. API startup
checks restricted role memberships and the protected RLS catalog before listening.
`db-init` runs Prisma Migrate as an explicit Compose one-shot dependency, never a
reset or an in-process API migration. `storage-init` idempotently creates the private
Moto bucket, public-access blocks and exact-origin browser CORS policy.

Do not also run `npm run dev` or `bun run dev`: root `dev` starts host API/web
processes, not Docker. An already running Docker web owns port 3000; a duplicate
host Next.js process can fall back to 3001, which is not the supported auth origin.
Use the host workflow below only after stopping the corresponding containers.

## Services and networking

All published ports bind to `127.0.0.1`. The default Compose network is
`vaartiva_default`; service DNS is internal. Use `localhost` in the browser and
`127.0.0.1` in host database tools. System PostgreSQL on port 5432 is untouched.

| Service                               | Image/runtime                                | Host → container                | Required startup dependencies                            |
| ------------------------------------- | -------------------------------------------- | ------------------------------- | -------------------------------------------------------- |
| web                                   | Node 22.13.1, Bun 1.3.14, locked Next.js     | 3000 → 3000                     | healthy api, collaboration                               |
| api                                   | Node 22.13.1, Bun 1.3.14, tsx watch          | 5000 → 5000                     | successful db-init/storage-init, healthy mailpit/livekit |
| ai-worker                             | Python 3.12, uv 0.9.30, Uvicorn reload       | 8000 → 8000                     | no provider needed while disabled                        |
| collaboration                         | Node 22.13.1, Hocuspocus, Node watch         | 1234 → 1234                     | healthy api; API-issued scoped grants                    |
| postgres                              | pgvector/pgvector:0.8.7-pg17                 | 5433 → 5432                     | fresh-volume role initialization                         |
| object-storage                        | motoserver/moto:5.2.6                        | 9000 → 5000                     | alias `moto` retained                                    |
| mailpit                               | axllent/mailpit:v1.27.11                     | 1025 → 1025; 8025 → 8025        | none                                                     |
| livekit                               | livekit/livekit-server:v1.13.10 (same as CI) | 7880 → 7880; 7881/TCP; 7882/UDP | random local server credentials                          |
| db-init                               | same Node development image                  | none                            | healthy postgres                                         |
| storage-init                          | same Node development image                  | none                            | healthy object-storage                                   |
| redis (optional `redis` profile)      | existing Redis 7.4 Alpine pinned by digest   | 6379 → 6379                     | no current application consumes it                       |
| clamav (optional `knowledge` profile) | clamav/clamav:1.5.5-debian13-slim            | 55436 → 3310                    | full real signature initialization; ~4 GiB               |

Redis/BullMQ is a planned architecture element, not an implementation dependency.
Current queues, recovery, connector synchronization and maintenance leases are API-owned
PostgreSQL implementations. No speculative `REDIS_URL` is introduced. If wanted:

```bash
docker compose --profile redis up -d redis
docker compose exec redis redis-cli ping
```

Next.js proxies same-origin auth and business routes to `http://api:5000`; public
auth URLs remain `http://localhost:3000`. Collaboration calls `http://api:5000`,
API control calls `http://collaboration:1234`, and browsers use
`ws://localhost:1234`. Collaboration has no database credential.

Storage data operations use `http://moto:5000`; presigning uses
`OBJECT_STORAGE_PUBLIC_ENDPOINT=http://localhost:9000`. The backend signs this
origin directly; it never rewrites an already signed URL. Public endpoint override
is restricted to local Moto loopback; R2 must keep its original S3 API origin.
Only `http://localhost:3000` is allowed by the local bucket CORS rule. Moto is a
protocol simulator, does not validate every AWS signature property, and keeps data
in memory. It is **not durable file storage**: an object-storage restart loses
objects. Rebootstrap after a restart with `docker compose run --rm storage-init`.
PostgreSQL file metadata persists; re-upload synthetic fixtures if the emulator was
restarted. Do not store valuable documents in this emulator.

LiveKit returns `ws://localhost:7880` to browsers, while internal control and worker
traffic uses `ws://livekit:7880`. The SFU advertises `127.0.0.1`, so this configuration
supports browsers on this machine. Device/LAN access needs a reviewed address and
firewall configuration. Meeting policies and scoped token issuance are unchanged.
No transcription, paid AI, Google processing or external connector actions are enabled
by Compose. Optional providers need their separate existing approval/consent gates.

## Host-run applications using the same infrastructure

```bash
docker compose stop web api collaboration ai-worker
docker compose up -d postgres db-init object-storage storage-init mailpit livekit
bun install --frozen-lockfile
bun run dev
# In another terminal:
bun run dev:collaboration
# In another terminal, when needed:
cd services/ai-worker
UV_CACHE_DIR=/tmp/vaartiva-uv-cache uv run --locked uvicorn app.main:create_app --factory --reload --host 127.0.0.1 --port 8000
```

Setup writes the host API `.env`, web `.env.local` and collaboration `.env` with
host endpoints. Docker overrides only routing and local credentials. Do not run host
and container application processes on the same ports. Return to Docker with
`docker compose up -d --build` after stopping host processes.

## Daily commands, migrations and health

The API and web development containers mount the contracts source and its export
manifest together. After adding a contract export, restart these services if they
still report a stale package resolution. Rebuild the shared Node image when
dependency versions or the lockfile change.

```bash
docker compose logs --tail=100 -f api web
docker compose restart api
# Rebuild for dependency changes, lockfiles or image configuration:
docker compose up -d --build api web collaboration ai-worker
# Apply newly reviewed migrations while serving no application traffic.
# Inspect history/checksums and take the protected backup below first.
docker compose stop web collaboration api ai-worker
# db-init has no source bind: rebuild before checking newly pulled migrations.
docker compose build db-init
docker compose run --rm db-init bun run migrate:status
docker compose run --rm db-init
# Refresh the mounted generated-client volume before restarting the API:
docker compose run --rm --no-deps api bun run generate
docker compose up -d --build
# Migration status and schema/client validation:
docker compose run --rm db-init bun run migrate:status
bun run db:validate
bun run db:generate
# Host CLI reads infra/.env and port 5433:
bun run db:migrate:status
# Existing database tests need the isolated scanner/browser workflow below.
# Storage integration checks use apps/api/.env and the host endpoint:
bun run storage:bootstrap
bun run storage:test
bun run infra:smoke
docker compose ps -a
docker compose exec postgres pg_isready -U vaartiva_local -d vaartiva
# Database console (local owner; normal API never uses it):
docker compose exec postgres psql -U vaartiva_local -d vaartiva
# Non-destructive stop and resume:
docker compose stop
docker compose up -d
# Remove containers/network while retaining all named volumes:
docker compose down
```

Mailpit dashboard: <http://localhost:8025>. Verify registration and reset emails
there; SMTP is `127.0.0.1:1025` from host, `mailpit:1025` in Docker. Google sign-in is
optional and uses the existing API credentials; no Google call occurs on startup.
LiveKit HTTP readiness is <http://localhost:7880>; websocket origin is
`ws://localhost:7880`. Raw WebSocket reachability does not demonstrate authorization
or a real camera/microphone connection. The smoke command states its limited checks.

The db-init service owns the single shared Node development-image build; other Node
services reuse it. Source binds cover each runtime's code and shared contracts/tokens, and Python `.venv`/Node dependencies stay
inside images. API generated Prisma code and Next caches have separate named volumes.
Editing source should trigger the existing watcher; manifests, lockfiles and unmounted
configuration require rebuild. Container-only development does not modify host
`next-env.d.ts`. Use native filesystem events first; inspect Docker Desktop file
sharing if changes do not propagate. No constant-polling watcher is enabled by default.

Health checks gate essential dependencies, have finite retries and reuse existing
HTTP health paths, TCP collaboration connectivity, PostgreSQL/Redis probes and SFU
HTTP readiness. Infrastructure uses `unless-stopped`; applications and one-shot jobs
use no restart loop so startup errors remain visible. Health endpoints establish
process availability, not external-provider approval or full feature correctness.

## Database and browser integration tests

The existing database suite creates/drops random local test databases. Its RLS
browser fixture starts a host Next.js process on **3000**, so stop only the Docker
web process during the test. Finalized-transcript tests also require the existing
CI ClamAV fixture on **55446**. This temporary one-off container stays in the same
Compose project and must never scan real files: it contains only the safe EICAR
test signature, not the real signature database. The normal `knowledge` profile
continues to use full real signatures.

```bash
docker compose stop web
docker compose run -d --rm --no-deps --name vaartiva-test-scanner \
  -p 127.0.0.1:55446:3310 \
  -v ./services/ai-worker/tests/fixtures/clamav:/test:ro \
  --entrypoint clamd clamav --config-file=/test/clamd.conf
UV_CACHE_DIR=/tmp/vaartiva-uv-cache uv run --directory services/ai-worker --locked python tests/wait_for_test_scanner.py
bun run --cwd apps/api build
node --env-file=infra/.env apps/api/scripts/provision-test-roles.mjs
# Same test files/workflow as db:test, with laptop-friendly concurrency:
(cd apps/api && UV_CACHE_DIR=/tmp/vaartiva-uv-cache KNOWLEDGE_TEST_SCANNER_PORT=55446 node --env-file=../../infra/.env --test --test-concurrency=2 tests/database/*.test.mjs)
# Run cleanup even if a test fails; --rm removes only this temporary test container.
docker stop vaartiva-test-scanner
docker compose up -d web
```

`infra/.env` includes complete local storage/LiveKit/auth setting groups because
these host tests load that file directly. CI retains its own isolated endpoint
values; the two storage fixtures honor `OBJECT_STORAGE_ENDPOINT`. Do not point the
tests at the main business database or an external provider. The root `bun run check`
does not include Python or PostgreSQL integration checks. The consolidation report
records known existing fixture failures separately from infrastructure health.

## Port conflicts and troubleshooting

```bash
ss -ltnup
# On systems without ss, inspect `lsof -nP -iTCP -sTCP:LISTEN`.
docker ps -a --format 'table {{.Names}}\t{{.Ports}}'
docker compose logs --tail=100 postgres db-init api storage-init
```

Identify the exact process/container before stopping it. Never silently change ports,
remove the host PostgreSQL service, or attach an old PG16 data volume to PG17.
If role initialization fails, inspect logs and configured passwords; environment
password changes do not update an already initialized PostgreSQL volume. Stop and
repair credentials deliberately rather than resetting data. If a migration fails,
inspect its error/history and use a reviewed forward fix or documented recovery;
never rewrite migration SQL or mark a failed migration applied without evidence.

If API startup reports missing `public.ai_deployment_authorizations`, compare
`docker compose logs db-init` with the committed migration directory. Old migration
images may report “no pending migrations” because they contain only the old files,
while the API source bind already requires the newer schema. Follow the rebuild,
status, backup, migration and client generation sequence above. Keep startup's
restricted-role checks enabled. A stale generated-client named volume also survives
an image rebuild, so generation must run against that mounted volume.

The [December 28 startup recovery report](STARTUP_RECOVERY_REPORT.md) records the
verified stale-image/duplicate-host-process incident, protected backup, data
preservation, migration results and browser verification limits.

## Backups and intentional reset

Volumes: `vaartiva_postgres_dev_v1` (business/auth/test DB),
`vaartiva_mailpit_dev_v1` (captured email), `vaartiva_api_generated_v1` (rebuildable
Prisma output), `vaartiva_web_next_v1` (rebuildable cache), optional
`vaartiva_redis_dev_v1` (AOF), `vaartiva_clamav_dev_v1` (signatures).
Historical volumes are retained and never mounted by this Compose file.

```bash
mkdir -p infra/backups
chmod 700 infra/backups
# Bash: protect all backup files created in this terminal.
umask 077
docker compose exec -T postgres pg_dumpall -U vaartiva_local > infra/backups/cluster.sql
# Restore only into a deliberately selected compatible PostgreSQL instance;
# inspect the dump first. A dump includes role credentials and private data.
```

Copy backup archives to a protected durable location; ignored local files are not
an off-machine backup. The pre-consolidation data and secret-bearing recreation
configuration are under `infra/backups/pre-consolidation-20261226/`; keep private.
Historical Vaartiva PG17 volumes contain unknown previous dev schemas/accounts;
`vaartiva-local_postgres_data` is PG16 and requires a matching server to dump. None
has been deleted. Permanent deletion needs a separate reviewed inventory and approval.

For an **intentional destructive reset of only the new local development database**,
first inspect `docker context show`, take the backup above, stop the stack, and run
these commands only after accepting loss of its current local accounts/content:

```bash
docker compose down
# Inspect this exact new volume and its Compose labels before deleting it:
docker volume inspect vaartiva_postgres_dev_v1
# DESTRUCTIVE: only this named development database volume.
docker volume rm vaartiva_postgres_dev_v1
docker compose up -d --build
```

Never use `down -v`, global volume pruning or `docker system prune --volumes` as a
normal workflow. Fresh data invalidates prior local sessions even if the auth secret
is preserved. This task does not approve future resets of existing data.

## Workspace AI settings

Use [AI & Intelligence setup](../docs/architecture/workspace-ai-governance.md#safe-local-setup)
for explicitly authorized local synthetic testing. The canonical db-init now runs
`migrate:deploy`: forward schema migrations only. Routine startup never provisions
or revokes deployment eligibility. When separately authorized, use the existing
`bun run --cwd apps/api ai:authorize-local` operator command after reviewing the
local target and configuration. It can restrict existing synthetic policies when
lowering the retention ceiling or revoking eligibility. API/worker flags, service
authentication and owner confirmation remain independent requirements. Preserve
existing environment files and secrets. Real-provider activation still requires
its separate review.
