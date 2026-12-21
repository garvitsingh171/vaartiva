# Meeting agents, shared speaking floor, delegation, whispers and recovery

## Discovery and independent implementation plan

Inspected the initial clean worktree, root/web AGENTS, repository tree, root and
API/web/worker/collaboration/contracts READMEs, ADRs 0001–0008, PRD/MVP scope,
authorization/RLS, trust boundaries, database/contracts/service authentication,
foundational agents, interactive assistant and proactive facilitation documents,
retention policy, cost budgets and CI. Actual source inspection covered schema and
migration chains, meeting scope/lifecycle, canonical LiveKit identity and token
issuance, track attribution/consent, turn/barge-in/voice permits, specialized
registry/orchestrator/provider adapters, execution leases/poller, private history,
SSE/evidence, meeting participant layout and browser/DB/Python fixtures. Read the
installed Next.js client documentation before client edits.

The API owns authorization/persistence; Python owns bounded inference and media;
web owns presentation. ADR-0003 changes only ADR-0002's package location. Native
restoration/deferral and recovery documents remain intact. Redis/BullMQ/LangGraph
are roadmap descriptions, not installed coordination infrastructure. Existing
PostgreSQL transactions, execution receipts and the single public publisher are
sufficient; no new service, queue, database, framework or dependency is introduced.

| Issue | Plan, reuse and independent validation gate |
| --- | --- |
| VRT-127 | Stable scoped identities, server-pinned definitions and visibility, current-authority roster and host controls; registration concurrency, RLS/private isolation and Chromium acceptance. |
| VRT-128 | Reuse public interaction queue and publisher; persist logical floor generation/lease, enforce voice-control and voice-publication checks; simultaneous claims, crash expiry, stale release, human interruption and existing speech regressions. |
| VRT-129 | Explicit bounded read-only owner grants, capability intersection, audit, expiry/revoke and inference deadline binding; reject voting/approval/external writes, foreign scopes and revoked recovery. |
| VRT-130 | Add explicit whisper destination to existing private messages/executions/SSE; self recipient only, no audio or public fallback; actual HTTP/DB stream isolation plus browser whisper/cancel/evidence tests. |
| VRT-131 | Versioned metadata checkpoints in existing receipts, ownership generations and pinned signed dispatch; bounded restart/reconstruction with original deadlines/attempts; concurrent takeover, stale completion, source/grant deletion and compatibility tests. |

Baseline affected JS suites passed (146 API, 64 web, 17 contract); worker baseline
248 tests passed. The permission review timed out on the first baseline command;
the permitted retry executed the real suites. Tests continue at each phase. No
approval is inferred for real providers, unattended representatives, new private
media, transcript processing or autonomous mutations.

## Identity and visibility

`MeetingAgentInstance` separates a logical identity from human users, versioned
agent definitions, execution receipts, delegation grants and LiveKit participants.
UUIDs are server issued; identity keys bind workspace, meeting, occurrence, pinned
definition/version, visibility and private owner. Concurrent registration reuses
one logical instance. Stopping/re-enabling preserves identity and advances its
revision; stopping fences existing work rather than reviving it on re-enable.

Public roles are **Agenda facilitator** and **Decision facilitator**, version
1.0.0. They adapt existing deterministic structured rules; they are not generic
LLM specialists with newly expanded public knowledge rights. Private knowledge
specialist, decision analyst and background meeting summary reuse Python's
versioned registry/manifest and existing capabilities. Public roles can emit only
fixed agenda/proposed-decision reminders, never private specialized-agent output.

The public roster includes only public logical agents, their pinned definition,
AI label, status, revision and shared transport disclosure. Private specialists,
background jobs, grants, recipients, checkpoints, prompts and conversations never
enter this response. Public registration/control requires a current host/co-host;
private controls require the current owner. Registered durable meeting access is
required; guest and admitted-only access fails closed. Read rights do not authorize
inference or public delivery.

Public logical agents intentionally share the **existing canonical Vaartiva media
publisher**. They do not create extra user records or separate media connections.
The roster explicitly labels shared voice. Executions retain their own instance
IDs; active public interactions map the logical speaker to the existing publisher
session/dispatch/generation. The existing tile remains the verified media identity.
Human attendance counts are unchanged. Private representatives are disclosed only
inside the owner's private surface, never simulated as human attendance.

## Public speaking floor

