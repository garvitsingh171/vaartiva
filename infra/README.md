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
# Replace the example password in POSTGRES_PASSWORD, DATABASE_URL, and TEST_DATABASE_URL.
docker compose --env-file infra/.env -f infra/compose.yaml up -d postgres
docker compose --env-file infra/.env -f infra/compose.yaml ps
```

The Compose health check waits for the configured main database. On a new data volume, the init
script also creates the separate `vaartiva_test` database used only by integration tests. If the
volume was initialized before that script existed, create the test database once:

```bash
docker compose --env-file infra/.env -f infra/compose.yaml exec postgres \
  createdb -U vaartiva_local -O vaartiva_local vaartiva_test
```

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
