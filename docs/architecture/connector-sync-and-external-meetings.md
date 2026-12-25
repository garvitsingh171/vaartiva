# Connector synchronization and external meetings — VRT-150–154

## Discovery and implementation plan

Baseline: clean merged main `25397a6`, including VRT-135–149. Root/web AGENTS,
root/API/worker READMEs, product/MVP scope, accepted ADRs, system/trust boundaries,
authorization/RLS, connector/approval/execution/productivity architecture, consent,
retention and knowledge documents were inspected alongside actual registry, OAuth,
credential, dispatcher, knowledge/scanner/evidence, audit, media and web code.
Historical diagrams still label several implemented features as planned; current
runtime code and focused operating contracts govern this change, without rewriting ADRs.

`TURBO_FORCE=true bun run check` passed before implementation, executing formatting,
architecture, lint, typecheck, tests and builds without cache. VRT-135–149 foundations
are implemented and locally operational with mocks, production disabled. Real external
audience/transfer policy, revoked-snapshot retention, new external consent mapping and
live media activation remain approval-blocked. Connector webhooks/sync cursors/external
meeting adapters are missing. Native delivery remains deferred.

1. **VRT-150:** provider-specific raw-body GitHub/Slack verification; durable minimized
   inbox; selected resource scopes; leased/fenced bounded processing; encrypted opaque
   Calendar incremental cursors and bounded GitHub issue metadata refresh; atomic
   metadata/cursor commits, revocation, invalidation, safe replay and tombstones.
2. **VRT-151:** extend existing settings with backend-derived health/sync status,
   bounded owner-private filtered history/details and separately authorized redacted
   audit records. No second action-history store or settings system.
3. **VRT-152:** versioned external meeting capabilities on the existing connector
   registry, distinct provider/space/occurrence/artifact/participant identities,
   explicit import source contracts and fail-closed consent policy. Synthetic session
   lifecycle is metadata-only; no LiveKit bridge or provider media session.
4. **VRT-153:** separate Google Meet OAuth; explicitly selected space and completed
   conference records; transcript/recording metadata; reviewed synthetic transcript
   imports through the existing private knowledge pipeline and provenance. Real audio,
   transcripts, raw recordings and unapproved new retention remain blocked.
5. **VRT-154:** dated official RTMS research, proposed ADR, server approval diagnostics
   and deterministic metadata session validation. No RTMS network/media implementation.
6. **System gate:** focused tests after each phase, isolated PostgreSQL/storage/worker,
   browser/axe, contracts, root checks, Python regressions and confidentiality suite.
   Report observed results, real-provider limitations and pending approvals separately.

Business persistence stays in `apps/api`; UI in `apps/web`; shared contracts contain no
Prisma/runtime secrets. PostgreSQL leases and the existing bounded processor conventions
are reused; no Redis/BullMQ service, new microservice, duplicate OAuth/approval/ingestion
pipeline, real subscription/account, production migration or deployment is introduced.

## Authorization and safety boundaries

Authenticated events can wake only an explicitly authorized connection/resource scope.
Webhook bodies are minimized before persistence; verification secrets and cursor values
never appear in browser/audit/log output. Provider discovery/access is checked again by
workers. Events do not approve mutations, agent actions, media or artifact imports.
Cursor advancement and projection persistence commit together. Invalid tokens require
bounded resynchronization of the same scope, never account-wide scanning.

External discovery, artifact availability, consent/purpose, destination, import approval,
processing and publication are separate gates. Google sign-in/Calendar/Drive consent
does not grant Meet processing authority. Synthetic fixtures are explicitly disclosed;
real imports and RTMS cannot be activated with a client Boolean or webhook.

Further architecture, official references, operational instructions and measured acceptance
results are completed with the implementation report.

## Verified webhook and synchronization design

```mermaid
flowchart LR
 P[GitHub or Slack] --> V[Raw bytes / provider signature / bounded envelope]
 V --> B[Explicit selected connection and resource binding]
 B --> I[(Minimized durable inbox and uniqueness)]
 I --> W[API-owned bounded processor]
 W --> A[Current owner and authorization revision]
 A --> R[Selected provider metadata read]
 R --> T[Atomic metadata + encrypted cursor commit]
 T --> S[Private status and audit]
```

