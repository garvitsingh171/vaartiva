# Vaartiva coding rules

Before changing code, inspect `git status --short`, the repository tree, relevant code, and the linked product/architecture documents. Identify the owning runtime or package and search for an existing implementation first. Follow accepted ADRs; ADR-0003 supersedes only ADR-0002's package location. Report which docs and code you inspected.

- Keep the web client in `apps/web`, business API and all Prisma code/migrations in `apps/api`, Hocuspocus in `services/collaboration`, and Python processing in `services/ai-worker`. Shared packages contain contracts, TypeScript presets, or design tokens, not business persistence.
- Do not create a top-level folder, package, domain module, integration, or abstraction without a real owner and current use. Reuse existing validation, error responses, Prisma client, and contracts.
- The API owns authorization and durable business data. Preserve tenant isolation, guest restrictions, consent, human approval, and audit requirements. A database foreign key does not authorize a request. Never rewrite applied migrations or run resets against existing data.
- Use Bun for JavaScript, uv for Python. Preserve the web-first mobile deferral and recovery documents. Avoid unrelated dependency upgrades and empty scaffolding.
- Update focused tests and documentation when architecture changes. Run affected runtime targets, check that tasks actually executed, and report failures and untested assumptions. Never claim an implementation is complete without evidence.
