# ADR-0003: Repository ownership and runtime boundaries

- **Status:** Accepted
- **Date:** 2026-12-02
- **Supersedes:** ADR-0002's `packages/database` location only. Prisma ORM 7 and Prisma Migrate remain the sole migration authority.

## Context

The repository placed durable business persistence in a shared database workspace and the independently running collaboration server under applications. Design tokens lived outside shared packages. These locations obscured runtime ownership and made Docker and workspace commands harder to validate.

## Decision

Use `apps/web` for the Next.js client, `apps/api` for the Express modular monolith and its Prisma schema, SQL migrations, adapter and tests, `services/ai-worker` for scoped Python processing, and `services/collaboration` for Hocuspocus/Yjs. `packages/contracts`, `packages/typescript-config`, and `packages/design-tokens` are the only current shared packages. Infrastructure configuration stays in `infra`.

Existing migration SQL and history are moved unchanged. Migrations remain explicit, forward-only operations. The API initializes at most one lazy Prisma client per process and disconnects it on shutdown. Browser code and specialized services cannot import generated Prisma code. Collaboration access currently remains development-only and refuses production startup until the API-issued scoped grant contract is implemented.

## Consequences

The API image must copy Prisma schema/configuration before generation and build. Bun workspaces, CI, docs, and ignored generated output follow the new paths. The API remains responsible for authorization; neither collaboration nor AI worker gets unrestricted business-table credentials. Each service can be deployed independently after its production controls exist. Mobile clients can later use the same HTTP business API.

Alternatives considered: retaining a database package (unnecessary second owner); moving collaboration into the API (different realtime lifecycle and scaling needs); a generic shared package (no coherent reusable responsibility). None improves the current small-team foundation.
