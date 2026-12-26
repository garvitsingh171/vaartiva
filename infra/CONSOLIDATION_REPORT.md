# Local Docker consolidation report — 2026-12-26

## A. Previous environment and repository audit

The original working tree had only the user’s `apps/web/next-env.d.ts` modification.
It is preserved. Ownership remains apps/web (Next.js), apps/api (Express, Better Auth,
Prisma and all business persistence), services/collaboration (Hocuspocus/Yjs), and
services/ai-worker (Python FastAPI/uv). Shared packages remain contracts, tokens and
TypeScript presets. No new business service, queue platform or provider was added.

Inspected root and web AGENTS, root/runtime READMEs and manifests, Bun lock/workspaces,
Turbo configs, .gitignore/.dockerignore, all tracked Compose/Docker files, every runtime
.env.example, API env/auth/storage validation, worker Settings, collaboration config,
API server/health/client/restricted-role checks, Next.js rewrites and installed CLI/env
guidance, API Prisma schema/config/all migration filenames and extension/role SQL,
PostgreSQL initialization, storage client/presigning/bootstrap/smoke, SMTP/Better Auth,
LiveKit media control and token issuance, worker/connector flags and PostgreSQL queues,
development/maintenance scripts and CI. Product/architecture inspection included PRD,
MVP scope, architecture index/system/trust/dependency/database documents, accepted
ADRs 0001–0004/0006–0008 and proposed 0005/0009, authorization/RLS, object storage,
authentication/account, service authentication, meeting management, recovery/decisions,
knowledge, transcription, productivity/connectors and external-meeting contracts,
and web-first development/recovery references. ADR-0003 supersedes only package location;
Prisma remains sole migration authority, mobile remains opt-in/deferred, activation gates remain.

Docker context was desktop-linux at the local Unix Desktop socket. All 26 old
containers were stopped. Vaartiva Compose project names were `vaartiva-dev-fresh`,
`vaartiva-validation`, `vaartiva-local`, and `infra`; several declared the same
55432/55433/55434 ports. The validation PostgreSQL container recorded an explicit
55432 port-allocation failure. The oldest Vaartiva database used PG16, while canonical
Compose and CI require PG17/pgvector 0.8.7. Old infra PostgreSQL logs also recorded a
FATAL missing-object condition; its exact database history was not reconstructed.
Do not attribute every old exit to a configuration error: many had exit 255 following
Desktop shutdown. Existing host listeners included PostgreSQL on 5432, MongoDB on
27017 and MySQL on 3306; none was changed. Requested new stack ports were free.

Root causes demonstrated by code/builds: no fixed Compose project identity; stale
host port guidance; no complete application Compose workflow; missing mobile workspace
manifest in Dockerfile broke frozen Bun install; absent OpenSSL in Node slim images;
unpinned worker image; single endpoint assumptions for browser versus internal
storage/media; and duplicate projects attempting identical ports. The CI uv version’s
combined Python/Bookworm image tag did not resolve, so the existing worker image’s
uv 0.9.30 was pinned without changing uv.lock or application dependencies.

### Inventoried containers and persistent associations

All rows below were removed after inventory presentation and backup verification.
The full secret-free original inventory is retained privately with the backups.

