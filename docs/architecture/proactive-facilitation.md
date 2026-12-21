# Proactive facilitation and private assistant

The API owns authorization, durable suggestions, conversations and consent. Python
uses the existing versioned agent registry and media runtime. Web delivery uses the
existing meeting layout and occurrence subscriptions. ADR-0001's native deferral,
ADR-0003's package ownership and ADR-0008's provider restrictions remain in force.
The owner approved the two purpose implementations for **synthetic local tests
only**. This does not authorize real audio, transcript interpretation or providers.

## Discovery and implementation plan

Inspected root/web AGENTS; root, API, web, contracts, collaboration and worker
READMEs; ADRs 0001–0008; PRD/MVP scope; system context, critical flows, authorization,
RLS, trust boundaries, consent, knowledge access, retention, threat model, cost
budgets and CI. Inspected Prisma/migrations, authorization context, track attribution,
consent functions, public Ask, evidence resolution, agent registry/orchestrator,
execution leases, LiveKit dispatch, speech/barge-in, agenda/decision services,
occurrence SSE, web meeting layout and recovery fixtures. Existing implementation
is ahead of some foundation descriptions in the root README. PostgreSQL execution
leases are usable infrastructure; roadmap Redis/BullMQ/LangGraph entries are not
an installed general orchestrator. The installed Next.js client guide was read.

| Issue | Implementation and independent gate |
| --- | --- |
| VRT-122 | Deterministic structured facts, strict shared contract, revision identity, bounded priority, cooldown and expiry; unit and database source-isolation tests. |
| VRT-123 | Durable recipient lifecycle, authenticated snapshots plus existing occurrence invalidation, responsive web tab; browser isolation, reconnection and accessibility tests. |
| VRT-124 | Host settings, independent roster purpose grants, current source and turn proof, existing fenced speech; SQL and Python mock cancellation tests. |
| VRT-125 | Separate revision-checked ledger purpose, bounded configured phrase fixtures, current human track, explicit destination and shared cooldown; HTTP and database tests. No live listener. |
| VRT-126 | Owner-only conversation domain, bounded private context, existing specialized executions, private lifecycle SSE and deletion fencing; database, signed Python mock transport and browser tests. |

## Sources and suggestion lifecycle

Only human-owned current `IN_PROGRESS` agenda items and unarchived
`PROPOSED`/`DEFERRED` decisions are inspected. No transcript, note bodies, chat,
private documents or model interpretations enter detection. Existing write paths
require human membership; future agent mutations must supply durable provenance
before being admitted. Ambiguous origin fails closed. Proposed decisions remain
unconfirmed. No inferred consensus, owner assignment or confidence score exists.

At most 100 source records yield four candidates, two per category. Source revision
and timestamp identify current state; duplicate/reordered invalidations refetch the
same state. Defaults: two-second settling, 15-minute source lifetime, one new
receipt per recipient/meeting per 30 seconds, category cooldown 60 seconds, 40/hour.
Validated operator settings may only tighten those bounds. Public proactive checks
reserve a five-second sampling slot and enforce a separate 60-second speech cooldown.

`AVAILABLE` receipts transition to `ACCEPTED`, `DISMISSED`, `EXPIRED` or
`INVALIDATED`. “Mark reviewed” records informational acknowledgement only. It
cannot approve a decision, assign work or invoke a tool. Each recipient has separate
receipts. API mutations recheck current source state under a source lock, current
permissions, status and expiry. Guest/admitted-only users cannot access this domain.

```mermaid
sequenceDiagram
  participant W as Web
  participant A as API
  participant D as PostgreSQL / RLS
  participant P as Existing Python runtime
  W->>A: Authenticated occurrence subscription
  A-->>W: Identifier-only invalidation
  W->>A: Fetch current recipient snapshot
  A->>D: Recheck membership, meeting, source and budget
  D-->>A: Durable recipient receipts
  A-->>W: Bounded validated snapshot
  W->>A: Acknowledge or dismiss own receipt
  A->>D: Recheck and compare-and-set
  P->>A: Existing assistant tick
  A->>D: Consent, source, turn, cooldown and publication checks
  A-->>P: Eligible fixed structured text or no work
```

Suggestion content is never broadcast. Existing occurrence SSE invalidates the
client cache, debounced refetch plus five-second polling covers missed events and
expiry. Errors, offline/focus transitions and navigation remove stale content;
request epochs, aborts and cleanup fence late responses.

## Controlled spoken facilitation

`FACILITATION_ENABLED=false` by default in both API and worker. Enabling it is
rejected in production and requires the local mock provider. Host flags and both
policy flags also default false. Everyone in the eligible roster must independently
grant `PROACTIVE_FACILITATION`; existing `AI_SPEECH` playback consent still applies.
Guests conservatively suppress proactive speech. Host enablement grants no consent.