```mermaid
flowchart TD
  R[Current structured receipt] --> P[Current role, scope, consent, audience and policy]
  P --> Q[Existing bounded public interaction queue]
  Q --> F[PostgreSQL session lock and single active request]
  F --> L[Logical floor generation and short lease]
  L --> C[Existing owner and dispatch checks]
  C --> V[Voice-control fence and audience publication gate]
  V --> M[Canonical LiveKit publisher]
  H[Authorized human activity metadata] --> X[Cancel and fence public work]
  X --> F
  W[Private whisper] --> S[Existing owner-private SSE]
```

No worker-local lock grants public ownership. PostgreSQL serializes claims on the
media session; the existing interaction status reserves one active public turn.
Logical-agent requests additionally persist floor request ID, monotonically
increasing generation and a lease bounded by the dispatch lease and original turn
deadline. Publication checks exact request/instance/floor generation and current
owner/dispatch. Busy checks, partials, segments and voice callbacks reuse these
fences. The floor view also projects active legacy explicit Ask reservations, so
an occupied canonical turn is not reported as free.

Existing explicit Ask/keyword requests take priority over queued proactive work;
structured agent reminders remain the proactive class. FIFO applies within that
class. The existing four-request queue, 90-second original turn deadline,
per-instance 60-second suppression and source-event idempotency bound waiting and
prevent agent loops. New logical agents cannot originate recursive inference.
No claim of arbitrary priority classes or agent-to-agent autonomous speech is made.

The existing consented turn proof is required for structured proactive output:
complete current eligible track coverage, independent processing grants, fresh
capture leases and subsecond human-activity metadata. Unknown/stale metadata
suppresses speech; silence alone grants nothing. Public playback and proactive
purpose consents remain independent. The host never grants participant consent.
Private text takes no public floor. Private audio remains unavailable.

On floor expiry, old active work is cancelled and partial output cleared; a
one-second drain interval precedes replacement. This exceeds the existing
half-second publication permit and short SDK control timeout. A stale logical
release cannot update the replacement publisher's permissions. Worker chunks
still require current API permits and local deadlines. All logical speakers use
one physical publisher; this does not establish independent simultaneous SFU
participants or claim a new exactly-once media guarantee. Network/media failures
retain the established conservative cancellation and lease limits.

## Read-only delegation

`AgentDelegation` binds a server-pinned private instance and owner to the exact
workspace/meeting/occurrence, one allowlisted capability, private audience,
effective time and expiry. Grants last at most one hour; the UI explicitly offers
15 minutes. These are authorization windows, not new retention schedules. Creation
is idempotent and serializes the ten-active-grant limit. Immutable SQL scope guards
and RLS supplement API checks. Revocation is final and audited.

Effective authority is the intersection of the current owner's membership and
meeting rights, definition capabilities, grant, source ACL, existing purpose gates,
output audience and any separate action approval. Supported capabilities are
`knowledge_retrieval`, `structured_analysis` and `draft_summary`, according to the
pinned definition. There is no public representation, unattended attendance,
voting, approval, commitment, moderation, financial action, subdelegation,
external communication or mutation capability. Free-form instructions cannot
create authority. The UI says “AI representative for you (read-only).”

Processing and each saved-answer delivery recheck live instance/grant authority.
Execution deadlines are clamped to grant expiry. Revocation/stop commits execution
and saved-response fences first, in execution-then-message lock order, then sends
best-effort cancellation through the existing signed worker channel. A failed
cancel transport cannot permit late persistence. Membership/session/source and
meeting lifecycle invalidation continue through existing guards. Re-enablement,
recovery or a new session cannot resurrect deleted execution receipts or grants.

## Private whisper routing

`PRIVATE_WHISPER_TEXT` and `PRIVATE_ASSISTANT_TEXT` are explicit allowed destinations
on existing execution/message records. Public text/speech remain separate public
contracts. The server derives the recipient from the authenticated owner and the
conversation; no recipient ID, arbitrary audience or client-provided source list
is accepted. SQL message insertion binds destination, instance and grant to its
execution. Stable message/request IDs prevent duplicate visible delivery.

Whispers reuse private conversations, pre-ranking ACL filtering, specialized agent
execution/output validation, evidence resolution, ordered lifecycle snapshots,
SSE reauthorization, cancellation, identity cleanup and deletion/export behavior.
Private status/output never enters public chat, captions, summaries, activity
payloads, public Ask or LiveKit. A failed private route remains private. No public
fallback, private audio track, local TTS or new voice provider call is introduced.

## Checkpoints and restart recovery

Checkpoint state is a small JSON object in the **existing** `AgentExecution` row:

```json
{"schemaVersion":1,"stage":"INVOKING","generation":1}
```