| Container                       | Original project    | Image                              | Persistent mount associations                                                                                                      |
| ------------------------------- | ------------------- | ---------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| rbac-review-126-redis           | standalone          | redis:7-alpine                     | `c2e72131310ffc8447fd82391c29d343c7234c3f49f84b65ad65bb040d5bb6b7` → `/data`                                                       |
| vaartiva-dev-fresh-postgres-1   | vaartiva-dev-fresh  | pgvector/pgvector:0.8.7-pg17       | `repository infra/postgres/init` → `/docker-entrypoint-initdb.d`; `vaartiva-dev-fresh_postgres_data` → `/var/lib/postgresql/data`  |
| vaartiva-dev-fresh-moto-1       | vaartiva-dev-fresh  | motoserver/moto:5.2.6              | No persistent mounts                                                                                                               |
| vaartiva-dev-fresh-mailpit-1    | vaartiva-dev-fresh  | axllent/mailpit:v1.27.11           | No persistent mounts                                                                                                               |
| infra-postgres-1                | infra               | pgvector/pgvector:0.8.7-pg17       | `repository infra/postgres/init` → `/docker-entrypoint-initdb.d`; `infra_postgres_data` → `/var/lib/postgresql/data`               |
| vaartiva-validation-postgres-1  | vaartiva-validation | pgvector/pgvector:0.8.7-pg17       | `vaartiva-validation_postgres_data` → `/var/lib/postgresql/data`; `repository infra/postgres/init` → `/docker-entrypoint-initdb.d` |
| infra-moto-1                    | infra               | motoserver/moto:5.2.6              | No persistent mounts                                                                                                               |
| infra-mailpit-1                 | infra               | axllent/mailpit:v1.27.11           | No persistent mounts                                                                                                               |
| vaartiva-local-redis-1          | vaartiva-local      | redis:7.4-alpine                   | `vaartiva-local_redis_data` → `/data`                                                                                              |
| vaartiva-local-api-1            | vaartiva-local      | vaartiva-local-api                 | No persistent mounts                                                                                                               |
| vaartiva-local-postgres-1       | vaartiva-local      | pgvector/pgvector:pg16             | `repository infra/postgres/init` → `/docker-entrypoint-initdb.d`; `vaartiva-local_postgres_data` → `/var/lib/postgresql/data`      |
| vaartiva-local-collaboration-1  | vaartiva-local      | vaartiva-local-collaboration       | No persistent mounts                                                                                                               |
| vaartiva-local-ai-worker-1      | vaartiva-local      | vaartiva-local-ai-worker           | No persistent mounts                                                                                                               |
| vaartiva-local-object-storage-1 | vaartiva-local      | motoserver/moto:5.1.17             | No persistent mounts                                                                                                               |
| vl-migration-audit-20261027-a   | standalone          | pgvector/pgvector:pg16             | No persistent mounts                                                                                                               |
| redis-practice                  | redis               | redis:7-alpine                     | `redis_redis_data` → `/data`                                                                                                       |
| mongo-redis-practice            | redis               | mongo:7                            | `4613bc346e579e7efb2b4661e817a835cd6b783abed5778b2f774844d1be2af5` → `/data/configdb`; `redis_mongo_data` → `/data/db`             |
| venture-launcher-postgres       | standalone          | pgvector/pgvector:pg16             | `venture-launcher-postgres-data` → `/var/lib/postgresql/data`                                                                      |
| venture-launcher-redis          | standalone          | redis:7-alpine                     | `34ab47bb7930a08959537f4dfc1ff9bbded9f9563cfa809de2a26ac112e4e155` → `/data`                                                       |
| uptime_database_mongo           | standalone          | mongo:8.0                          | `7dc0d43c982d1462bdee660e976210a4175caa538eeeef4702a3fea271a7a43c` → `/data/configdb`; `uptime_mongo_data` → `/data/db`            |
| rag-vector-db-1                 | rag                 | qdrant/qdrant                      | No persistent mounts                                                                                                               |
| rag-qdrant                      | rag-queue           | qdrant/qdrant                      | No persistent mounts                                                                                                               |
| rag-valkey                      | rag-queue           | valkey/valkey:8-alpine             | No persistent mounts                                                                                                               |
| open-webui                      | standalone          | ghcr.io/open-webui/open-webui:main | `open-webui` → `/app/backend/data`                                                                                                 |
| ollama                          | standalone          | ollama/ollama                      | `ollama` → `/root/.ollama`                                                                                                         |
| gallant_shaw                    | standalone          | ollama/ollama                      | No persistent mounts                                                                                                               |

## B. Cleanup and data safety

