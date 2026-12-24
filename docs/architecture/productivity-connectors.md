# Productivity connectors — VRT-145–149

## Discovery and phased plan

Baseline is clean merged main `6c8368f` (VRT-135–144). Inspected root/web AGENTS,
root/API/worker READMEs, ADR-0001/0002/0003/0007/0008, connector and execution guides,
actual Prisma/RLS/connection/credential/proposal/queue/handler code, knowledge upload,
scanner/extractor/processor/publication/evidence/retention, notes history, task and
agent contracts, private scope/policy, web proxy/settings and CI/evaluation fixtures.
The API owns persistence and authorization; web remains in apps/web, Python performs
existing scoped extraction; native is deferred. No new service/queue/OAuth store.

Existing foundation is implemented but disabled by default: server-only sealed
credentials, state/session/provider-bound attempts, exact immutable approvals,
transactional PostgreSQL queue and leased/fenced dispatch. Internal tasks and
GitHub/Calendar adapters are present and tested with mocks. Real production providers
remain disabled. New connector capabilities, human-selected source proposals,
external provenance and five provider adapters are missing. Existing proposals assume
an agent execution; notes, tasks and explicit file imports need genuine human source
references rather than fabricated agent jobs.

1. Verify baseline typecheck/tests and provider documentation. Reuse the integration
   module and approval/queue entry points, add bounded source variants with current
   access/revision checks and forward migration guards. Preserve old source semantics.
2. Notion: OAuth, selected page discovery, single-request child-page creation from a
   pinned notes checkpoint; bounded text/headings/lists conversion, no overwrite or
   multi-step append. Unknown outcomes never recreate.
3. Drive: separate drive.file OAuth, server-mediated picker for already app-authorized
   files (no browser token), explicit private-scope snapshot import via existing upload,
   quarantine/scanning/extraction/indexing/evidence pipeline. Pin source version/hash,
   suppress duplicates, preserve provenance and deletion. No broad file discovery,
   shortcut/shared-drive traversal or automatic synchronization.
4. Slack: bot OAuth, member public-channel discovery only, exact pinned eligible
   summary or task notification; literal plain text, no mentions/unfurls/DM/private
   expansion; no resend after uncertain delivery.
5. Jira Cloud: 3LO, authoritative accessible sites, projects/types/create metadata,
   minimal supported fields validated against dynamic requirements; no self-managed
   URLs, fabricated custom fields or guessed assignee IDs. Exact ADF and verified issue.
6. Gmail: separate compose OAuth and verified account identity; reviewed To/CC/BCC,
   plain-text subject/body serialized with existing Nodemailer MIME library. Only
   drafts.create and verification of the returned draft ID, never send endpoints,
   inbox search or additional scopes for reconciliation.
7. Integrate shared UI/OpenAPI/status/audit and tests after each phase. Run restricted
   PostgreSQL, local storage/worker, browser/axe, root gates, regression and expanded
   confidentiality suite. Record actual results and provider limitations.

Policy decisions: current source read/publication permission is necessary but does
not prove an external destination audience. Live external publication stays blocked
until an independently approved audience/transfer policy exists. Likewise no live
Drive import is activated while externally revoked snapshot retention is undefined.
Synthetic fixture flows exercise these boundaries without expanding production
permissions. Real app registration/accounts/scopes/mutations/deployments require
separate approval and are not authorized by this implementation. No production or
shared database reset/migration is performed.

## Shared runtime and source model

```mermaid
flowchart LR
  U[Registered owner] --> C[Existing encrypted connection and OAuth attempts]
  C --> R[Provider-authorized resource picker]
  U --> S[Current notes checkpoint / summary / task / Drive file]
  R --> P[Immutable source-bound proposal and digest]
  S --> P
  P --> H[Existing universal human approval]
  H --> Q[Existing PostgreSQL action queue]
  Q --> G[Fresh source / connection / scope / destination validation]
  G --> A[Allowlisted adapter]
  A --> V[Verified receipt or reconciliation required]
  A --> I[Existing private knowledge upload]
  I --> X[Quarantine / scanner / extractor / chunks]
  X --> E[Current ACL / evidence / optional embeddings]
```

