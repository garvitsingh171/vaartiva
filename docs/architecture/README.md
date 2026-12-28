# Vaartiva Architecture

Vaartiva is an AI-native meeting and collaboration platform. The active delivery stage is web-first;
native Android and iOS clients remain part of the target architecture but are temporarily deferred.

This directory documents the intended architecture, security boundaries, component responsibilities, and critical workflows.

## Architecture Documents

[Workspace AI governance](./workspace-ai-governance.md) documents owner settings,
deployment eligibility, provider disclosures, consent versioning and safe local setup.

| Document | Purpose |
|---|---|
| [System Context](./system-context.md) | Components, responsibilities, dependencies, and data ownership |
| [Trust Boundaries](./trust-boundaries.md) | Authentication, authorization, privacy, and security boundaries |
| [Critical Flows](./critical-flows.md) | Meeting lifecycle and human-approved AI actions |
| [Database Architecture](./database-architecture.md) | Core PostgreSQL schema, migration workflow, and database trust boundaries |
| [Authorization and RLS](./authorization-and-rls.md) | Policy actions, restricted roles, RLS table coverage, and rollout |
| [Service authentication](./service-authentication.md) | API-to-worker credentials, configuration, and key rotation |
| [Workspaces](./workspaces.md) | Personal and organization rules, API, selection, and authorization |
| [Guest Access](./guest-access.md) | Meeting-scoped guest identity, sessions, admission, and isolation |
| [Meeting Management](./meeting-management.md) | Meeting creation, visibility, metadata edits, versioning, and restricted grants |
| [Object Storage](./object-storage.md) | Cloudflare R2 and MotoServer configuration, security gates, testing, and migration |
| [Dependency Rules](./dependency-rules.md) | Allowed runtime and shared package dependencies |
| [Repository Audit](./repository-audit.md) | Evidence from the pre-refactor checkout and baseline validation |
| [Implementation Report](./implementation-report.md) | Changes, validation results, and remaining limits |

## Technology Decisions

| Layer | Technology |
|---|---|
| Web | Next.js |
| Mobile | Expo React Native (deferred; recoverable from the archive branch) |
| Business backend | Express.js + TypeScript |
| AI processing | FastAPI + Python |
| Media | LiveKit |
| Application database | PostgreSQL |
| Semantic search | pgvector |
| Object storage | Cloudflare R2 Standard (production target); MotoServer (local and CI) |
| JavaScript package manager | Bun |
| Python package manager | uv |

## Architectural Principles

1. The backend owns authoritative business state.
2. Clients are untrusted, regardless of platform.
3. Access to information follows explicit authorization rules.
4. AI workers operate with limited permissions.
5. AI recommendations never imply permission to execute actions.
6. Private knowledge must never become shared implicitly.
7. Media processing requires the applicable permissions and consent.
8. Sensitive operations are auditable and idempotent where appropriate.
9. Service failures should not corrupt authoritative state.
10. Security boundaries must be enforced in code, not merely shown in diagrams.

## Implementation Status

These documents describe the target architecture, not a claim that all services have been implemented.

The accepted web-first staging decision and native reactivation criteria are recorded in
[ADR-0001](./adr/ADR-0001-web-first-native-deferral.md). The limited VRT-053 exception is proposed
in [ADR-0005](./adr/ADR-0005-native-meeting-client-exception.md) and requires project-owner
acceptance before merge.

The initial PostgreSQL schema and sole migration authority are recorded in
[ADR-0002](./adr/ADR-0002-database-migration-authority.md). [ADR-0003](./adr/ADR-0003-repository-ownership.md)
supersedes its package location and assigns Prisma to `apps/api`. Account, workspace, membership, and
guest admission and meeting management routes now use that client. Meeting lifecycle, media, and other product policies still need implementation and approval.

The S3-compatible object storage foundation is recorded in [ADR-0004](./adr/ADR-0004-object-storage-r2.md).
The agenda and occurrence-scoped collaborative notes domain foundation is recorded in
[ADR-0006](./adr/ADR-0006-agenda-and-collaborative-notes.md); its durable Yjs server integration is
supported by scoped API grants and binary snapshots, with mobile and real-time agenda events still pending.
Durable job dispatch, recording integration, retention enforcement, and external model providers still require implementation decisions.

## Documentation Maintenance

Any future PR changing service responsibilities, trust boundaries, or critical communication flows must update the relevant architecture document.

- [Meeting recovery, notes history and decisions](./meeting-recovery-and-decisions.md)
- [ADR-0007: Generation recovery and separate decisions](./adr/ADR-0007-notes-recovery-and-decision-register.md)
- [Implementation evidence and remaining work](./resilience-implementation-report.md)

- [Collaborative workspace: tasks, controlled polls, whiteboard and private files](./collaborative-workspace.md)
- [Collaborative workspace validation and implementation report](./collaborative-workspace-implementation-report.md)

- [Knowledge scopes, immutable private uploads, scanning, versions and chunking](./knowledge.md)
- [Knowledge implementation, verification and readiness report](./knowledge-implementation-report.md)

The [interactive assistant operating contract](./interactive-assistant.md) records
VRT-106/108/109/110/111 ownership, audience restrictions, dispatch/retention,
disabled provider behavior and sequence diagrams. See its
[verification report](./interactive-assistant-report.md) for actual completion limits.

- [ADR-0008: Conversational providers, regional blockers and disabled activation](./adr/ADR-0008-conversational-providers.md)

- [Foundational specialized agents: operating contract and acceptance evidence](./foundational-agents.md)

- [Proactive facilitation: bounded reminder scope, approval gates and remaining deliverables](./proactive-facilitation.md)
- [VRT-122–126 implementation status, validation and independent acceptance gaps](./proactive-facilitation-report.md)

- [Meeting agents, speaking floor, read-only delegation, private whispers and restart recovery](./multi-agent-coordination.md)
- [VRT-127–131 validation and independent acceptance report](./multi-agent-coordination-report.md)

- [AI evaluation, immutable configuration pins and offline experiments](./ai-evaluation.md)
- [VRT-132–134 evaluation results, confidentiality coverage and independent acceptance](./ai-evaluation-report.md)

- [Connector SDK and approval architecture](./connectors-and-approvals.md)
- [Approval-gated action execution, GitHub and Calendar](./action-execution.md)
- [VRT-140–144 implementation report](./action-execution-implementation-report.md)
- [VRT-135–139 implementation status and validation](./connector-implementation-report.md)

- [Notion, Drive, Slack, Jira and Gmail architecture](./productivity-connectors.md)
- [VRT-145–149 implementation and validation report](./productivity-implementation-report.md)

- [Connector synchronization, private history and external meeting adapters](./connector-sync-and-external-meetings.md)
- [VRT-150–154 implementation and validation report](./sync-external-meetings-implementation-report.md)
- [Zoom RTMS feasibility and activation prerequisites](./zoom-rtms-feasibility.md)
