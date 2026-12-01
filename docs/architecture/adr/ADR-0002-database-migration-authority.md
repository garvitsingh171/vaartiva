# ADR-0002: PostgreSQL migration authority

- **Status:** Accepted for the VRT-024 schema foundation
- **Date:** 2026-12-01
- **Decision owners:** Engineering implementation; product and security review remain pending for
  proposed role, guest, and lifecycle contracts

## Context

Vaartiva has PostgreSQL in its target architecture, but the repository had no database dependency,
schema, migration framework, PostgreSQL Compose service, or earlier migration-authority ADR. The
monorepo uses Bun for JavaScript package management, TypeScript/Express for the business API, and
Python/FastAPI for restricted AI work. A migration authority must work independently of either
runtime service and preserve PostgreSQL-specific constraints and extension setup.

## Decision

Use `node-pg-migrate` as the single migration runner/history system in `packages/database`, with
version-controlled PostgreSQL SQL migration files. Run its CLI on the supported Node runtime; use
Bun only to install/manage JavaScript dependencies and invoke workspace scripts. Do not introduce
an ORM or a second schema history.

The repository owns one `public.pgmigrations` history. Migrations are applied explicitly, in order,
with transactions and advisory locking. Schema changes are raw SQL and remain the reviewed source
of truth. The initial core migration has no down path; future recovery uses backups and reviewed
forward migrations, not a blanket database reset.

## Alternatives considered

- **Drizzle ORM and Drizzle Kit:** TypeScript schema definitions integrate well with the API, but
  introduce a schema DSL and ORM runtime that the Python service would not share. Raw SQL is clearer
  for composite tenant keys, deferred triggers, pgvector extension initialization, and future SQL
  review.
- **Prisma Migrate:** strong schema tooling and migration history, but adds a Prisma data model and
  client not currently required by the API; provider-specific SQL still needs custom migrations.
- **A standalone SQL runner or database container CLI:** could apply SQL, but creates another
  operational runtime or an in-house migration mechanism to maintain. `node-pg-migrate` already
  provides ordered SQL migrations, history, transactions, and PostgreSQL advisory locking.

## Consequences

- TypeScript, Python, and operational tools consume the same PostgreSQL schema without owning
  competing migrations.
- SQL is reviewable and can use native constraints, triggers, and extensions directly.
- The framework does not generate application types or prove that API queries match the schema;
  future API work must add appropriate typing and database integration tests.
- Migration execution requires Node.js 22.13+ and a PostgreSQL connection. Local development uses
  the isolated Compose PostgreSQL service; production migration execution remains a controlled
  deployment step.
- The local image is `pgvector/pgvector:0.8.7-pg17`; it supplies PostgreSQL 17 plus pgvector. The
  schema migration creates the extension, but this task adds no vector storage or search.
- Workspace authorization is not delegated to foreign keys or row-level security. API
  authentication, authorization, tenant filtering, and future RLS review remain required.

## Operational rules

1. Create a timestamped SQL migration with `bun run db:create <name>`.
2. Review its SQL and test it against an isolated PostgreSQL database.
3. Never rewrite an applied migration or mark an unverified migration as applied.
4. Run production migrations once through a controlled deployment identity, before compatible
   application code needs the new schema.
5. For destructive changes, use expand/contract migrations, verify backups/PITR, review retention
   implications, and prepare a forward recovery or restore procedure.

## References

- [node-pg-migrate getting started](https://salsita.github.io/node-pg-migrate/getting-started)
- [node-pg-migrate SQL migration loaders](https://salsita.github.io/node-pg-migrate/migration-loading-strategies)
- [node-pg-migrate locking and transactions](https://salsita.github.io/node-pg-migrate/migrations/)
- [pgvector PostgreSQL Docker tags](https://github.com/pgvector/pgvector)
