# Proactive facilitation and private assistant — implementation record

## Discovery and plan

The initial working tree was clean. Inspected root and web AGENTS, root/API/web/
worker/collaboration/contracts READMEs, ADRs 0001–0008, architecture index,
authorization/RLS, trust boundaries, foundational agents, interactive assistant,
consent policy, knowledge access, cost budgets, product scope and PRD. Source
inspection covered Prisma schema/migrations, authorization context, agent context,
registry/contracts/orchestrator, durable executions, worker dispatch, public
assistant routes, turn runtime/barge-in, agenda/decision services and event bus,
web meeting layout, shared artifact subscriptions and assistant reconciliation.
The installed Next.js use-client guide was read before client changes.

The Express API owns durable data and authorization, Python owns inference/media,
and the web owns presentation. Shared packages contain contracts only. README
foundation claims lag actual implementations: agents, private evidence resolution,
leased transcription and fenced speech already exist. Redis/BullMQ and LangGraph
are roadmap entries, not a usable general queue/orchestrator. Reuse PostgreSQL
execution leases and the existing versioned Python registry instead.

| Issue | Independent plan and gate |
| --- | --- |
| VRT-122 | Start with deterministic, bounded current-state agenda and decision reminders. No transcript, notes-body, audio or model input. Test classification, replay, scope, expiration and origin rejection before delivery. |
| VRT-123 | Reuse authenticated occurrence SSE as invalidation and refetch authoritative recipient-scoped snapshots. Informational reminders only; local dismissal affects only this tab. Test contract validation, cleanup and revocation. |
| VRT-124 | Remain unavailable until an approved proactive processing/publication policy and an eligible agent definition exist. Existing explicit Ask speech must remain unchanged. No fake successful intervention. |
| VRT-125 | Remain unavailable: transcription consent is not keyword consent. No new ledger purpose, microphone subscription, browser speech recognition or cloud listening without approval. |
| VRT-126 | Requires a separate owner-scoped conversation domain, bounded history, deletion fences and private streaming integration. Existing private executions are reusable execution infrastructure, not conversations. Do not relabel them as a completed chat workflow. |

No approval is inferred from membership, source readability or host authority.
Deterministic reminders merely project already structured state; they neither
interpret participant contributions nor invoke an agent. Future AI interpretation
requires separate purpose/provider/audience checks. No autonomous mutation is
authorized by displaying or dismissing a reminder. Private chat must never call
public Ask or publish through LiveKit.

## Authorized reminder scope

Only current in-progress meeting scopes are eligible. Recurring meetings require
an explicit occurrence. Current registered workspace membership and durable meeting
authority are rechecked on each snapshot; admitted-only users and guests are
excluded. Both agenda and decision read policy run under the existing RLS context.
Only source IDs, revisions, dates, structured status and titles are inspected.
Descriptions, notes, transcripts, chat, personal knowledge and audio are excluded.

The detector uses current snapshots instead of processing unreliable deltas.
Replay, reordered notifications and reconnect therefore trigger the same projection.
Source changes/deletion remove old reminders on the next snapshot. An explicit
human creator is required; origin ambiguity fails closed. Suggestions are facts
about `IN_PROGRESS` agenda items and `PROPOSED`/`DEFERRED` decisions, never inferred
consensus, assignments or confirmed decisions. No calibrated confidence is claimed.

## Delivery and lifecycle

```mermaid
sequenceDiagram
  participant W as Web meeting panel
  participant A as Express API
  participant D as PostgreSQL / RLS
  W->>A: Authorized occurrence event subscription
  A-->>W: Identifier-only invalidation
  W->>A: Current suggestion snapshot
  A->>D: Current membership, meeting and source reads
  D-->>A: Bounded structured state
  A->>A: Deterministic classification / relevance / expiration
  A-->>W: Recipient-private informational reminders
  W->>W: Dismiss in this tab only
```

No suggestion content is broadcast. Snapshots are bounded; notifications are
debounced and periodic reconciliation handles missed events, expiration and
permission changes. On any refresh failure the UI removes cached content.
Dismissal is intentionally ephemeral and is not shared or persisted. There is no
accept button because reminders authorize no domain action. Existing agenda and
decision workflows remain the sole mutation/approval surfaces.

## Approval and technical dependencies

Proactive speech, transcript-derived facilitation, keyword processing, real
providers and native development stay disabled/deferred. Existing approved
provider/model/region pins, consent purposes, retention and recovery documents
are unchanged. Production migrations and paid calls are outside this work.
The five requested issues must not be reported complete based on this bounded
reminder implementation. Remaining conversation and media workflows require
implementation and independent acceptance evidence.

## Validation

Baseline JavaScript workspace tests encountered listener/browser-runner failures
in the restricted environment. Initial Python validation failed because the uv
cache was read-only; retry uses `UV_CACHE_DIR=/tmp/vaartiva-uv-cache`. Local Docker
inspection found no running Docker Desktop daemon, so disposable PostgreSQL
validation is unavailable. Exact commands, results and independent acceptance
gaps are in [the implementation report](./proactive-facilitation-report.md).
