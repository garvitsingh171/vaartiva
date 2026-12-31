# Vaartiva coding rules

Before editing, inspect `git status --short`, the repository tree, the owning code, [product scope](docs/PRD.md), [architecture and decisions](docs/ARCHITECTURE.md) and relevant runtime instructions. Search for an existing implementation. Report the documents and code inspected.

- Keep Next.js in `apps/web`, Express and all Prisma data access and migrations in `apps/api`, Hocuspocus in `services/collaboration` and Python processing in `services/ai-worker`. Keep shared contracts, TypeScript presets and design tokens in `packages`. ADR-0003 changes only ADR-0002's package location.
- Use Bun for JavaScript and uv for Python. Prefer small feature-local functions. Add packages, modules and abstractions only with an owner and a current use. Reuse existing validation, errors, contracts and database clients.
- The API owns authorization and durable state. Check membership and resource permissions independently of foreign keys. Preserve tenant isolation, guest restrictions, consent, audit, retention and human confirmation of exact actions. Keep private context out of the room.
- Apply the five foundation migrations only to a verified empty database. Preserve old data and recovery history. Never rewrite applied migrations or reset an existing database. Follow [database instructions](docs/DEPLOYMENT.md).
- Meetings work with all AI off. Keep Global OpenAI and Deepgram credentials server-side. Keep LangGraph reasoning separate from authorized MCP tools and action execution. Use fictional data and injected transports in tests. Paid calls, deployments, provider changes and DNS require explicit approval.
- Preserve the [web-first decision](docs/architecture/adr/ADR-0001-web-first-native-deferral.md) and [native recovery instructions](docs/mobile-restore/RESTORATION_RUNBOOK.md). Native clients and recording are deferred.
- Update relevant docs and focused tests. Run affected runtime targets, verify they executed and report failures and untested assumptions. Distinguish simulations from real service results.