`PRODUCTIVITY_CONNECTORS_ENABLED` and the existing connector/execution flags default
off. Definitions, source proposals and adapters live in the existing API integration
module. OAuth attempts, state, verifier encryption, credential AAD, refresh leases,
revocation CAS, approval audits and the dispatcher are shared with VRT-135–144.
`ProductivityOAuth` is the provider-protocol adapter for these five providers, not
another OAuth store, authorization service or queue. Provider REST requests use the
same bounded transport, deadlines, fixed origins, redirect refusal and error mapping.

A proposal can now bind a real human-selected domain source instead of requiring a
fabricated agent execution. The existing `executionId` FK remains for old agent
proposals; new `source` references carry kind, ID and pinned revision/digest. Human
sources use `agentId=human`, and still require the same immutable envelope/digest,
owner approval/audit and transactional enqueue. SQL and API gates distinguish these
variants. Notes require retained checkpoints, current generation and host/co-host
access; tasks require current management permission/revision; summaries require a
completed private `meeting-summary` execution, current agent authority and publication
permission for every evidence source. No fresh generation occurs after approval.
Summary text retains its draft label, unresolved questions and limitations alongside
discussion, proposed decisions and suggested actions; those qualifications are never
silently dropped during export.

The provider payload is constructed from the stored source, not mutable browser
content. Source access, revision, destination identity, connection authorization
revision, scope, feature flags and approval integrity are rechecked before dispatch.
Changed source material requires a new review; unsupported combinations fail closed.
The UI shows full approval-relevant content with safe React text, explicit destinations,
To/CC/BCC and source limits. No raw provider HTML is rendered. Source deletion removes
its proposals and uses existing execution result erasure/fencing. The new source SQL
predicate is also used for private history/result disclosure and final dispatch.

### External audience policy

Current `knowledge.publish` authority does not establish the audience of an arbitrary
Notion page, Slack channel, Jira project or external mailbox. Human approval alone
does not create that missing policy. Consequently **live new-provider publication
and Drive import are rejected by the service and handler**, even when general live
transport flags are enabled. A concrete external audience/transfer policy and Drive
revoked-source snapshot retention policy need separate project-owner approval before
activation. Synthetic fixtures exercise complete flows without granting real transfer
rights. No provider accounts/apps or production policies were changed here.

Existing transcript-provenance exclusions remain in force for summary sources.
Private assistant conversations and arbitrary agent output are not selectable. Notes
are existing shared meeting artifacts, restricted to a retained host-reviewed checkpoint;
no raw transcript import/publication capability is added. `source-options` lists the
latest 20 eligible records, never silently selecting another source.

## VRT-145 — Notion

Notion public OAuth uses single-use provider/session/workspace-bound state and the
existing sealed credential lifecycle. The app must be configured with read-content
and insert-content capabilities; it does not acquire access to all workspace pages.
Search lists only accessible, unarchived pages, with bounded cursors. Target retrieval
rechecks page identity/archive state and uses only fixed Notion API paths. Workspace
identity is separate from the selected parent page.

`notes.publish@1.0.0` creates **one new child page** under an explicitly selected parent.
It never overwrites, appends to or deletes an existing page. The exact checkpoint
content is converted to paragraphs, headings 1–3 and numbered/bulleted lists. Other
formatting/links/citations remain literal text; no external content is fetched and
no text is silently truncated. Maximum source content is 12,000 characters, 90 lines/
blocks and 2,000 characters per block, further bounded by the existing 16 KiB input
contract. Unsupported sizes return validation, not partial publication.

The request includes all child content in one page creation call. The result requires
a verified parent, title, safe Notion URL and matching retrieved block content. A
lost create response or failed verification stays reconciliation-required; no second
page is created. No undocumented Notion idempotency guarantee is claimed. API version
is pinned to **2026-12-01**, reviewed in the official docs. No multi-step append workflow
is introduced, eliminating partial append retries without hiding uncertain outcomes.

## VRT-146 — Google Drive