Removed exactly the 26 inventoried stopped containers and four obsolete Vaartiva
networks: infra_default, vaartiva-dev-fresh_default, vaartiva-local_vaartiva-network,
vaartiva-validation_default. Unrelated networks remain. No image, historical volume,
host filesystem data or host database service was deleted. There was one initial
automatic review rejection for unrelated container removal; the retry was accepted
after providing the user’s explicit authorization and additional verified backups.
No cleanup action remains blocked by that review.

Before removal, preserved mode-0600 recreation configuration (contains secrets), the
secret-free inventory, and verified tar archives under ignored mode-0700
`infra/backups/pre-consolidation-20261226/`. Archives: rag-vector-db-1.tar (108205056
bytes), rag-qdrant.tar (490157056; includes learning_rag), rag-valkey.tar (7168;
dump.rdb), gallant_shaw.tar (7680; Ollama identity/state). Both Qdrant writable
layers, Valkey state and unmounted Ollama state would otherwise have been lost.
Old Moto data and Mailpit messages were ephemeral and were not a durable storage
contract; container removal/fresh setup discards that old simulator state. Preserved
volume mounts contain the other known persistent databases/models/UI data.
All changed existing environment files were separately backed up privately by setup.
The existing API Better Auth secret was retained; a different old infra secret was
synchronized to it, invalidating sessions made with that old infra secret. The new
local database starts with no old users or sessions in any case.

### Retained historical volumes (34 total)

No volume in this inventory has been deleted or attached to the new stack. Contents
are inferred from original mounts; unidentified volumes are explicitly unknown.
Deleting any one permanently removes its only Docker-side recovery copy unless an
independent backup exists. Separate approval is required before permanent deletion.

