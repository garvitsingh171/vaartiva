# Vaartiva

**AI-Native Video Conferencing & Intelligent Collaboration Platform**

*Meet together. Think together. Get things done.*

## Overview

Vaartiva is an AI-native meeting and collaboration platform designed to transform ordinary video meetings into intelligent, context-aware, and action-oriented workspaces.

Traditional video conferencing platforms enable people to communicate, but valuable knowledge, decisions, and action items frequently get lost after meetings.

Vaartiva aims to solve this problem by integrating a visible AI participant directly into collaborative meetings.

The AI participant can understand authorized meeting context, respond to questions, retrieve relevant information, identify decisions, and propose meaningful actions with human approval.

**Project Status:** Web-first MVP foundation with the Express API and independent FastAPI AI worker
initialized. VRT-053 proposes an opt-in native meeting client; web remains the default development path.

For current engineering evidence see the [release assessment](docs/release/production-readiness-report.md)
and [audit tracker](docs/audits/production-readiness-audit.md). Use the
[external setup guide](docs/setup/external-services-setup.md) and
[deployment runbook](docs/deployment/production-runbook.md) before supervised acceptance.

## Delivery strategy

Development proceeds in stages. Stage 1 is the web MVP and shared backend, with acceptance targeted
for **January 5, 2027**. Stage 2 resumes Android and iOS work after web MVP acceptance, targeting a
cross-platform demonstration by **January 20, 2027**. The broader production release target remains
**February 24, 2027**. These are planning targets, not evidence that a milestone has passed.

The default client is `apps/web`. VRT-053 proposes a minimal Expo meeting client in `apps/mobile`,
subject to [ADR-0005](./docs/architecture/adr/ADR-0005-native-meeting-client-exception.md) approval.
The earlier LiveKit spike is preserved in the local Git recovery branch
`archive/mobile-pre-web-first-2026-11-30` at commit
`b6cebc71bca4b56803c0cc312c4086a5b73b9eee`. See [ADR-0001](./docs/architecture/adr/ADR-0001-web-first-native-deferral.md)
and the [native restoration runbook](./docs/mobile-restore/RESTORATION_RUNBOOK.md).

## The Problem

Modern teams face several challenges during online collaboration:

- Important decisions are lost in lengthy discussions.
- Action items and responsibilities are frequently forgotten.
- Participants struggle to find relevant information while meetings are happening.
- Meeting summaries lack sufficient context and evidence.
- Discussions and task management remain disconnected.
- Existing AI assistants often operate separately from real-time collaboration.

## Our Solution

Vaartiva combines real-time communication, conversational AI, retrieval-augmented generation, and agentic workflows within a unified collaboration platform.

Users will be able to conduct group video meetings and interact with a dedicated AI participant that understands relevant context and helps transform discussions into structured, actionable outcomes.

The system is designed around human control, secure information access, and verifiable AI-generated outputs.

## Planned Core Features

### Real-Time Collaboration
- Multi-participant video and audio meetings
- Secure meeting rooms and invitation links
- Screen sharing and in-meeting chat
- Participant and meeting controls
- Responsive web now; Android and iOS follow after web MVP acceptance

### AI Meeting Participant
- Visible AI participation within meetings
- Context-aware conversational interaction
- Voice-based and text-based communication
- Meeting-aware question answering
- Speaker-sensitive conversational experiences

### Knowledge & Intelligence
- Real-time transcription
- Retrieval-augmented generation (RAG)
- Document-grounded AI responses
- Source attribution and contextual retrieval
- Structured meeting summaries

### Agentic Workflows
- AI-generated action proposals
- Human-in-the-loop approval mechanisms
- Task creation and tracking
- Structured decision records
- Auditable action execution

### Security & Reliability
- Authentication and authorization
- Resource-level access controls
- Secure handling of meeting information
- Explicit approval before consequential actions
- Observability, testing, and reliable failure handling

## Planned Technology Stack