Drive has its own OAuth client and exactly `drive.file`. It does not reuse Google
sign-in, Calendar consent or Gmail credentials. The picker is an API-mediated list of
files **already authorized for this app**, using fixed Drive API metadata calls and
server-only tokens. This preserves the credential policy and does not embed Google
Picker JavaScript requiring an access token in the browser. It cannot browse the
entire user's Drive or bootstrap new per-file grants. A future Google Picker grant
would require a separate architecture decision; broader Drive scopes are not requested.

The owner selects one file and an owner-private knowledge scope, then separately
reviews/approves its import. Server metadata independently verifies ID/name, MIME,
size, version, modified time, download permission and target scope. Only plain UTF-8
text, Markdown, PDF, DOCX and Google Docs exported as plain text are supported. Folders,
shortcuts, shared-drive resources, unsupported types and downloads over 20 MiB are
rejected; Google-native exports are bounded to 10 MiB. No folder traversal, automatic
bulk import or continuous synchronization exists. Before/after metadata checks bind
acquisition to the selected revision; this is not a claim of provider-atomic export.

A unique `(connection, file, source revision, private scope)` identity suppresses
concurrent/replayed imports. Each intentionally approved revision is a distinct local
snapshot document with an ordinary version in the existing versioned knowledge domain;
the implementation does not silently replace another approved snapshot. Provenance
records source connection, authorization revision, original name/type, external ID/
revision, scope, import time and local document. Bytes receive the normal SHA-256,
quota, immutable staging/verified storage, quarantine and ingestion handoff.

The **existing** knowledge worker performs scanning/extraction/normalization/chunking,
publication and evidence resolution. Unscanned/rejected content never becomes AI
retrieval data. The action receipt says upload/import was handed off, not that scanning
or indexing succeeded. The UI separately polls knowledge processing and scan states.
Clean processed chunks support authorized evidence; vector indexing remains subject
to the existing approved embedding configuration. No new embeddings/provider activation
or parallel vector path is added.

Imported snapshots remain owner-private and are not automatically published/shared.
Connection revocation immediately denies local document/version/chunk/evidence access
through the existing knowledge access/RLS predicates and cancels pending processing.
Worker publication checks revocation again after extraction. Standard local document
deletion, existing retention holds, object/chunk cleanup and derivative invalidation
remain authoritative. No new physical retention period is invented. Provider-side
permission changes are rechecked for imports, not continuously monitored; live imports
remain disabled until that snapshot/revoked-source retention policy is approved.

## VRT-147 — Slack

Slack bot OAuth requests exactly `channels:read` and `chat:write`, pins team/bot identity
and supports token rotation through the shared leased refresh flow. No human identity
impersonation, history scope, private channel, DM, shared/cross-workspace channel,
automatic join or `chat:write.public` is enabled. Only unarchived public channels where
the bot is already a member appear as destinations; current team/channel rights are
rechecked before each write.

`summary.publish` uses a pinned eligible `meeting-summary` output. `actions.notify`
uses an existing authorized task, including only an actually confirmed assignee/due
date; missing values explicitly remain unassigned/no due date. Full content and channel
are reviewed. Plain text, `mrkdwn=false`, `parse=none`, disabled link names and disabled
link/media unfurls prevent silent mention/preview behavior. Slack control markup and
mass-mention spellings are rejected. Threads and bulk notification are unsupported.

Success verifies returned channel, text, bot identity and timestamp. A timeout or
lost response is never resent. No history permission is added solely for reconciliation;
unknown delivery remains unknown and requires separately authorized manual inspection.

## VRT-148 — Jira Cloud

Jira Cloud 3LO is the supported deployment; Data Center/self-managed URLs are deferred.
Scopes are `read:jira-work`, `write:jira-work`, `offline_access`; no user-read/admin scope
is added for guessed assignees. Accessible sites are discovered from Atlassian's fixed
endpoint. Only discovered HTTPS `*.atlassian.net` sites produce resource links; API
calls always use `api.atlassian.com/ex/jira/{cloudId}/rest/api/3`, never a submitted URL.

