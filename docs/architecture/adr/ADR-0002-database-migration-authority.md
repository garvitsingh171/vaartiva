# ADR-0002: Prisma owns PostgreSQL access and migrations

- **Status:** Accepted for VRT-024
- **Date:** 2026-12-01

## Context

Vaartiva uses PostgreSQL for durable business state, Express for its business API, FastAPI for scoped AI work, and Bun for JavaScript package management. The initial SQL migration runner preceded the approved ORM decision. The system needs one reviewed migration history while retaining PostgreSQL-specific constraints.

## Decision

Use Prisma ORM 7 and Prisma Migrate as the sole PostgreSQL schema and migration authority in `packages/database`. Prisma schema defines models, relationships, native types, and indexes. Reviewed SQL under `prisma/migrations` adds constraints, triggers, and pgvector activation that Prisma schema cannot express. Prisma Client with the `@prisma/adapter-pg` driver is the TypeScript access path for Express. Prisma Migrate records applied files in `_prisma_migrations` and uses its supported advisory lock. Migrations run as a controlled deployment step, never on API startup.

The initial migration is forward-only and explicitly transactional. Review future migrations for changes that could drop custom SQL objects. A failed migration requires inspection of the exact error and history, then a reviewed forward fix or Prisma's documented recovery procedure. Never rewrite an applied migration or edit `_prisma_migrations` manually.

## Boundaries and consequences

The API still authenticates, authorizes, and filters by workspace. Foreign keys do not grant access; RLS is deferred until request identity and pool behavior are designed. The browser receives no database credential or generated client. The FastAPI worker has no direct business-table credential or separate migration tool. Redis remains ephemeral coordination, not durable record authority.

Local Compose uses one PostgreSQL owner role. Deployed environments should use a DDL-capable migration role with `MIGRATION_DATABASE_URL` and a narrower DML runtime role with `DATABASE_URL`. A migration role needs extension privileges or a preapproved privileged extension bootstrap. Prisma Client is one per process, so each API replica has its own connection pool. Generated client code must be rebuilt after schema changes. Prisma schema does not encode every custom SQL constraint, so review migration diffs and run integration tests before deployment.

[Prisma 7 upgrade guide](https://www.prisma.io/docs/guides/upgrade-prisma-orm/v7) · [Prisma Migrate deploy](https://www.prisma.io/docs/cli/v7/migrate/deploy)