| Layer | Technologies |
|---|---|
| Web | Next.js App Router, React, TypeScript |
| Mobile (opt-in meeting client) | React Native, Expo Router, LiveKit; earlier spike recoverable from Git checkpoint |
| Backend | Node.js, Express, TypeScript |
| AI Services | Python, FastAPI |
| AI Orchestration | LangGraph |
| Real-Time Communication | LiveKit, WebRTC |
| Database | PostgreSQL, Prisma, pgvector |
| Background Processing | Redis, BullMQ |
| Object storage | Cloudflare R2 Standard (production target), MotoServer (local and CI), S3-compatible SDK |
| Monorepo | Bun Workspaces, Turborepo |
| Infrastructure | Docker, CI/CD |
| Python Tooling | uv |

The technology stack may evolve as architecture decisions and feasibility testing progress.

## Architecture

Vaartiva follows a modular monorepo architecture designed to support independent application development and shared contracts.

The platform separates user-facing applications, business APIs, real-time media, AI intelligence, and background processing into clear service boundaries. The Express API owns Better Auth, verified account access, profile settings, private avatars, meeting management, a health endpoint, and sanitized business HTTP errors. Meeting lifecycle and media integration remain future work.

This approach supports maintainability, independent testing, and future scalability.

## Development Roadmap

Development is organized into 14 planned phases covering project foundations, platform development, real-time communication, AI capabilities, agentic workflows, quality engineering, and release readiness.

The roadmap currently contains 205 planned pull requests, each intended to introduce a reviewable and testable improvement.

The project is being built incrementally with an emphasis on learning, engineering quality, and practical implementation.

## Development Status

Vaartiva is currently under development. Features described above represent the product vision and planned functionality unless explicitly marked as implemented.

Installation instructions, deployment details, and live demonstrations will be added as the corresponding development milestones are completed.

## Vision

To build an intelligent collaboration platform where meetings do more than connect people — they preserve knowledge, clarify decisions, and help teams move from conversation to execution.

---

**Vaartiva — Meet together. Think together. Get things done.**

## Engineering foundation

### Monorepo overview

Vaartiva uses Bun workspaces to install and link JavaScript and TypeScript packages from one root
manifest and lockfile. Turborepo runs workspace scripts as a dependency-aware task graph and caches
deterministic tasks locally. Bun handles JavaScript dependency management; Next.js uses Node.js at
runtime, and the independent Python AI service uses uv. The active web workflow has no Expo, Android,
Gradle, emulator, CocoaPods, or Xcode requirement.

### Technology stack

- Web: Next.js App Router and TypeScript (foundation initialized in VRT-012).
- Mobile: opt-in Expo meeting client in `apps/mobile`; prior Expo/LiveKit spike remains recoverable from the local archive branch.
- Business API: Express, Better Auth, Prisma, private R2 avatars, and TypeScript (account operations implemented in VRT-027).
- AI service: FastAPI and Python, managed independently with uv (foundation initialized in VRT-017; AI processing remains future work).
- Shared TypeScript presets: `@vaartiva/typescript-config`.
- Canonical cross-platform tokens: `@vaartiva/design-tokens`, backed by the existing
  `packages/design-tokens/tokens.json` source.

### Repository structure

```text
apps/web/                Next.js App Router application (VRT-012)
apps/api/                Express business API foundation (VRT-016)
services/ai-worker/      Independent FastAPI/Python foundation (VRT-017)
services/collaboration/  Independent Hocuspocus/Yjs development server
packages/                Contracts, TypeScript presets, and design tokens
packages/contracts/      Shared OpenAPI, event schemas, examples, and generated HTTP types
packages/design-tokens/           Canonical design tokens and their workspace manifest
infra/                   Canonical full local development Compose and Docker configuration
docs/                    Product, architecture, security, privacy, and engineering docs
.github/                 CI and repository automation notes
package.json             Bun workspace root and repository commands
bun.lock                 Single JavaScript dependency lockfile
turbo.json               Turborepo task graph and local cache configuration
```

The web, Express API, and collaboration service are Bun workspaces. The AI service is an initialized independent Python
project managed by uv, not a Bun workspace.

### Development prerequisites and setup

For the complete Docker workflow, use the authoritative [local development guide](infra/README.md)
and [file-by-file environment reference](infra/ENVIRONMENT.md). Run `bun run infra:setup`,
then `docker compose up -d --build` from this directory. The Compose project is `vaartiva`;
PostgreSQL is on host port 5433 and system PostgreSQL on 5432 is untouched.