The row already contains execution UUID, definition/version, workspace/occurrence,
owner/session, source references/fingerprints, original deadline, attempts,
lease token/expiry and result identity. Duplicating them in checkpoint JSON would
create contradictory authority. No raw source copy, prompt copy, executable object,
Python pickle, provider session, credential or unrestricted memory is checkpointed.
SQL and shared/worker validators reject extra keys, invalid types, unsupported
versions, stages and unbound generations.

Boundaries are `ACCEPTED`, `CONTEXT_READY`, `INVOKING`, `RESULT_VALIDATED`,
`COMPLETED` and `TERMINAL`. Updates require the current lease token, ownership
generation, active status and original deadline. Claiming increments generation
atomically with the durable attempt reservation. Terminal state is normalized by a
database trigger. These are bounded stage writes, not token checkpoints.

The existing `agents:process` batch processor is the recovery supervisor. It can
claim queued or expired-lease work with at most two reserved attempts. It rechecks
current session/membership, scope, instance, delegation, agent version, source
ACL/active version/hash, processing availability and destination before inference
and before persistence. Context is reconstructed from eligible sources. Deadline
and attempt budget are never reset. Signed dispatch binds generation, minimal
checkpoint, private destination and instance; the worker rejects inconsistent
metadata. Generation may be less than attempts during an upgrade from legacy
receipts whose earlier attempt predated generation tracking; no extra attempt is
granted. Old callers without checkpoint extensions remain supported.

Private/summary/analysis requests can reconstruct a safe attempt after lease
expiry. Original response/message IDs remain stable; one durable visible result
is committed atomically with the private saved response and audit. Inference is
at least once: an uncertain provider call may consume an attempt or be repeated.
No exactly-once provider or network delivery guarantee is claimed. Public spoken
work never resumes a previous floor or replays partial speech. It is cancelled on
lost authority and requires a new valid request, source eligibility and floor.
There are no autonomous consequential actions to replay. Existing approval and
application idempotency boundaries remain unchanged.

## Retention, deletion and operations

Checkpoint JSON contains only stage/version/generation. Source deletion and
existing workspace-wide invalidation remove execution receipts and checkpoint
state; user/session/conversation/meeting/workspace deletion follows existing
cascades and tombstones. Terminal checkpoints contain no copied sensitive content.
Grant and instance metadata are scoped to their owner/workspace/meeting. Deleting
an instance cancels active public requests before detaching its reference, preserving
existing interaction retention while preventing replay. No fixed-day production
retention period or backup policy is invented.

Development requires API `MULTI_AGENT_ENABLED=true`, non-production and
`ASSISTANT_PROVIDER=mock`. Existing `AGENTS_ENABLED` is separately required for
private inference. Public rules additionally need existing facilitation/reminder
switches, worker facilitation/assistant availability, policy/host enablement,
independent roster consent and fresh turn proof. All defaults remain off; production
multi-agent activation is rejected. Existing model/provider/region pins remain.

Apply additive migrations via the reviewed deployment procedure; rebuild Prisma.
For compatible rollout, deploy the worker that accepts optional recovery metadata
before the API starts sending it. Older API executions continue under existing
attempt limits; the new worker accepts legacy reserved-attempt metadata. Do not
reset a shared database or rewrite applied migrations.

Run `bun run --cwd apps/api agents:process --batch=10` through existing scheduled
operations. The restricted maintenance identity discovers IDs only; the API
reconstructs the owner's current authorization. After worker failure, inspect
metadata status/attempts/deadline, restart the existing worker, and run the existing
processor. Do not manually reset attempts/deadlines, restore deleted receipts,
unrevoke grants or replay public audio. Unsupported/corrupt checkpoint state fails
closed; an authorized fresh request is the recovery path. Cancel unavailable
transport is logged by execution ID only.

New business routes live under `/meetings/:meetingId/agents`: public roster and
registration; `/instances/:instanceId` control and `/speech` requests; private
`/delegations` list/create/revoke; `/floor?sessionId=...` metadata inspection. Floor
inspection is on demand, not a new polling loop. Roster reconciliation runs every
five seconds and clears on error/focus/offline/navigation. Existing private SSE
performs recipient validation and renewal. All mutations retain same-origin checks,
no-store responses, bounded inputs and existing rate limiting.

Observability reuses audit/usage/cancellation metrics plus metadata-only delegation
denial/cancel events. No raw whisper, private question, transcript, audio, credential
or model context is logged. Public structured rules make zero model calls; ordinary
private requests retain their existing separate budgets. Limits and local concurrency
tests are not production capacity or acoustic-quality evidence.

See [the independent implementation report](./multi-agent-coordination-report.md)
for commands, acceptance checklists, review findings and operational limitations.
