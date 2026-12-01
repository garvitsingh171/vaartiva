# @vaartiva/database

Prisma 7 owns the PostgreSQL schema, generated TypeScript client, and migration history. The Express API imports `getDatabaseClient()` from this server-only package. Client creation is lazy and reused once per process; `disconnectDatabase()` closes its pool on shutdown. A process is not shared across distributed replicas.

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

Set `DATABASE_URL` in ignored `infra/.env` or the process environment. `MIGRATION_DATABASE_URL` optionally overrides it for Prisma CLI migration commands; use a direct connection. The runtime client always uses `DATABASE_URL`. CLI configuration is `prisma.config.ts`, discovered from either root delegation or this package's working directory. Generation and validation do not require a URL. The CLI does not print credentials.

For a new migration, use a separate development database and a distinct shadow database. Run `bun run db:migrate:create --name descriptive_change`, review the SQL in `prisma/migrations/`, add PostgreSQL constraints the schema cannot express, then run `bun run db:migrate:dev` to apply the reviewed file in development. Never use the application database as its own shadow database. Do not edit an already applied migration, use `db push` as normal evolution, or reset a shared database. Prisma Migrate uses advisory locking and `_prisma_migrations` history; leave both intact.

`TEST_DATABASE_URL` must identify a local database with a name ending `_test`. Tests create and drop only a random temporary database on that server. The test role needs `CREATEDB`. `DATABASE_URL` is never a test fallback. See [database architecture](../../docs/architecture/database-architecture.md) for schema and privilege decisions.
