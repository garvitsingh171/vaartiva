# Local infrastructure

`compose.yaml` starts local PostgreSQL 17 with pgvector 0.8.7 and optionally MotoServer
and Mailpit. PostgreSQL is published
only on `127.0.0.1:55432`; container-to-container clients use `postgres:5432`. The named
`postgres_data` volume persists across normal `docker compose down` and service recreation.

The Node Dockerfile has separate `api` and `collaboration` build targets. The AI worker has its own
Dockerfile. Compose runs PostgreSQL by default, MotoServer with the `storage` profile, and Mailpit with the `auth` profile; it
does not run application images, LiveKit, or Redis. The collaboration image is
development-only until API-issued scoped document authorization exists.

## Start and connect

From the repository root, create the ignored local environment file and start PostgreSQL:

```bash
cp infra/.env.example infra/.env
# Set the owner, app, and auth passwords in all matching URLs.
docker compose --env-file infra/.env -f infra/compose.yaml up -d postgres
docker compose --env-file infra/.env -f infra/compose.yaml ps
```

The Compose health check waits for the configured main database. On a new data volume, the init
script creates the separate `vaartiva_test` database used only by integration tests. The pgvector
extension is enabled by the initial Prisma migration, keeping schema changes under migration
authority. Existing volumes that were initialized by an older Compose setup may already have the
extension; before the first migration, remove it only when the target schema is confirmed empty.
Never drop the extension from a populated database. If the volume was initialized before the test
database script existed, create the test database once:

```bash
docker compose --env-file infra/.env -f infra/compose.yaml exec postgres \
  createdb -U vaartiva_local -O vaartiva_local vaartiva_test
```

## Restricted API database roles

VRT-032 requires separate business and Better Auth connections. `MIGRATION_DATABASE_URL` uses
the local table owner only for reviewed migrations. `DATABASE_URL` and `AUTH_DATABASE_URL` must
use different, non-owner login roles. On both new and existing local volumes, provision the
non-login grant groups before applying the VRT-032 migration:

```bash
docker compose --env-file infra/.env -f infra/compose.yaml exec -T postgres \
  psql -v ON_ERROR_STOP=1 -U vaartiva_local -d vaartiva \
  < infra/postgres/provision-roles.sql
docker compose --env-file infra/.env -f infra/compose.yaml exec postgres \
  psql -U vaartiva_local -d vaartiva
```

At the interactive `psql` prompt, create the three local logins and set their passwords without
putting credentials in shell history or committed SQL:

```sql
CREATE ROLE vaartiva_app_local LOGIN INHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
CREATE ROLE vaartiva_auth_local LOGIN INHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
CREATE ROLE vaartiva_privacy_local LOGIN INHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
GRANT vaartiva_app TO vaartiva_app_local;
GRANT vaartiva_auth TO vaartiva_auth_local;
GRANT vaartiva_privacy TO vaartiva_privacy_local;
\password vaartiva_app_local
\password vaartiva_auth_local
\password vaartiva_privacy_local
\q
```

Use the same app, auth and privacy passwords in the ignored `infra/.env` URLs. Existing local logins need
only the missing group grants; do not recreate them. Apply reviewed migrations with
`MIGRATION_DATABASE_URL`, then start the API with the two restricted URLs. API startup verifies
role membership, privilege limits, and RLS on all current protected tables. `bun run db:test` uses
`TEST_DATABASE_URL` to provision the non-login groups on a disposable local `_test` server and
creates separate temporary login roles; it does not use these main-database logins.

For managed PostgreSQL, a role administrator must provision the groups and login credentials,
and the migration connection must own the protected tables. Use a maintenance window to stop old
API instances before RLS activation, then verify restricted-role behavior and new API routes
before reopening traffic. See [authorization and RLS](../docs/architecture/authorization-and-rls.md).

The migration and test commands require explicit URLs. Verify the target in `DATABASE_URL` or `MIGRATION_DATABASE_URL`;
host commands use `127.0.0.1:55432`, while applications running inside this Compose network use the
service hostname `postgres` and port `5432`. Do not point migrations at a machine-wide default
`localhost:5432` database.

Use `docker compose ... stop` or `docker compose ... down` to stop local services. Do not add `-v`
to `down`; deleting the named volume destroys local PostgreSQL data. This Compose file does not
start Redis or application services. Redis remains a planned cache/ephemeral-state service and is
not needed to migrate or test the current database foundation.

Build a runtime image from the repository root when needed:

```bash
docker build -f infra/docker/node.Dockerfile --target api .
docker build -f infra/docker/node.Dockerfile --target collaboration .
docker build -f infra/docker/ai-worker.Dockerfile .
```

The API Docker build generates Prisma Client after copying the schema and migration history.
Host tools use `127.0.0.1:55432`; containers on the Compose network would use `postgres:5432`.
Migrations are an explicit deployment step, never an API startup action.

## Object storage simulator

Start MotoServer separately with `docker compose --env-file infra/.env -f infra/compose.yaml --profile storage up -d moto`. Its host endpoint is `http://127.0.0.1:55433`; containers on the same Compose network use `http://moto:5000`. Copy `apps/api/.env.example` to ignored `apps/api/.env`, then run `bun run storage:bootstrap` and `bun run storage:test`. Bucket bootstrap is idempotent. MotoServer has no persistent volume and must never hold durable production files. The [object storage guide](../docs/architecture/object-storage.md) explains R2 deployment and the explicitly gated cloud smoke test.

## Local email inbox

Start Mailpit with `docker compose --env-file infra/.env -f infra/compose.yaml --profile auth up -d mailpit`. The API sends SMTP to `127.0.0.1:55434`; view captured verification and password reset mail at `http://127.0.0.1:55435`. Mailpit is local development infrastructure and is not a production SMTP provider. See the [authentication guide](../docs/architecture/authentication-and-account.md).

Knowledge ingestion optionally uses the `knowledge` profile for a private ClamAV
scanner. It reserves 4 GiB and initializes/updates full signatures; it is not started
by the default development command. Never use the small CI EICAR-only signature
fixture for real files. See the [knowledge setup and maintenance runbook](../docs/architecture/knowledge.md).
