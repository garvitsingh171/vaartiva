# Local infrastructure

`compose.yaml` starts the local PostgreSQL 17 service with pgvector 0.8.7. PostgreSQL is published
only on `127.0.0.1:55432`; container-to-container clients use `postgres:5432`. The named
`postgres_data` volume persists across normal `docker compose down` and service recreation.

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
