# `@vaartiva/database`

This workspace owns the PostgreSQL schema and its only migration history. It uses ordered SQL
migrations with `node-pg-migrate`; it does not export ORM models or connect to the Express API yet.

From the repository root:

```bash
bun run db:create add-a-change
bun run db:migrate
bun run db:status
bun run db:check
bun run db:test
```

`DATABASE_URL` is required for migration/status/schema checks. `TEST_DATABASE_URL` is independently
required for integration tests and must point to a local database whose name ends in `_test`. Tests
create and drop only a uniquely named temporary database inside that test PostgreSQL instance; the
configured database itself is never reset. The test role needs permission to create and drop
databases. See [Database Architecture](../../docs/architecture/database-architecture.md) for local
Compose setup, credentials, schema rules, and production migration guidance.