Sites, permitted projects, creation issue types and required-field metadata are
registered bounded read capabilities. Current Browse Projects/Create Issues rights
are independently verified. `issues.read` is restricted to the selected permitted
project. Issue creation uses current dynamic metadata rather than assuming that a
summary/description is sufficient everywhere. The supported fields are project,
issue type, summary, ADF plain-text description, explicit allowed priority and bounded
labels. Required unknown/custom fields, required assignee, missing values, unsupported
issue types and invalid priority/label choices fail validation. No custom fields,
assignee mapping, workflow transitions, updates/deletes or administration are fabricated.

The exact fields/type/project are reviewed; execution revalidates metadata and rights.
Create success requires a verified issue ID/key and matching retrieved project/type/
summary/description/explicit optional fields. No title-only matching or automatic repeat
of an ambiguous create exists. Safe result links use the discovered site and verified
issue key. Provider grant revocation has no implemented verified public endpoint;
local revoke commits and reports provider revocation failed, with manual removal required.

## VRT-149 — Gmail drafts

Gmail uses a separate OAuth client with `gmail.compose`, `openid`, `email`. The compose
scope also permits sending at the provider; **Vaartiva's application capability is
strictly narrower**. A verified Google userinfo subject/email binds sender identity
without adding inbox read/search scopes. Sign-in/Calendar/Drive consent is insufficient.

`drafts.create` is the only registered Gmail capability. A reviewed notes/summary/task
source supplies exact subject and plain-text body. The human supplies explicit To/CC/
BCC lists; addresses are never inferred from names. Up to 20 unique total recipients,
strict address/header validation, bounded subject/body and no attachments, HTML,
automatic replies/forwards or hidden recipients are enforced. Existing Nodemailer
MailComposer generates MIME with stable operation Message-ID/date and retained BCC.

The transport rejects every Gmail route except exact `POST /users/me/drafts` and
`GET /users/me/drafts/{id}?format=raw`. Messages/drafts send endpoints, listing drafts,
inbox reads, labels, deletion and arbitrary message operations cannot pass that boundary.
Create verifies the returned draft ID through raw MIME and DRAFT-label retrieval.
Provider normalization that prevents exact confirmation yields uncertainty, never a
false success. No broader mailbox scope or search is acquired after a lost response;
reconciliation does not create another draft. Result text explicitly says a draft was
created and **no email was sent**. Draft creation is still an external content transfer,
so live audience/transfer policy is required.

## Shared lifecycle, persistence and recovery

```mermaid
sequenceDiagram
  participant U as Human owner
  participant A as Trusted API
  participant D as PostgreSQL
  participant P as Provider adapter
  participant K as Existing knowledge pipeline
  U->>A: Select connection, pinned source and resource
  A->>D: Revalidate source ACL/revision/purpose
  A->>P: Discover and validate exact destination/file
  A->>D: Store immutable proposal and digest
  A-->>U: Full exact preview and limitations
  U->>A: Approve digest
  A->>D: Approval audit + existing queue in one transaction
  A->>D: Claim lease; revalidate source/approval/connection
  A->>P: Exact approved operation under deadline
  alt Verified external result
    A->>D: Fenced truthful receipt
  else Drive snapshot
    A->>K: Existing private upload, quarantine and scanning
    K->>D: Existing verified publication/evidence or rejected/failed
  else Uncertain side effect
    A->>D: Reconciliation required; never blind repeat
  end
```

The original three-attempt budget, approval deadline, generation/lease ownership,
rate-limit classification, cancellation and durable dispatch marker remain unchanged.
Notion/Slack/Jira/Gmail lack a reliable operation lookup under these narrow grants;
explicit reconciliation therefore preserves uncertainty. No exactly-once external
claim is made. Drive can safely resume its idempotent local upload/handoff using the
same import identity; it only reads the provider and never creates a provider resource.
An explicitly approved new source revision is a new operation. No automated undo,
resource deletion, resend or send-on-recovery exists.

Four forward migrations (20270228 through 20270303) extend proposal source eligibility,
add one justified import-provenance table, integrate source cleanup and cancel revoked
import jobs. Existing migrations/ADRs were not rewritten. Runtime startup checks 74
RLS-protected tables. The privacy role has narrow existing worker functions plus a
bounded import eligibility function, never unrestricted business-table access. Personal
exports retain the earlier metadata-only action receipt policy and exclude provider
content/provenance bodies; account/workspace/source deletion and existing holds apply.
No reset, production migration or new major dependency was introduced.