| Volume                                                             | Expected contents / recovery implication                                                                      |
| ------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------- |
| `0a38f19531cc22aec58d305e0f9953a0b865fafe821b8a8858a9827b551a1bf9` | Unidentified historical volume; no contents assumption or deletion authorized                                 |
| `1e6edb68a28a46c271325877df978463ceb25296baabf4e2ff69ead0efb5d817` | Unidentified historical volume; no contents assumption or deletion authorized                                 |
| `3d72e80c33c43abadb9c41c3b9c7ff72fc69a19eb7140463e72686b0c0819045` | Unidentified historical volume; no contents assumption or deletion authorized                                 |
| `4ac7e144ae8243a2aa4c0439b467a31e9de1307ada8e03fa24df6cfb6d53066e` | Unidentified historical volume; no contents assumption or deletion authorized                                 |
| `6e14b37cc5fb6ee4f45f89be5264eb77d0d7b9a03a140bdf70cc917a69d7670a` | Unidentified historical volume; no contents assumption or deletion authorized                                 |
| `7dc0d43c982d1462bdee660e976210a4175caa538eeeef4702a3fea271a7a43c` | Unidentified historical volume; no contents assumption or deletion authorized                                 |
| `24fe5c1f35a3032e5da0af9aa30f629bc4b6b4f36cec38de21b8b59eeff55444` | Unidentified historical volume; no contents assumption or deletion authorized                                 |
| `34ab47bb7930a08959537f4dfc1ff9bbded9f9563cfa809de2a26ac112e4e155` | Unidentified historical volume; no contents assumption or deletion authorized                                 |
| `64f454f72e8b94a80a0632e4e6eaf40c8b8642035825d155f7d17eb40397652a` | Unidentified historical volume; no contents assumption or deletion authorized                                 |
| `67a902d818f35658e621c5731a2afbf16f4ca226df69947664e38b42ab064606` | Unidentified historical volume; no contents assumption or deletion authorized                                 |
| `71aa6d3c68c0493d47d62929993580d719e0922343bfcb98c09dc12b7850739d` | Unidentified historical volume; no contents assumption or deletion authorized                                 |
| `307c50a8e35cc8b9d0ebed2d153334305160c1077307cc37f6d467b04d876160` | Unidentified historical volume; no contents assumption or deletion authorized                                 |
| `4613bc346e579e7efb2b4661e817a835cd6b783abed5778b2f774844d1be2af5` | Unidentified historical volume; no contents assumption or deletion authorized                                 |
| `6109c1410bb8b870e3abc5b550e2d3ba694f5ca324046a845e025152d77c3d3a` | Unidentified historical volume; no contents assumption or deletion authorized                                 |
| `855683e284f18ce946999934583a164f01a0fdafdd24b84989b189858b009aba` | Unidentified historical volume; no contents assumption or deletion authorized                                 |
| `89487748bf10df6ec1d06acf3d71093633aff47c9edc686d3a935c5e31eca8c9` | Unidentified historical volume; no contents assumption or deletion authorized                                 |
| `afaa17ab918e7e380adaa88ead070aada24342c954b18f3215a1c6011b2dddeb` | Unidentified historical volume; no contents assumption or deletion authorized                                 |
| `bb706047ec1447bbfd5382e03b6cd9075d3f58937a51e2ed470031196ef3caaa` | Unidentified historical volume; no contents assumption or deletion authorized                                 |
| `c2e72131310ffc8447fd82391c29d343c7234c3f49f84b65ad65bb040d5bb6b7` | Unidentified historical volume; no contents assumption or deletion authorized                                 |
| `cff592a1b72f4f57b8394b47258176f748f9212931cc8b5f4d9a1bb89059e098` | Unidentified historical volume; no contents assumption or deletion authorized                                 |
| `d183d80bf201c8d239d7b754e2ba3b50b9620f1959321c29871909a0e8591c16` | Unidentified historical volume; no contents assumption or deletion authorized                                 |
| `e29ad732e2d377891a5f9da82c71fb61a918daabac5020a0e2072ffde700fe21` | Unidentified historical volume; no contents assumption or deletion authorized                                 |
| `f3ec8aca78dea4d37fac2cf3bb731105681e3cacba8adc36f37ce41e466bf5d2` | Unidentified historical volume; no contents assumption or deletion authorized                                 |
| `infra_postgres_data`                                              | Historical Vaartiva PostgreSQL 17 development databases; exact schema/accounts unknown; preserve for recovery |
| `ollama`                                                           | Historical Ollama model and identity state; retain                                                            |
| `open-webui`                                                       | Historical Open WebUI data; retain                                                                            |
| `redis_mongo_data`                                                 | Unrelated MongoDB data/configuration; retain                                                                  |
| `redis_redis_data`                                                 | Redis persistence from the original mount; retain                                                             |
| `uptime_mongo_data`                                                | Unrelated MongoDB data/configuration; retain                                                                  |
| `vaartiva-dev-fresh_postgres_data`                                 | Historical Vaartiva PostgreSQL 17 development databases; exact schema/accounts unknown; preserve for recovery |
| `vaartiva-local_postgres_data`                                     | Historical Vaartiva PostgreSQL 16 database; use PG16 to dump before any migration to PG17                     |
| `vaartiva-local_redis_data`                                        | Redis persistence from the original mount; retain                                                             |
| `vaartiva-validation_postgres_data`                                | Historical Vaartiva PostgreSQL 17 development databases; exact schema/accounts unknown; preserve for recovery |
| `venture-launcher-postgres-data`                                   | Unrelated PostgreSQL database; retain; recover using matching major version                                   |

## C. Final architecture