- Bun **1.3.14**, pinned in `packageManager` and `engines` in the root `package.json`. Install Bun
  using the [official installation instructions](https://bun.sh/docs/installation), then verify
  `bun --version` prints `1.3.14`.
- Node.js **22.13.0 or newer** for the Next.js/ESLint toolchain. Verify using `node --version`.
- Python 3.12 and uv are required to work on `services/ai-worker`. Its dependencies, lockfile, tests,
  and checks are managed independently; root JavaScript commands do not validate the Python service.

From the repository root, install and check the current foundation:

```bash
bun --version
node --version
bun install --frozen-lockfile
bun run check
```

Object storage uses a private Cloudflare R2 bucket in the production design and local MotoServer
for integration tests. The API serves private account avatars through authenticated routes. See the
[object storage setup guide](./docs/architecture/object-storage.md) for configuration and testing.

### Workspace commands and status

Run a task for an initialized workspace using Turbo filters, for example:

```bash
bun run dev
bun run dev:web
bun run dev:api
bun run dev:collaboration
bun run lint --filter=@vaartiva/web
bun run typecheck --filter=@vaartiva/web
bun run build --filter=@vaartiva/web
bun run lint --filter=@vaartiva/api
bun run typecheck --filter=@vaartiva/api
bun run test --filter=@vaartiva/api
bun run build --filter=@vaartiva/api
bun run lint --filter=@vaartiva/contracts
bun run typecheck --filter=@vaartiva/contracts
bun run test --filter=@vaartiva/contracts
bun run --cwd packages/contracts generate:check
```

The web application remains the default client and native builds stay opt-in. The Express
API has authentication, account endpoints, a health endpoint, and testable app/server separation. The FastAPI AI worker is initialized with validated settings,
a health endpoint, and development-only OpenAPI documentation; it does not yet process AI tasks.
Python validation runs separately from the JavaScript monorepo commands. Root
`dev` runs web and API development tasks through Turbo. Collaboration starts separately with `dev:collaboration`, using the API-backed
scoped-grant settings generated by `infra:setup`. Root lint, typecheck, test, and build commands
delegate to Turborepo. `check` runs formatting, source boundaries, lint, typecheck, unit tests, and
builds. Disposable PostgreSQL integration tests run separately through `db:test`. The private `@vaartiva/contracts`
workspace owns the authored Express OpenAPI, generated FastAPI OpenAPI, draft event JSON Schemas,
shared fixtures, and generated TypeScript HTTP types. See
[`packages/contracts/README.md`](./packages/contracts/README.md) and
[`docs/architecture/contracts-and-versioning.md`](./docs/architecture/contracts-and-versioning.md)
for ownership, generation, compatibility, and security rules.

### Database and infrastructure

Prisma is owned by [`apps/api`](./apps/api/DATABASE.md). The existing migration SQL is unchanged.
`bun run db:generate` and `bun run db:validate` need no database. Migration deployment is an
explicit operation; inspect the target URL before running `bun run db:migrate:deploy`.
`bun run db:test` creates and drops random databases only on a local PostgreSQL server and requires
a `TEST_DATABASE_URL` ending in `_test`. See [local infrastructure](./infra/README.md) and
[database architecture](./docs/architecture/database-architecture.md).

The [repository architecture](./docs/architecture/README.md), [dependency rules](./docs/architecture/dependency-rules.md),
[pre-refactor audit](./docs/architecture/repository-audit.md), and [ADR-0003](./docs/architecture/adr/ADR-0003-repository-ownership.md)
explain ownership and planned boundaries. [`AGENTS.md`](./AGENTS.md) contains permanent coding rules.

### Python AI worker checks

The FastAPI service is an independent Python project. From its directory, synchronize and validate
it with uv:

```bash
cd services/ai-worker
uv sync --locked
uv run --locked ruff check .
uv run --locked ruff format --check .
uv run --locked python scripts/export_openapi.py --check
uv run --locked pytest
```

These commands are not part of Bun or Turborepo validation.

### Internal package conventions

Private internal packages use the `@vaartiva/*` namespace. Applications must declare every shared
package they consume as a workspace dependency (for example,
`"@vaartiva/typescript-config": "workspace:*"`) and must not import another application's
internals. The design-token workspace exports the existing `tokens.json`; no second token source is
maintained. The TypeScript presets are described in
[`packages/typescript-config/README.md`](./packages/typescript-config/README.md). The design-token
workspace typechecks representative light and dark tokens through the shared base preset, which
also verifies its `workspace:*` dependency resolution.

Add a JavaScript dependency to its owning workspace with Bun, from the repository root:

```bash
bun add --cwd apps/web <package>
```

Use `bun add --cwd apps/web --dev <package>` for a development dependency. Change `--cwd` to the
workspace that owns the dependency. Do not add dependencies to the root merely to make them
accidentally resolvable in another workspace. Python dependencies belong to the AI service's
`pyproject.toml` and `uv.lock` and are managed with uv.

### Environment variables and trust boundaries

Each deployable app or service owns its own `.env.example` when it has established configuration;
no example files or integration variables are invented before then. Copy an example to a local
ignored `.env` file only when a workspace documents the variables it needs. Never commit secrets.

Next.js `NEXT_PUBLIC_*` variables are included in client-visible code and must contain no secrets.
Database credentials, LiveKit API secrets, and AI provider keys remain server-side. Native
clients are also untrusted and cannot securely hold embedded server credentials. Shared packages
must not read or expose server secrets. Web clients do not connect directly to PostgreSQL; the API
remains authoritative for business logic and authorization. Python worker code is not imported by
clients, and private AI knowledge remains subject to source permissions and runtime authorization
regardless of monorepo location. These boundaries reflect the existing
[trust-boundary documentation](./docs/architecture/trust-boundaries.md).

Turborepo uses strict environment handling. When applications add build-affecting environment
variables, declare only the required names in task `env` or `globalEnv` so they participate in
cache keys. Do not pass secrets or all environment variables through unrestricted wildcards. Remote
caching is not enabled; the current cache is local under `.turbo/`.

### Generated files and troubleshooting

Git ignores dependency directories, Turbo and framework caches, build outputs, TypeScript build
metadata, Python virtual environments and caches, local environment files, common signing keys, and
OS temporary files. Bun and uv lockfiles are not ignored. `.env.example` and `.env.*.example` files
remain trackable. Generated Android/iOS directories are ignored for future mobile reactivation.

If frozen installation fails, first verify that `bun --version` is exactly `1.3.14`, then rerun
`bun install` after an intentional manifest change and commit the resulting `bun.lock` update. A `bun run check` failure may come from any configured JavaScript validation task. It does not
exercise PostgreSQL integration tests or the independent Python worker.

### Meeting reliability and durable artifacts

Web recovery, generation-scoped notes history and recovery, and an API-owned decision register are
implemented in the existing runtimes. See the [operating contract](docs/architecture/meeting-recovery-and-decisions.md)
and [validation/remaining-work report](docs/architecture/resilience-implementation-report.md) for
configuration, permissions, migrations, test evidence and production limitations. Native artifact
UI remains deferred under the accepted web-first ADR; this does not accept proposed ADR-0005.

### Consent-driven transcription foundation

VRT-101–105 extends the existing consent ledger, adds verified LiveKit track
attribution, short processing leases, private finalized/gap persistence, and web
consent controls. Deterministic tests connect Express/PostgreSQL/Python without a
paid provider. The approved Deepgram Nova-3 India adapter, mandatory improvement
opt-out and local official-SDK media validation are implemented. Production STT
remains disabled until explicit activation approval; native UI remains deferred. See the
[operating contract](docs/architecture/transcription-pipeline.md) and
[implementation evidence](docs/architecture/transcription-implementation-report.md).

### Interactive meeting assistant

Web captions/transcript history and explicit public Ask interactions reuse the
consent, verified tracks, capture and knowledge publication boundaries. Canonical
AI identity, fenced Python dispatch and deterministic LLM/TTS adapter tests are
implemented, including separate playback consent, checked incremental text and a
fenced LiveKit microphone publisher. Tokyo LLM and Singapore TTS configuration is
approved; real Google processing and production activation remain disabled, as does
production STT. See the
[operating contract and audit](docs/architecture/interactive-assistant.md) and
[verification report](docs/architecture/interactive-assistant-report.md).