Fixed concise text states only that an agenda item or proposed/deferred decision
needs review. Private titles or evidence are never spoken. Structured facts need no
LLM. Delivery reuses existing dispatch, queue, generation, lease, text/segment,
voice-permit, cancellation, TTS and no-response controls. Explicit requests take
priority. Source change, revoke, disable, human activity, termination and stale
ownership fence further publication. Sidebar receipts remain the independent text
fallback; audio failure is never reported as delivered speech.

Silence is necessary but insufficient. A short independent-purpose metadata lease
allows the **existing already-authorized capture worker** to report SFU human
speaker state. It creates no new subscriptions. The API requires complete current
unmuted track coverage, current capture epochs, live transcription leases and
separate processing grants; stale/partial/unknown metadata returns zero turn time.
The worker checks that proof again before chunks, while API voice permits remain
authoritative. Without independently approved capture, proactive speech stays
suppressed. No new transcription purpose is inferred from this feature.

## Keyword activation

`KEYWORD_ACTIVATION` uses the existing immutable consent ledger and exact revision
CAS. Policy changes invalidate old grants. A policy-versioned subset of the three
synthetic phrases (`hey vaartiva`, `हे वार्तिवा`, `हे वार्टीवा`) may be configured;
phrase changes require a new policy version. Notice and configured phrases are
visible in controls. A finalized fixture must start with a phrase plus a separator
and bounded question; incidental mentions, partials and agent origin fail closed.

The synthetic-only endpoint requires own fresh attributed unmuted microphone track,
current connection, exact consent sequence and capture timestamp. No audio is read,
no microphone listener is installed, and no accent/noise accuracy claim is made.
Public/private destination is explicit, private conversation ownership is checked,
and both destinations share a transactional ten-second per-participant cooldown.
Request IDs are idempotent and cannot change destination or payload. Withdrawal
invalidates pending work and late output. There is no fallback from private to public.

## Private conversations

A separate owner-scoped conversation/message domain is protected by forced RLS;
host/admin status cannot read another owner's conversation. Scope is an authorized
meeting/occurrence in the workspace. Ten active conversations per owner/workspace,
20 messages per conversation, one active response, 20 requests/day and bounded
SSE/read/control rates limit resource use. UUID retries bind to question, agent and
activation metadata. Deletion leaves a creation-ID tombstone and purges messages
and execution receipts atomically; late results cannot recreate them.

Knowledge specialist and decision analyst reuse the existing registry, signed
API-to-worker transport, output validators and evidence resolver. Retrieval applies
ACLs before ranking across permitted personal, organization and current meeting
documents. Transcripts, live notes and background memory are excluded. Only the
last three authored questions enter a bounded untrusted context window. Generated
answers are never silently reused as current evidence. Each answer revalidates
current ACL/version/run/text hash before delivery. Source changes conservatively
invalidate derived responses; questions remain owned history. Logout cancels
session-bound execution; history can be read in a new valid owner session.

Private SSE sends validated lifecycle snapshots, not unvalidated token fragments.
It renews after 55 seconds, reauthorizes while idle and active, and stops with an
unavailable frame on revocation. The separate composer, stream, evidence state and
cancellation controls never call public Ask or LiveKit. Identity changes and queued
stale events clear client state. Account closure purges history; workspace/meeting
foreign-key cascades propagate deletion. Privacy exports contain only the owner's
authored questions under the existing export lease; saved generated answers are
excluded because they require live source authorization. No new retention duration
is invented. Explicit deletion removes content; tombstones contain no question text.

## Operation and contracts

Apply the additive migrations through the existing reviewed deployment procedure;
never reset existing data or rewrite applied migrations. No production migration
has been run. Start the existing `agents:process` poller for private queued work,
with the existing worker service authentication and local mock agent settings.
No new broker, service, dependency or client secret is required.

- API: `FACILITATOR_REMINDERS_ENABLED`, `FACILITATION_ENABLED`, existing
  `AGENTS_ENABLED` and `ASSISTANT_PROVIDER=mock` for explicit local tests.
- Worker: `FACILITATION_ENABLED`, existing agent/assistant/capture mock switches.
- Optional API bounds: `FACILITATOR_SETTLE_MS`, `FACILITATOR_LIFETIME_SECONDS`,
  `FACILITATOR_COOLDOWN_SECONDS`, `FACILITATOR_CATEGORY_COOLDOWN_SECONDS`,
  `FACILITATOR_HOURLY_LIMIT`; see `.env.example`.
- Public contracts: facilitator GET/action, consent GET/PUT/POST, synthetic keyword
  POST, workspace private conversations/messages/cancel/delete/events.
- Internal contracts: optional capture metadata lease, authenticated turn observation,
  optional assistant silence-proof duration and deterministic structured text.

Metrics/audits contain categories, outcomes, IDs, counters and usage only. Existing
agent/provider/cancellation metrics and new turn-observation counters track outcomes.
No raw question, prompt, audio, transcript or source body is logged. Pure projection
benchmarks measure only local deterministic CPU work, not SFU or production load.

Real listening, transcript-derived facilitation/publication, production providers,
paid tests, production migrations and native apps require separate approval.
See [validation and independent acceptance report](./proactive-facilitation-report.md).
