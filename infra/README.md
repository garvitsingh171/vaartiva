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

### Local Deepgram transcription test

For a workspace that needs ordinary meetings and registered admissions, use the
[managed Deepgram runbook](../docs/architecture/managed-transcription.md). The
pilot below applies to one reviewed local meeting.

Provider availability, deployment approval, workspace activation, host intent
and participant consent are separate. Keep capture off until the project owner
confirms Deepgram project access, Nova-3 multilingual processing on the India
endpoint, improvement opt-out, retention and cancellation terms, and the synthetic
test budget. Record a real approval reference covering one local workspace, one
nonrecurring test meeting and two verified registered test users.

Use the existing web meeting controls to create the meeting and put both synthetic
users on its roster, including its host. The operator supplies the internal UUIDs,
not the meeting's public join code. Apply the reviewed forward migration through
the normal local [migration workflow](#daily-commands-migrations-and-health) before
running the new CLI. The host tool reads `MIGRATION_DATABASE_URL` from `infra/.env`
and requires the canonical loopback Compose database `vaartiva` on port 5433, the
`vaartiva_local` migration owner and explicit `NODE_ENV=development`. Do not put
that operator connection into the ordinary API or worker environment.

From the repository root, preview the exact reviewed approval:

```bash
NODE_ENV=development bun run --cwd apps/api ai:deepgram-local approve \
  --workspace '<workspace-uuid>' --meeting '<synthetic-meeting-uuid>' \
  --approval-reference '<recorded-approval-reference>' --retention-seconds 900 \
  --notice 'Two registered test users only. Synthetic microphone audio is sent to Deepgram Nova-3 multilingual in India with improvement opt-out. Authorized meeting participants may view the transcript. Capture retention is at most 900 seconds. You may decline or withdraw at any time.'
```

Replace the placeholders and use the actual approved notice. Approval references
are 3–120 characters using letters, digits and `._:/-`. Notices are 40–4000
characters. Retention is a positive integer up to 900 seconds, default 900.
Add `--apply` to the same command after review. Preview is read-only. Apply
stores the approved scope and version, records an audit request ID and leaves
effective capture off. An identical command makes no change, including after
the owner enables capture. A new approval after closeout needs a new review
reference. An audit fingerprint prevents replay of previously used references.
Different or broader existing capture approvals are rejected.
`ai:authorize-local` is the separate mock assistant command.

In the dedicated development worker's `services/ai-worker/.env` use:

```dotenv
AI_WORKER_ENV=development
TRANSCRIPTION_ENABLED=true
TRANSCRIPTION_MAX_MEETINGS=1
TRANSCRIPTION_MAX_STREAMS=2
TRANSCRIPTION_RETRY_ATTEMPTS=1
```

Keep the existing `TRANSCRIPTION_DEEPGRAM_API_KEY` and
`TRANSCRIPTION_DEEPGRAM_ENDPOINT=wss://api.in.deepgram.com/v1/listen`. The adapter
enforces Nova-3 multilingual and improvement opt-out. Keep the existing service
signing key, worker public-key trust, shared `TRANSCRIPT_PRODUCER_KEY`, API-only
`TRANSCRIPT_GRANT_SECRET` and LiveKit credentials. Compose supplies
`TRANSCRIPTION_API_URL=http://api:5000` and
`TRANSCRIPTION_LIVEKIT_URL=ws://livekit:7880`; host-run workers use matching host
origins. Leave recording, indexing, transcript context and spoken AI off for this
test. Recreate only the dedicated worker to load edited Compose environment values:

```bash
docker compose up -d --no-deps --force-recreate ai-worker
bun run infra:smoke
docker compose exec -T api node --import tsx scripts/smoke-ai-worker.ts
```

The workspace owner opens **Workspace settings → AI & Intelligence**, checks
**Deepgram transcription** and the reviewed notice, enables **Live captions and
transcription**, and selects **Review and save → Confirm and save**. The save
generates the current policy version. In **Meeting privacy → Transcription** the
host selects **Request transcription**. Each test participant independently
chooses **I agree to transcription → Confirm consent**. With only one grant,
there must be no eligible audio. Use the roster exactly as approved. **Show
captions** controls display. It does not change consent.

Read the worker's cumulative counters without reaching Deepgram:

```bash
docker compose exec -T api node --import tsx --input-type=module <<'JS'
import { signWorkerToken, workerConfig } from './src/integrations/ai-worker/client.ts';
const worker = workerConfig();
const token = await signWorkerToken(worker, undefined, 'transcription:manage');
const response = await fetch(worker.url + '/internal/transcription/capabilities', {
  headers: { authorization: 'Bearer ' + token },
  redirect: 'error',
  signal: AbortSignal.timeout(2000),
});
if (!response.ok) throw new Error('Local capability check failed: HTTP ' + response.status);
console.log(await response.json());
JS
```

Start from zero active streams and record `submittedAudioMs`. Keep both mics
muted until the test starts. Arm the backstop in a terminal immediately before the
host request:

```bash
sleep 90 && docker compose stop --timeout 5 ai-worker
```

Use only a dedicated test worker for this stop. Read invented English, Hindi and
Hinglish lines for up to 60 seconds and check interim text, final replacement,
speaker attribution and the saved transcript. By second 75, revoke one
participant's consent, confirm that capture stops, and use **Stop transcription
request**. Both users mute. Verify zero active streams and a stable
`submittedAudioMs` before cancelling the backstop. End early if the counter
delta reaches 200,000 ms or the operator loses visibility. Count attempted PCM
sends across both tracks, including silence. The 300-second aggregate limit is
an operator-supervised budget; the code does not enforce a provider billing cap.
With two streams the 90-second window budgets about 180 audio seconds before
shutdown margin. Preserve the same worker instance for before/after counters.
Treat a reset or unknown total as a failed run and do not retry in the same budget.

For closeout, preview then repeat with `--apply`:

```bash
NODE_ENV=development bun run --cwd apps/api ai:deepgram-local revoke \
  --workspace '<workspace-uuid>' --approval-reference '<recorded-approval-reference>'
```

Closeout removes effective capture and its approval ceiling and clears host
capture requests. Repeating closeout with the same reference leaves the audit and
policy unchanged. Turn `TRANSCRIPTION_ENABLED=false` and restore prior worker limits
before recreating the worker for everyday use. Retained transcript events follow
their approved deadline and hold rules. If separately authorized, the host can
request deletion through `DELETE /api/business/meetings/:meetingId/transcription/events`
using the authenticated session and `{"sessionId":"<test-media-session-id>"}`.
Run the existing restricted retention batch on the intended local target to
process expiry and pending deletion:

```bash
docker compose exec -T api bun run knowledge:process --batch=10
```

This maintenance command also processes other authorized Knowledge jobs. Check the
target first and leave external processing disabled for cleanup. For
`OPERATOR_APPROVAL_REQUIRED`, verify the local database and applied approval. For
`RUNTIME_DISABLED`, check the worker's effective settings and recreate if its
environment is stale. For a saved request with no eligible tracks, check the
reviewed meeting and two-person roster, current policy version, both grants,
mic state and LiveKit connectivity. Provider availability at the worker's local
capability endpoint indicates configuration readiness. Account access and real
audio quality require the separately approved live acceptance test.

## Local Knowledge ingestion

The optional `knowledge-ingestion` service uses the existing API image and the
restricted maintenance identity. Start it after migrations, client generation,
object storage bootstrap and a healthy ClamAV and AI worker. Preserve every
Compose override used to start the stack, particularly managed transcription.
From the repository root, with `MANAGED_OVERRIDE` pointing to the existing file.

```bash
docker compose --project-directory infra -f infra/compose.yaml -f "$MANAGED_OVERRIDE" \
  --profile knowledge up -d --no-deps knowledge-ingestion
docker compose --project-directory infra -f infra/compose.yaml -f "$MANAGED_OVERRIDE" \
  --profile knowledge logs --tail 10 knowledge-ingestion
```

For a single bounded pass on an already running development API:

```bash
docker compose --project-directory infra -f infra/compose.yaml -f "$MANAGED_OVERRIDE" \
  exec -T -e EMBEDDING_ENABLED=false api bun run knowledge:process --batch=10 --ingestion-only
```

Both modes process eligible queued uploads across the local database. The
development watcher uses signed requests to the internal AI worker, requires
embeddings disabled and backs off to 15 seconds when idle. It runs until stopped.
The batch limit applies to the one-shot form. Neither form performs unrelated
publication, retention, staged-object cleanup, embedding or deletion work.
Schedule the restricted maintenance workflow separately when authorized.

Before taking an upload the job checks the signed worker readiness route and scanner protocol.
If uploads remain quarantined, inspect the last `knowledge.ingestion.readiness` or
`knowledge.ingestion.paused` event. `NOT_CONFIGURED` indicates missing storage or service
settings. For `SERVICE_AUTH_FAILED` check the key ID and verification key. For
`WORKER_UNAVAILABLE` check signing-key readability and worker connectivity.
`PROCESSING_DISABLED`, `SCANNER_UNAVAILABLE` and `SIZE_LIMIT_MISMATCH` identify the
other preflight failures. Fix the named dependency before retrying. `READY` describes
the dispatcher. Each file still needs its own successful scan and publication.

For an unmanaged stack omit the second `-f` argument. Never copy a machine's
private override or credentials into the repository.