GitHub verifies SHA-256 HMAC over raw JSON bytes with constant-time comparison. Its
normal delivery identifier has no signed timestamp; this implementation claims no
GitHub timestamp expiry or protection against changing unsigned headers on a captured
valid body. Replays are bounded/deduplicated per scope and cannot authorize mutations.
Slack verifies its versioned timestamp/body signature with a five-minute window;
endpoint verification challenges are handled separately after verification and binding.
See [GitHub verification](https://docs.github.com/en/webhooks/using-webhooks/validating-webhook-deliveries)
and [Slack verification](https://docs.slack.dev/authentication/verifying-requests-from-slack/).

Raw JSON routes mount before Express JSON parsing, reject compression and bodies above
64 KiB, and never log bodies. Only supported issue-change, installation removal/suspension
and Slack app-uninstall events are normalized. Scope creation independently rechecks
repository/installation, owned calendar or current Slack team. The opaque endpoint scope
ID is a routing reference, not a credential. Provider account/resource identity and
simulation mode must match. No arbitrary tenant/owner from a webhook is trusted.
Accepted events receive 202 only after the database inbox/audit commit. Exact duplicates
return the existing receipt; changed bodies under the same ID are conflicts. Slack logical
IDs are distinct from GitHub delivery IDs. Inbox records contain normalized operation/ID,
body hash, timestamps and status, never third-party bodies or verification secrets.

Inbox delivery/operation identities and sync cycles are separate. PostgreSQL serializes
scope-bound enqueue and transactional inbox processing. Provider revocation uses the
existing connection status/authorization revision and clears credentials, queued actions,
import access and pending synchronization. No external mutation/agent action is dispatched
from inbound events. Supported inbox processing is local/atomic; provider reads occur in
the separate sync worker with leases, deadlines, generation fencing and bounded retries.

Calendar sync uses an explicitly selected owned calendar and the existing Calendar grant.
The API persists only event ID, etag/revision, modification time and deletion metadata,
not titles, descriptions, attendees or bodies. Opaque tokens are sealed with the existing
credential store and scope/connection/revision AAD. Every page reuses the current base token;
page commits atomically persist metadata and next-page token. Final pages store next sync
token. 410 invalidates the cursor and requires explicit bounded resynchronization of the
same calendar. No account-wide fallback exists.
[Calendar incremental synchronization](https://developers.google.com/workspace/calendar/api/guides/sync).

GitHub performs a bounded selected-repository metadata refresh (not a provider delta-token
claim), ordered by creation. Page numbers are documented client pagination; opaque tokens
are never parsed. Ten pages, 100 records/page and 1,000 metadata identities/scope bound
work. A failed/partial page cannot advance its cursor. Full refresh marks unseen metadata
as deleted; newer revisions are not overwritten by older data. Local erasure markers are
never cleared by replay. This mirror is advisory metadata, not authoritative issue content,
knowledge ingestion or a lossless provider history. Concurrent remote page changes still
require future provider-specific reconciliation for stronger completeness guarantees.

Wake-up requests preserve an active page cycle; successful completion schedules another
cycle when a newer request arrived. Provider calls hold no workspace transaction lock.
Final commits recheck scope/connection/lease/generation. Revocation clears leases. Retry
backoff honors provider retry hints up to one hour, with 30 total attempts per ten-page cycle; failed cycles require explicit
resynchronization. Expired inbox entries are terminal. The 24-hour inbox timestamp is an
execution deadline, not a newly approved physical retention/deletion schedule. Total inbox
capacity is 1,000 records per scope; exhaustion is an operator intervention state rather
than silently deleting replay evidence or protected audit records.

## Settings, history and audit

The existing settings page now includes connection health, bounded resource authorization,
sync status/manual requests, filtered/paginated action history, current-source detail
redaction and audit navigation. HTTP authority stays owner-private even for administrators.
History uses existing proposals/executions and a stable created-at/ID keyset with query-bound
cursors; it does not copy action payloads into another store. Filters cover connector,
approval/execution state and UTC dates. Source-unavailable items retain safe status metadata
but redact payload/result references. Exact review and reconciliation remain the existing UI;
ambiguous delivery has no ordinary resend control.

Ordinary audit rows expose own connector action/time with target IDs removed. Privileged
security detail requires OWNER/ADMIN and still returns only that principal's connector
records, not other users' private action bodies. Existing global system denial evidence
records webhook failures without a claimed user/workspace; it is not exposed as another
user's private audit feed. Web polling refetches authority on visible pages; provider HTML
is never rendered. Long external IDs wrap within responsive controls.

## Google Meet metadata and synthetic imports

The adapter registers on the existing connector registry at version 1.0.0. OAuth uses the
existing attempt/state/PKCE/encrypted-token lifecycle with a separate Google Meet client,
`meetings.space.readonly`, `openid`, `email`. No Calendar/Drive/Gmail/sign-in grants are
broadened. Discovery requires an explicit `spaces/...` resource and checks provider access;
completed `conferenceRecords/...` preserve occurrence identity. There is no unrestricted
account-wide meeting list, automatic native meeting creation or name-based participant map.

Transcript and recording metadata paginate independently. Recordings are reported unsupported
by the document pipeline; pending/missing artifacts remain ineligible. Provider-generated
text entries can differ from an edited Docs transcript, expire after 30 days, and do not
prove the corresponding Drive artifact still exists. Real raw Drive artifact download would
require separately approved restricted scopes; none is requested here. A Meet metadata grant
is not permission to process participant content.
[Meet authorization](https://developers.google.com/workspace/meet/api/guides/authenticate-authorize),
[artifact behavior](https://developers.google.com/workspace/meet/api/guides/artifacts),
[completed conference filtering](https://developers.google.com/workspace/meet/api/reference/rest/v2/conferenceRecords/list),
[transcript entry endpoint](https://developers.google.com/workspace/meet/api/reference/rest/v2/conferenceRecords.transcripts.entries/list).

```mermaid
sequenceDiagram
 participant U as Human owner
 participant A as Trusted API
 participant P as Meet adapter
 participant Q as Existing proposal and action queue
 participant K as Existing private knowledge pipeline
 U->>A: Select explicit space, occurrence, artifact and private scope
 A->>P: Check separate connection and eligible completed source
 A->>A: Require synthetic-only policy and bounded text
 A->>Q: Store exact body, digest, provenance and source reference
 A-->>U: Full immutable import preview
 U->>Q: Approve exact digest
 Q->>P: Revalidate current source and content digest
 Q->>K: Shared private snapshot upload and quarantine
 K->>K: Existing scan, extraction, chunks and evidence eligibility
 K-->>U: Separate processing status; indexing independently gated
```

Synthetic imports require `EXTERNAL_MEET_SYNTHETIC_IMPORTS_ENABLED` and the fixed explicit
`synthetic-external-import-v1` reference. The payload pins text hash/space/occurrence/artifact/
scope; changed source text fails before upload. Real adapter text retrieval and real import
are blocked independently. No real consent mapping or transcript-purpose approval is
fabricated. Current connected resource checks are repeated before reads and final commits.

Imports reuse Drive's existing private snapshot handoff; neither a second knowledge pipeline
nor direct transcript/vector insertion exists. The provenance table now records provider,
space/occurrence/artifact/type, connection owner/auth revision, policy reference, content
revision and existing document/version linkage. Same artifact/revision/scope deduplicates;
new approved revisions become distinct snapshots. Normal local deletion removes proposals/
receipts; retained import identity prevents stale recovery recreating a deleted snapshot.
Connection revocation immediately hides imported knowledge and cancels/fences processing.
No new retention period, public derivative, external embedding activation, STT or LLM request
is authorized. Provider-side removal is checked on selection/execution, not continuously
monitored; real artifact retention/withdrawal semantics remain blocked pending approval.

## Operator configuration and recovery

All new flags default false in API `.env.example`; production activation is refused.
For synthetic local workflows configure existing connector/credential/action flags,
`CONNECTOR_PROVIDER_MODE=mock`, `CONNECTOR_SYNC_ENABLED`, `CONNECTOR_WEBHOOKS_ENABLED`,
a separately generated `CONNECTOR_WEBHOOK_MOCK_SECRET` (at least 32 characters),
`EXTERNAL_MEETINGS_ENABLED` and explicitly enabled synthetic imports. Existing private
Moto/scanner/knowledge worker configuration is required to process an import.

`bun run --cwd apps/api connectors:process --batch=10` uses existing restricted runtime
and privacy identities, a bounded batch 1–50 and current registered sessions. The privacy
selector returns IDs only; it cannot read business tables. The same bounded processor may
be invoked from authenticated owner controls. Webhook request handlers never synchronize
or invoke AI. No new automatic scheduler/service or production endpoint exposure is supplied.

Future real webhook registration requires independent owner approval, reviewed endpoint
exposure, actual HTTPS origin, provider secret configuration and subscriptions. GitHub
currently uses explicit scope-addressed inbox routes; a shared app endpoint fan-out across
multiple installations/owners is not implemented. Do not register one unreviewed endpoint
and assume it manages every connection. Slack setup needs a real app signing secret and
verified selected team/lifecycle subscription. Other providers' webhook protocols remain
unsupported. Calendar push channel registration is not implemented or fabricated.

For future Meet metadata access, approve the exact client/scopes, verify Workspace account/
admin/edition eligibility, configure `GOOGLE_MEET_CLIENT_ID/SECRET` and the existing exact
workspace provider callback pattern. No arbitrary redirect or real client ID is invented.
Real reads also need existing operator/live-read authorization. Real transcript/recording
processing remains blocked even with those settings. `ZOOM_RTMS_ENABLED` is diagnostic only;
see the [feasibility record](./zoom-rtms-feasibility.md) and proposed ADR-0009.

On outage inspect sanitized connection/scope/job IDs, current authorization revision, lease/
generation, error classification and processing state. Never log bodies, recipients, secrets
or tokens. Retry transient reads within budgets. Use explicit same-scope resync after token
invalidation; never clear dispatch markers or approved payloads. Preserve inbox uniqueness,
audit and import tombstones during maintenance. No automatic deletion/retention reset or
blind replay of consequential actions is permitted.
