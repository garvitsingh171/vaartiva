# API-owned database

Prisma 7 owns the PostgreSQL schema, generated TypeScript client, and migration history inside `apps/api`. API modules import `getDatabaseClient()` from `src/database/client.ts`. Client creation is lazy and reused once per process; `disconnectDatabase()` closes its pool on shutdown. A process is not shared across distributed replicas.

## Commands from the repository root

```bash
bun run db:generate          # Generate Prisma Client; no database needed
bun run db:validate          # Validate schema; no database needed
bun run db:format            # Format schema
bun run db:migrate:create    # Create an unapplied migration for SQL review
bun run db:migrate:dev       # Apply reviewed migrations in development
bun run db:migrate:deploy    # Apply committed migrations
bun run db:migrate:status    # Check migration history
bun run db:diff:check        # Compare represented schema with the selected database
bun run db:studio            # Inspect the selected database
bun run db:test              # Disposable local PostgreSQL integration database
```

Set `DATABASE_URL` in the API's ignored `.env` or process environment for runtime access. The Prisma CLI also loads ignored `infra/.env` when present. `MIGRATION_DATABASE_URL` optionally overrides `DATABASE_URL` for CLI migration commands; use a direct connection. Generation and validation do not require a URL. Never print complete connection URLs.

For a new migration, use a separate development database and a distinct shadow database. Run `bun run db:migrate:create --name descriptive_change`, review the SQL in `prisma/migrations/`, add PostgreSQL constraints the schema cannot express, then run `bun run db:migrate:dev` to apply the reviewed file in development. Never use the application database as its own shadow database. Do not edit an already applied migration, use `db push` as normal evolution, or reset a shared database. Prisma Migrate uses advisory locking and `_prisma_migrations` history; leave both intact.

`TEST_DATABASE_URL` must identify a local database with a name ending `_test`. Tests create and drop only a random temporary database on that server. The test role needs `CREATEDB`. `DATABASE_URL` is never a test fallback. See [database architecture](../../docs/architecture/database-architecture.md) for schema and privilege decisions.

The `20261203000000_workspace_types_and_personal_provisioning` migration adds the immutable workspace classification and database guards for personal ownership. Existing workspaces remain organization workspaces. Review its SQL before applying it to a development or production database; it does not run automatically on app startup. The business routes and role policy are described in [workspace architecture](../../docs/architecture/workspaces.md).

The VRT-030 forward migrations add organization invitation and append-only access audit tables, meeting-scoped guest invitation/identity/session tables, and a checked guest alternative on meeting participants. They leave earlier migrations and historical memberships/registered participants intact. The schema's custom SQL checks, composite foreign keys, transition triggers, and deferred admission-roster check require the reviewed migration files; Prisma schema validation alone does not cover them. See [guest access](../../docs/architecture/guest-access.md).
