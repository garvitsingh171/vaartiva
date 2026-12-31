# Architecture and decisions

A meeting is an Express resource. A LiveKit room transports media for one call. Closing the call can leave notes and decisions available to authorized members. A guest's access can end before the call does.

```mermaid
flowchart LR
  W[Next.js browser] -->|same-origin HTTP| A[Express and Better Auth]
  A -->|scoped transactions| D[(PostgreSQL and pgvector)]
  W <-->|WebRTC| L[LiveKit]
  A -->|room grants and control| L
  W <-->|Yjs over WebSocket| C[Hocuspocus]
  C <-->|authorization and snapshots| A
  A -->|presign and verify| R[Private R2 or local Moto]
  W <-->|short-lived file transfer| R
  A -->|signed requests| P[FastAPI worker]
  P -->|authorized events| A
  P <-->|selected audio tracks| L
  P -->|text and embeddings| O[OpenAI Global]
  P -->|recognition and speech| G[Deepgram]
  A -->|issue discovery| M[GitHub MCP]
  A -->|reviewed actions| X[GitHub and Google APIs]
  A -->|transactional SMTP| E[Mailpit or Resend]
```

## Where to look

| Directory | Decision and current responsibility |
|---|---|
| `apps/web` | **Keep** the App Router, shared components and responsive layouts. **Refactor** provider messages and file selection in place. `next.config.ts` forwards same-origin requests. |
| `apps/api` | **Keep** business rules and feature modules. **Refactor** AI setup, retrieval, jobs and connector configuration. Only this app owns Prisma, restricted SQL and migrations. |
| `services/collaboration` | **Keep** the long-lived Hocuspocus server. It needs WebSocket upgrades, document lifecycle and reconnect handling. It can share a machine with Express behind a proxy. Use separate processes to keep restarts and authorization explicit. |
| `services/ai-worker` | **Keep** Python processing. **Refactor** orchestration into a small graph. **Remove** the trial runner, alternate text profile and second speech synthesis path. |
| `packages` | **Keep** API and worker contracts, TypeScript presets and design tokens used across runtimes. Generated contract types are checked in CI. Prisma artifacts are generated per platform. |
| `infra`, `scripts`, `.github` | **Keep** Compose, container targets, roles, setup, probes, boundary checks and CI. **Remove** unused local Redis, historical reports and unused build inputs. |
| `apps/mobile` | **Defer** native support. **Remove** the dormant workspace and dependency tree. See [recovery](mobile-restore/RESTORATION_RUNBOOK.md). |
| `docs` | **Replace** superseded plans, screenshots, audits and duplicated guides with current instructions, one room screenshot and the native recovery record. |

## Trace four operations

1. **Sign in and join.** Next.js sends cookies through its own origin. Better Auth resolves the session. Express checks the workspace, membership, meeting and occurrence or the limited guest session. A host admits a pending attendee. Short-lived grants authorize LiveKit and collaboration independently. Camera, microphone, reactions and sharing remain available without inference.
2. **Edit and recover.** Hocuspocus distributes Yjs changes, while the API authorizes the document and stores snapshots and named versions. An explicit restore advances the generation so a stale browser cannot write back the previous document. Decisions, tasks, polls and chat use application records with separate permissions.
3. **Process speech.** The host requests capture. The API checks workspace scope, consent and the microphone identity before issuing a lease. The worker receives only eligible tracks, sends PCM to Nova-3 and returns caption events. Interim text can change. Saved transcripts and searchable indexing each have additional checks. Withdrawal invalidates the lease. A provider failure must leave the call usable.
4. **Use a document or tool.** Upload privately with a signed URL. A worker scans and extracts untrusted bytes. The API publishes clean chunks and resolves citations against current access. An AI result can propose a task or issue. A person checks the exact destination and content. The API validates ownership again and records the result. See [AI](AI.md) and [database](DATABASE.md).

## Decisions for the web MVP

These decisions replace conflicting launch assumptions in VRT-001 and VRT-002. The original records remain at `d745294` under `docs/architecture/adr`.

| Prior decision | Current decision and reason |
|---|---|
| ADR-0001 and proposed ADR-0005 | Keep [web first](architecture/adr/ADR-0001-web-first-native-deferral.md). The January sprint targets browser stability and a demo. No native exception or store deadline. |
| ADR-0002 and ADR-0003 | ADR-0003 supersedes only the package location in ADR-0002. Keep a single migration authority in `apps/api`. Five fresh migrations preserve database checks, pgvector, RLS and grants. Historical databases keep their original chain. |
| ADR-0004 | Keep private R2 for objects and PostgreSQL for permissions and metadata. Use Moto locally. |
| ADR-0006 and ADR-0007 | Keep ordered agendas, shared Yjs state, recovery, version history and explicit human decisions. |
| ADR-0008 | Replace India-only OpenAI activation with Global Responses and optional embeddings. Keep Deepgram Nova-3 and Flux for speech. Document data transfers. No residency or zero-retention guarantee. |
| Proposed ADR-0009 | Defer external room capture and broad sync. Start with selected GitHub, Calendar, Gmail drafts and Drive actions. |
| Reasoning and tools | One visible assistant. LangGraph handles authorized draft generation. GitHub MCP has a read allowlist. No model output grants authority. Durable approvals and deduplication live in Express. |
| Cost and jobs | Start with PostgreSQL leases, deadlines, retry limits and small batches. Continuous polling can consume Redis request allowances or keep a database awake. Run workers during demos. Evaluate BullMQ only when jobs actually require a separate broker. |
| Security and consent | Recheck tenant, owner, role and live source permissions. Use same-origin mutation checks, restricted cookies, expirations, scoped secrets and audit receipts. Keep room and private history separate. A workspace setting never supplies participant consent. |

The main complexity left is PostgreSQL policy and procedure code. It also protects background jobs whose restricted logins cannot read entire business tables. Remove an old path only after its consumers and security tests have a replacement.