Canonical project: `vaartiva`; entry point: `infra/compose.yaml`, selected from root
by ignored `.env`. [The local guide](README.md#services-and-networking) lists every
service, port and dependency. PostgreSQL remains major 17 with pgvector 0.8.7; no
historical migration was edited. API runtime uses restricted app/auth identities,
with separate maintenance identities. Only db-init gets the migration owner URL.
Collaboration and worker receive no business database credentials. Browser and
container endpoints are explicitly separate for Next.js proxy, storage signing and
LiveKit control/dispatch. No authorization, RLS, consent or approval check is disabled.
Redis is optional because current code has no Redis consumer; ClamAV remains optional
and knowledge processing remains explicitly gated. Moto is ephemeral; mail and
PostgreSQL persist. Image-owned JS dependencies and Python .venv are isolated from
host dependencies. Source mounts feed the existing watchers. Bounded health checks
reuse existing paths/probes. Applications do not hide startup failures in restart loops.

## D. Environment setup

See [ENVIRONMENT.md](ENVIRONMENT.md) for exact file paths, copy-paste templates,
per-variable required/optional status, formats, local values, purpose, host/container
differences, secret generation and external credential sources. `bun run infra:setup`
creates synchronized private local files and preserves external credentials. No cloud
credential is required for the default stack. Optional processing keys/approvals and
explicit private-key mounts are still user-supplied when those features are enabled.

## E. Development commands

See [the daily workflow](README.md#daily-commands-migrations-and-health). From root:

```bash
bun run infra:setup
docker compose up -d --build
bun run infra:smoke
docker compose logs --tail=100 -f api web
docker compose restart api
docker compose run --rm db-init
bun run db:migrate:status
docker compose stop
```

## F. Verification results

The final full Compose startup succeeded. All **nine** long-running containers are
healthy: web, api, ai-worker, collaboration, postgres, object-storage, mailpit,
livekit and optional redis. db-init and storage-init exited successfully (0).
Exactly one current Compose project exists, `vaartiva`. All current container labels
belong to it and every published port binds to 127.0.0.1. All 34 historical volumes
were compared against the original inventory and remain present. No old container remains.

Actual runtime versions: Node 22.13.1, Bun 1.3.14, Python 3.12.12, uv 0.9.30,
PostgreSQL 17.12, pgvector 0.8.7, Redis 7.4.12. Moto 5.2.6, Mailpit 1.27.11 and
LiveKit 1.13.10 use their pinned images. The existing Redis 7.4 image is pinned by
digest in Compose. Six new volumes exist: vaartiva_postgres_dev_v1,
vaartiva_mailpit_dev_v1, vaartiva_api_generated_v1, vaartiva_web_next_v1,
vaartiva_redis_dev_v1 and vaartiva_clamav_dev_v1. The last was allocated by the
completed temporary CI scanner override; full production signatures were not downloaded.
Moto deliberately has no durable volume, consistent with its approved simulator role.

| Check executed                                                                       | Result and practical limit                                                                                                                                                                                                                                                                                                                      |
| ------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `docker compose config --quiet`, full `up -d --build`, labels/ports/volume inventory | Passed; single canonical local project, nine healthy services, two successful jobs.                                                                                                                                                                                                                                                             |
| `bun run infra:setup` repeated                                                       | Idempotent; final reruns made no file changes. An isolated copied-template fixture also passed placeholder generation, byte-for-byte external-secret preservation and repeated-setup hash checks. Original Google credentials, API auth secret and collaboration secret were compared privately and retained unchanged.                         |
| Initial database inspection and migration deployment                                 | Main users table was empty before smoke tests; all 100 committed migrations applied. Required extension vector 0.8.7 is active alongside plpgsql. No seed script was run.                                                                                                                                                                       |
| `db:generate`, `db:validate`, `db:migrate:status`, `db:diff:check`                   | Passed; Prisma Client 7.8.0 generated, 100 migrations current, no represented-schema difference.                                                                                                                                                                                                                                                |
| `bun run format:check`, `architecture:check`                                         | Passed; no source-boundary violation.                                                                                                                                                                                                                                                                                                           |
| API/web/collaboration lint                                                           | All three targets executed and passed; final API lint rerun passed after bootstrap changes.                                                                                                                                                                                                                                                     |
| API typecheck; filtered web/collaboration typecheck                                  | Passed; web, collaboration and contracts tasks executed, unchanged tokens task was cached.                                                                                                                                                                                                                                                      |
| API unit suite                                                                       | 178 passed, 0 failed; final changed config/auth/storage files also passed focused rerun. Initial restricted-sandbox HTTP failures disappeared with local socket access.                                                                                                                                                                         |
| Contracts and collaboration tests                                                    | 17 and 8 passed respectively.                                                                                                                                                                                                                                                                                                                   |
| Web suite                                                                            | 68 passed, 1 failed; see the known fixture failure below.                                                                                                                                                                                                                                                                                       |
| Existing PostgreSQL suite                                                            | Final broad attempt: 122 passed, 5 failed out of 127. Every failed case then passed in a focused 10-test rerun with correct scanner/browser prerequisites. A separate isolated facilitation rerun also passed. No tests were bypassed or assertions weakened. This is not a claim of one completely green broad run.                            |
| Local Moto integration tests                                                         | 2 passed, including private export storage/deletion and PUT/GET/HEAD/metadata/conditional writes/presigned operations/cleanup. Bootstrap was repeated safely.                                                                                                                                                                                   |
| Container signing to host/browser                                                    | Signed inside API using localhost:9000, successfully PUT/GET from host without rewriting, exact-origin CORS preflight passed; internal moto DNS cleanup passed. Signed URLs were never printed. Moto does not establish production signature enforcement.                                                                                       |
| Python lint, formatting, exported OpenAPI, tests                                     | Ruff lint passed; 84 files formatted; OpenAPI current; 267 tests passed. One existing Starlette per-request-cookie deprecation warning. Initial sandboxed test stall was stopped and rerun with local socket/thread access.                                                                                                                     |
| Production builds                                                                    | API, web and collaboration Turbo build targets all executed without cache and passed. Non-development API, collaboration and worker Docker build targets also passed.                                                                                                                                                                           |
| Live auth/account flow through Next proxy                                            | Synthetic registration, Mailpit verification delivery/link, verified sign-in, cookie session, authorized account/workspace read, personal workspace initialization and sign-out passed.                                                                                                                                                         |
| Local meeting/media                                                                  | Authorized meeting create/start and scoped browser-facing token issuance passed. Official LiveKit SDK connected with that API-issued token. No media published/subscribed. API internal SFU control/list and room cleanup passed. Real camera/microphone/LAN performance remains untested.                                                      |
| Scoped collaboration                                                                 | API-issued document grant authenticated and synchronized through the real Hocuspocus process. Independent raw WebSocket upgrade also passed. No user document content was changed.                                                                                                                                                              |
| Hot reload                                                                           | Temporary source comments triggered tsx API restart, Node collaboration restart and Next recompilation; Python StatReload detected source change. All temporary content edits restored; services remained healthy.                                                                                                                              |
| Backup and restart persistence                                                       | Created mode-0600 infra/backups/vaartiva-dev-initial.dump and verified its archive catalog. Restarted new postgres, redis and mailpit without removing volumes: 2 synthetic users, 100 migrations, 1 workspace and 2 captured emails persisted; Redis AOF marker persisted and was deleted afterward. Auth DB requests succeeded after restart. |

### Known fixture failure and prerequisites

`apps/web/tests/integration-lifecycle-browser.node.mjs:242` reproducibly times out
selecting the disabled **External artifact** dropdown. It failed both in the full
web suite and an isolated rerun. Its fixture/UI code was not changed by this task.
The full root quality gate is therefore **not green**. Do not infer that real
external artifact import works, enable a provider, or loosen approval gates to
hide the failure. This needs a separate focused fixture/UI investigation.

The initial database run exposed incomplete host runtime setting groups and old
fixed Moto ports. Those were corrected. The subsequent broad run's RLS browser
fixture reached the running development web instance on port 3000, rather than
its isolated test server, and transcript fixtures lacked CI's scanner on 55446.
Stopping only the Docker web container and running the existing safe EICAR scanner
in a temporary Compose one-off container resolved those cases. The facilitation
case passed in isolation and again in the focused three-file rerun; its broad-run
failure was a false-versus-true observation assertion under concurrent load.
The canonical [test workflow](README.md#database-and-browser-integration-tests)
documents both prerequisites and bounded concurrency. The temporary scanner was
removed; web was restored. No processing switch was enabled on development services.

External Google OAuth round-trips, production SMTP/R2, paid embeddings/STT/LLM/TTS,
real external connector calls/publication, real media quality, full real ClamAV
signature downloads, LAN/native devices and off-machine restore are not validated.
Their existing credentials/approvals/consent requirements remain in force. Local
password reset and full avatar UI were not separately exercised in the live stack.
No production or paid provider call was made.

Private execution logs are retained under ignored mode-0700
`infra/backups/verification-20261226/`. These include the broad/focused DB results,
web failure/reproduction, Python and API unit results and build checks. They are
local evidence, not an off-machine backup.

## G. Repository changes

Updated the existing Compose and Dockerfiles, canonical infrastructure guide/examples,
API storage/media configuration wiring, focused configuration tests, private-bucket
bootstrap/CORS, web/collaboration strict Turbo env declarations, root setup/smoke
commands, current auth/storage documentation references and ignore rules. Added root
Compose discovery example, web env example, local LiveKit configuration, fresh-volume
restricted-role initialization and infrastructure setup/port/smoke tooling. No
historical migration, lockfile, business authorization or mobile recovery artifact
was removed. No competing Compose file existed to remove; CI retains its intentionally
isolated service fixtures and ports.

### Exact file inventory

Added:

- `.env.example`
- `apps/web/.env.example`
- `infra/CONSOLIDATION_REPORT.md`
- `infra/ENVIRONMENT.md`
- `infra/livekit/development.yaml`
- `infra/postgres/init/020-local-roles.sh`
- `infra/scripts/check-ports.mjs`
- `infra/scripts/setup.mjs`
- `infra/scripts/smoke.mjs`

Modified:

- `.dockerignore`
- `.gitignore`
- `README.md`
- `apps/api/.env.example`
- `apps/api/README.md`
- `apps/api/scripts/bootstrap-moto.ts`
- `apps/api/src/app.ts`
- `apps/api/src/config/env.ts`
- `apps/api/src/config/object-storage.ts`
- `apps/api/src/integrations/object-storage/client.ts`
- `apps/api/src/modules/file/file.storage.ts`
- `apps/api/src/modules/knowledge/knowledge.service.ts`
- `apps/api/src/modules/meeting/assistant-voice.ts`
- `apps/api/src/modules/meeting/assistant-worker.ts`
- `apps/api/src/modules/meeting/engagement.service.ts`
- `apps/api/src/modules/meeting/media.service.ts`
- `apps/api/src/modules/meeting/transcription-worker.ts`
- `apps/api/src/modules/meeting/transcription.service.ts`
- `apps/api/tests/auth-config.test.ts`
- `apps/api/tests/database/external-meetings.test.mjs`
- `apps/api/tests/database/productivity.test.mjs`
- `apps/api/tests/env.test.ts`
- `apps/api/tests/object-storage.test.ts`
- `apps/web/turbo.json`
- `docs/architecture/authentication-and-account.md`
- `docs/architecture/object-storage.md`
- `infra/.env.example`
- `infra/README.md`
- `infra/compose.yaml`
- `infra/docker/ai-worker.Dockerfile`
- `infra/docker/node.Dockerfile`
- `package.json`
- `services/collaboration/.env.example`
- `services/collaboration/turbo.json`

Removed: none. The pre-existing `apps/web/next-env.d.ts` diff is preserved.

## H. Readiness verdict

**Ready for core local development, with a known failing web fixture.** The
canonical stack was built, started and essential local flows were verified. It is
left running with nine healthy services. Normal startup is `docker compose up -d --build`
from root; the [local guide](README.md) and [complete environment reference](ENVIRONMENT.md)
own the reproducible workflow. The broad DB run and its focused recovery are
reported separately; the root quality gate remains non-green because of the
reproducible external-artifact browser fixture. This is not production readiness
or acceptance of optional processing/integrations. No cleanup approval is pending;
historical volumes remain intentionally detached and require separate approval
before any future permanent deletion.