## Operator configuration and future approvals

Synthetic development uses `PRODUCTIVITY_CONNECTORS_ENABLED=true`, existing
`CONNECTORS_ENABLED=true`, `ACTION_EXECUTION_ENABLED=true`, independently generated
credential-store keys and `CONNECTOR_PROVIDER_MODE=mock`. Use local private storage,
existing knowledge worker and approved scanner configuration for Drive processing.
The bounded existing `actions:process` CLI can process queued actions under restricted
runtime/privacy identities. Mock provider effects are per-runtime, bounded memory;
restart or another process loses mock external state, and cannot justify replaying
an uncertain create. Durable queue/provenance state remains in PostgreSQL.

Provider clients are separately configured as `NOTION_CLIENT_ID/SECRET`,
`SLACK_CLIENT_ID/SECRET`, `JIRA_CLIENT_ID/SECRET`, `GOOGLE_DRIVE_CLIENT_ID/SECRET`,
`GMAIL_CLIENT_ID/SECRET`. Stored refresh/access tokens remain API-only. Non-production
real connection setup additionally uses the existing real-read flag/operator reference;
real action flags alone cannot bypass missing external publication/import policy.
Production refuses connector/action activation. Restart/new connections are required
after changing mode; synthetic credentials cannot become real credentials.

Before any real registration/account access or mutations, the project owner must
approve each app/client, exact scopes/capabilities, test users and destinations, external
audience/transfer policy, Drive snapshot handling after external revocation and any
OAuth review/security assessment. No actual apps/IDs/secrets/redirect URIs are invented.
Register the actual full configured public origin plus:

`/api/business/workspaces/{workspaceId}/integrations/providers/{connectorId}/callback`

for each selected workspace/provider; no wildcard URI is accepted. The web proxy
already forwards that namespace. OAuth query strings must be redacted by proxy access
logs; application logs never include codes/tokens. Provider callback data is consumed
once and redirected to fixed workspace settings. Notion/Slack/Jira use supported
server authorization-code protocols with state (no unsupported PKCE claim); Google
uses S256 PKCE. Jira token removal may require manual provider account settings.

For troubleshooting, inspect sanitized classification/IDs, connection scopes/revision,
source generation, current resource membership, queue status/attempts and knowledge
scan/processing status. Never log email recipients, document bodies, summaries, tokens
or raw provider errors. Do not reset dispatch markers/budgets or edit approved payloads.
If delivery remains uncertain, inspect separately under authorized provider access;
an intentional new operation requires a new proposal and awareness of the prior outcome.

## Official provider contracts reviewed

- [Notion authorization](https://developers.notion.com/guides/authorization/overview),
  [page creation and current API version](https://developers.notion.com/reference/post-page).
- [Drive scopes](https://developers.google.com/workspace/drive/api/guides/api-specific-auth),
  [file download/export](https://developers.google.com/workspace/drive/api/guides/manage-downloads),
  [Google Picker overview](https://developers.google.com/workspace/drive/picker/guides/overview).
- [Slack OAuth exchange](https://docs.slack.dev/reference/methods/oauth.v2.access/),
  [channel discovery](https://docs.slack.dev/reference/methods/conversations.list/),
  [message formatting/delivery](https://docs.slack.dev/reference/methods/chat.postMessage/),
  [token rotation](https://docs.slack.dev/authentication/using-token-rotation/).
- [Jira Cloud 3LO](https://developer.atlassian.com/cloud/jira/platform/oauth-2-3lo-apps/),
  [dynamic creation metadata/issues](https://developer.atlassian.com/cloud/jira/platform/rest/v3/api-group-issues/).
- [Gmail scopes](https://developers.google.com/workspace/gmail/api/auth/scopes),
  [draft creation](https://developers.google.com/workspace/gmail/api/reference/rest/v1/users.drafts/create),
  [MIME requirements](https://developers.google.com/workspace/gmail/api/guides/sending).

Actual verification commands/results and independent issue checklists are in the
[implementation report](./productivity-implementation-report.md). Real provider OAuth,
normalization, deployment and external effects remain unverified.
