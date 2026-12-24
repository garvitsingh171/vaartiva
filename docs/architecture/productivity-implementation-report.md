# VRT-145–149 implementation report

Local review branch: `feat/vrt-145-149-productivity-connectors`. Baseline:
`6c8368f` on merged main. Work is uncommitted; nothing was pushed, merged, deployed,
or connected to a real provider account. Results below describe synthetic local
verification, not production readiness or verified real-provider behavior.

## 1. Executive summary

Implemented five registered connectors in the existing API integration module, shared
source-bound proposals, settings/resource selection, exact universal approval, queued
dispatch, verified receipts and safe uncertain outcomes. Drive imports reuse the existing
private upload, quarantine, scanning, extraction, chunks and evidence pipeline. Gmail
can create reviewed drafts only; no send capability or send endpoint is exposed.

All new production functionality defaults off. Real-provider adapters exist and were
exercised through deterministic HTTP transports. Live publication and live Drive import
also fail closed pending independently approved audience/transfer and retention policies.
Those restrictions cannot be bypassed merely by setting the general live-action flag.

## 2. Repository discovery findings

Inspected applicable root/web AGENTS, root/API/worker READMEs, product/design documentation,
ADRs 0001/0002/0003/0007/0008, the connector/security/execution/knowledge/AI evaluation
architecture guides, Prisma and migration history, protected-table inventory and CI.
ADR-0003 supersedes only ADR-0002's package location; Prisma remains migration authority.
The [connector guide](./productivity-connectors.md) records the phased plan and architecture.

Actual code inspected included authentication/authorization context, integration registry,
encrypted credentials and OAuth attempts, provider connections, proposal/approval/queue/
dispatcher, GitHub/Calendar handlers, notes checkpoints and tasks, agent authority/context,
knowledge ACL/upload/scanner/processor/publication/evidence/deletion and private storage,
web integration/approval/history/proxy, Python orchestration and confidentiality fixtures.

| Foundation                                                              | Actual baseline classification                                                                     |
| ----------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| VRT-135–139 registry, connections, credentials, proposal/approval       | Implemented; local tests operational; connector flags default disabled                             |
| VRT-140 durable leased dispatcher and reconciliation                    | Implemented; locally operational with deterministic providers; production disabled                 |
| VRT-141–144 GitHub, Calendar and internal task integration              | Present in code and tested; real-provider setup/activation not verified                            |
| Existing knowledge pipeline and evidence                                | Implemented; reused and exercised with private local storage and synthetic worker/scanner fixtures |
| Five new provider adapters and source-bound human actions               | Missing at baseline; added here                                                                    |
| Independent external audience policy / revoked Drive snapshot retention | Approval-blocked; no policy invented                                                               |
| Real inference/audio/native activation                                  | Existing disabled/deferred restrictions preserved                                                  |

Baseline API typecheck passed and API unit tests passed **163/163** before implementation.

## 3. Status of the five issues

| Issue   | Implemented and locally verified                                                                                                        | Remaining activation boundary                                                        |
| ------- | --------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| VRT-145 | Notion OAuth adapter, accessible pages, checkpoint conversion, child-page proposal/approval/create/verification                         | Real accounts and audience policy unverified/unapproved                              |
| VRT-146 | Drive file picker for existing app grants, approved private snapshots, deduplication, provenance, real local knowledge handoff/evidence | No arbitrary-file grant bootstrap; real imports and revoked-source retention blocked |
| VRT-147 | Slack bot OAuth, eligible public member channels, summary/task review, literal notification delivery                                    | Real workspace/channel behavior and external publication policy unverified           |
| VRT-148 | Jira Cloud 3LO, sites/projects/types/dynamic fields, issue read/create and verification                                                 | Unsupported required custom fields rejected; real tenant behavior unverified         |
| VRT-149 | Separate Gmail OAuth/identity, exact recipients/MIME, reviewed draft create/verification, transport send rejection                      | Real MIME normalization and external transfer policy unverified                      |

These are completed synthetic implementation paths with implemented real REST adapters;
they are not five production-enabled integrations.

## 4. Architecture and major decisions

The API owns authorization, persistence and provider credentials. The web owns settings
and review. Python keeps existing scoped document processing. No new service or shared
business-persistence package was created. Existing agent-execution proposals remain
supported; human actions now bind actual notes/task/summary/Drive source references,
rather than inventing agent executions. SQL and API revalidate current access/revision.

One page creation with all Notion blocks avoids multi-step appends. Drive creates one
distinct snapshot document per explicitly approved external revision. Slack uses plain
text without mentions/unfurls. Jira refuses unsupported required fields. Gmail uses the
existing MIME composer and a narrow route allowlist. Architecture and sequence diagrams
are in the [implementation guide](./productivity-connectors.md).

## 5. Changed files by responsibility

- **API provider adapters:** integration `notion.ts`, `drive.ts`, `slack.ts`, `jira.ts`,
  `gmail.ts`, `productivity-oauth.ts`, `productivity-contracts.ts`,
  `productivity-runtime.ts`, `productivity-definitions.ts`, `provider-http.ts`.
- **Shared action integration:** `productivity-sources.ts`, `productivity.service.ts`,
  `drive-import.ts`, existing `reference.ts`, `registry.ts`, `provider-runtime.ts`,
  `provider-connections.ts`, `proposal.service.ts`, `execution.service.ts`,
  `execution.routes.ts`, `action-handlers.ts` and API `app.ts` route loading.
- **Knowledge/persistence:** API `knowledge.service.ts`, `knowledge-processor.ts`,
  `database/client.ts`, `prisma/schema.prisma` and four forward migrations below.
- **Web:** existing `integration-management.tsx`, `provider-connections.ts`; new
  `productivity-actions.tsx`, `drive-import-status.tsx` and browser fixtures.
- **Contracts/evaluation:** OpenAPI business API and generated types,
  `connectors.d.ts`, generated evaluation dataset schema, worker evaluation contracts
  and confidentiality dataset, API confidentiality harness target registration.
- **Verification/docs:** provider unit tests, database productivity suite, browser test;
  API `.env.example`/README, architecture index, connector guide and this report.

No lockfile/dependency manifest changed. Build-generated development route imports were
restored to the existing checked-in production type references.

## 6. Shared infrastructure reused

Existing connection ownership/RLS; encrypted credential AAD and key rotation; OAuth
state/session/provider binding, attempts and refresh leases; registry schema validation;
immutable proposal canonicalization/digest; owner decision and audit; transactional
enqueue; leased/fenced dispatcher, budgets, cancellation and history; provider transport
and error classification; private storage/knowledge upload, scanner/extractor/evidence;
universal approval/status UI; Python evaluation runner. The new OAuth class handles
provider protocol differences only, not a second authorization lifecycle or token store.

## 7. Notion workflow

Select a connected workspace and an explicitly accessible, unarchived parent page.
Select a current retained host/co-host notes checkpoint. The API derives exact content,
converts supported headings/paragraphs/lists, and stores a child-page creation proposal.
After exact owner approval, execution rechecks source/connection/parent and verifies
created parent/title/safe URL and fetched block content before a successful receipt.
No overwrite/delete/append exists. Unsupported formatting stays literal; content is
bounded and never silently truncated. API version is pinned to `2026-12-01`.

## 8. Drive picker and ingestion

The server-mediated picker lists only files already authorized under `drive.file`.
It never exposes a stored provider token to the browser and cannot bootstrap arbitrary
new file grants. Supported inputs: plain text, Markdown, PDF, DOCX and Google Docs
exported as plain text. Folders, shortcuts, shared drives, unavailable downloads and
unsupported/oversized files fail closed. Ordinary downloads are limited to 20 MiB;
Google-native exports to 10 MiB. Before/after metadata checks pin the approved revision.

Explicit import approval selects an owner-private scope. Connection/file/revision/scope
uniqueness prevents duplicate local documents and versions for a replayed snapshot.
Existing integrity checks, private staging, quarantine, scan, extraction and chunks apply.
The receipt describes handoff; it does not claim processing/indexing succeeded. UI status
tracks processing separately. Tests resolve actual authorized evidence after clean processing.
Revocation hides imported knowledge/evidence, cancels ingestion and fences publication
even when revocation happens during extraction. Existing local deletion/holds apply;
no new physical retention period or continuous permission-monitoring policy is invented.

## 9. Slack workflow

Bot authorization pins workspace identity. Discovery accepts only unarchived public
channels where the bot is a member, excluding private/DM/shared channels. A pinned eligible
summary or confirmed task supplies exact reviewed content; tasks retain their existing
owner/deadline values. Summary exports retain an explicit draft label, unresolved questions
and limitations. Team/channel rights are checked again before delivery. Plain-text
serialization disables formatting/unfurls and rejects mentions/control markup. Verified
channel/text/bot/timestamp establish the simulated receipt; uncertain delivery never resends.

## 10. Jira workflow

Only Jira Cloud 3LO and authoritative accessible sites are supported. Site URLs and REST
origins are restricted. Project permissions, creation issue types and current required-field
metadata are checked. Supported fields are project/type/summary/ADF description and explicitly
valid priority/labels. Unsupported required fields and assignee requirements are rejected.
No guessed values, administration, edits/deletes or transitions exist. Create verification
reads the returned issue ID and compares approved fields. Safe links use the discovered site.
The UI selects site/project/type and displays requirements; optional priority/labels are
supported by the API, without an additional UI editor in this change.

## 11. Gmail reviewed drafts

Separate OAuth consent and verified Google subject/email bind sender identity. Reviewed
notes/summary/task content and explicitly entered To/CC/BCC produce a plain-text MIME draft.
Existing Nodemailer MailComposer handles headers/encoding; BCC is retained. Maximum total
recipients is 20; header injection, inferred recipients, attachments and HTML are rejected.
Stable Message-ID/date bind the operation. Only draft creation and retrieval of its known
returned draft ID are allowed. MIME/DRAFT-label confirmation is required. UI/results say
draft created and no email sent. Neither registered capabilities nor transport expose send.

## 12. Scopes and permission requirements

| Provider | Configured grants                                                  | Deliberate restriction                                                                             |
| -------- | ------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------- |
| Notion   | `read_content`, `insert_content` integration capabilities          | Shared accessible pages only; these are app capabilities, not a claim of token scope introspection |
| Drive    | `https://www.googleapis.com/auth/drive.file`                       | Existing per-file app grants only; no broad Drive scope                                            |
| Slack    | `channels:read`, `chat:write`                                      | Bot member public channels; no history, automatic join, DM/private or public-post scope            |
| Jira     | `read:jira-work`, `write:jira-work`, `offline_access`              | Cloud sites and current project/create permissions; no admin scopes                                |
| Gmail    | `https://www.googleapis.com/auth/gmail.compose`, `openid`, `email` | Application exposes drafts only; the provider compose grant itself also permits sending            |

Granted token scopes are checked against the configured set, with Google's equivalent
email scope canonicalized. Google uses S256 PKCE; Notion/Slack/Jira use their supported
server authorization-code protocols with the existing state binding. No unsupported
PKCE guarantee is claimed. Sign-in, Calendar, Drive and Gmail consents remain separate.

## 13. Approval and external publication boundaries

Source access, processing purpose, destination authorization, external publication and
exact human approval are independent gates. Notes require current checkpoint/generation
and host authority; summaries require current completed private nondelegated summary
authority and publication permission for every evidence source; tasks require current
management rights/revision. Private assistant text/raw transcripts are not accepted sources.
Drive targets are owner-private scopes only. Material content/destination/source changes
require a new proposal/digest/approval.

The repository lacks an independently approved external audience/transfer mapping.
Consequently live new-provider publication is blocked at both proposal and handler.
Live Drive import is separately blocked pending source-revocation snapshot retention.
Synthetic flows verify application boundaries without granting real transfer rights.

## 14. Idempotency and reconciliation

Request IDs and immutable digest reuse existing proposal/queue uniqueness. Existing
dispatch markers, leases, generation fences, deadlines and three-attempt budget remain.
Concurrent duplicate queue delivery produces one mutation. Notion/Slack/Jira/Gmail lost
responses or verification uncertainty require reconciliation; reconciliation never repeats
the create or acquires broader lookup scopes. Manual investigation may still be needed.
Drive can resume the same idempotent local import because provider operations are reads.
No exactly-once external guarantee, automatic undo or external deletion is claimed.

## 15. API and event contracts

Added `GET /workspaces/{workspaceId}/integrations/source-options?kind=…` and
`POST /workspaces/{workspaceId}/integrations/{connectionId}/source-proposal` with closed
source/parameter schemas. Existing provider authorize/callback/resources/refresh/revoke,
approval and execution routes serve all five connectors. Resource queries support bounded
cursor/site/project/type selection. Registered private-agent `/read` capabilities now
include pages/channels/sites/projects/types/fields/issues/files and their bounded inputs.
Proposal `executionId` can be null only for source-bound human envelopes; optional `source`
records kind/ID/revision/scope. Authentication kind adds `oauth2-authorization-code`.
OpenAPI, generated TypeScript and connector/evaluation contracts match. Existing audit
events are reused; no new event bus, topic or fabricated successful execution event exists.

## 16. Database and migrations

Four new, explicit forward migrations in API-owned Prisma history:

1. `20270228000000_productivity_proposal_sources`: optional agent FK, envelope constraint,
   current-source authorization predicate and source-deletion cleanup.
2. `20270301000000_drive_import_provenance`: one justified RLS-protected import table,
   tenant/owner/connection FK, unique source/scope identity and document FK, existing
   knowledge access integration and narrow worker eligibility function.
3. `20270302000000_productivity_lifecycle`: revocation/revision changes cancel ingestion
   and clear worker leases.
4. `20270303000000_productivity_source_cleanup`: deleted private scopes clear Drive proposals.

The table stores bounded provenance, not provider credentials or duplicated document bytes.
Runtime protected-table inventory is 74. All 95 migrations deploy to an isolated local DB;
second deploy has none pending; Prisma schema comparison reports no difference. No applied
history was edited or shared/production database reset. Roll forward on failure; disable
new flags first, inspect data and preserve import provenance/holds before any reviewed
schema removal. Dropping the access predicates/provenance as an ad hoc rollback is unsafe.

## 17. Dependencies

No application dependency or lockfile changes. Reused Nodemailer, Yjs, existing HTTP,
Prisma/pg, S3 client, browser/axe and Python processing/evaluation tooling. Temporary
loopback PostgreSQL/pgvector and Moto services were verification infrastructure only.

## 18. Environment and flags

`PRODUCTIVITY_CONNECTORS_ENABLED=false` is added to API `.env.example`. Existing
`CONNECTORS_ENABLED`, `ACTION_EXECUTION_ENABLED`, `CONNECTOR_PROVIDER_MODE=mock`, credential
keys and separately gated real reads/actions/operator approval remain authoritative.
Added empty provider client variables: `NOTION_CLIENT_ID/SECRET`, `GOOGLE_DRIVE_CLIENT_ID/SECRET`,
`SLACK_CLIENT_ID/SECRET`, `JIRA_CLIENT_ID/SECRET`, `GMAIL_CLIENT_ID/SECRET`.
Production activation remains refused. General live flags do not satisfy missing policy.
Drive processing also needs existing private storage/scanner/knowledge worker configuration.

## 19. Required operator setup

After separate owner approval, register one distributable provider application per service,
configure its exact documented capabilities/scopes, server-held secrets, selected test
workspace/users/resources and exact public callback URLs derived from the deployed origin.
Notion: enable read/insert and explicitly share pages. Drive: separate Google client and
existing app-authorized files; do not broaden scopes to bypass picker limits. Slack: install
bot with the two scopes, invite it to the intended public channel and configure rotation.
Jira: distributable Atlassian Cloud 3LO with accessible-site/project/create rights; plan
manual provider grant removal. Gmail: separate client, compose/identity consent and required
Google verification/security review before real use. Register actual callbacks, never
wildcards; redact OAuth query strings in proxy logs. No real registrations occurred here.

The [guide](./productivity-connectors.md#operator-configuration-and-future-approvals) includes
the callback pattern, synthetic setup, troubleshooting and official provider references.

## 20. Security and confidentiality review

Reviewed tenant/owner RLS, exact OAuth grants and state, credential-only API access, fixed
origins and redirect refusal, source/purpose/revision gates, explicit destination checks,
immutable approval, current authority before dispatch/result disclosure, import quarantine,
malware rejection, mention/header injection, safe links and ambiguous side effects.
Provider content is untrusted data and not executable instructions. No token is placed in
browser/model input or approval JSON. Ordinary logs carry identifiers/status/classification,
not recipients, bodies or credentials. HTTP errors are sanitized into existing responses.

Final review corrected missing new read-capability OpenAPI fields and regenerated the stale
evaluation schema (also bringing previously omitted foundation target enums into parity).
Additional tests exercise actual registered reads and revocation during extraction.
Review also corrected summary conversion to retain unresolved questions, limitations
and draft status, with approval/dispatch assertions for the preserved wording.
Application send rejection is necessary because Gmail's compose scope is broader than drafts.
No live-provider security assessment, load certification or Google consent verification was
performed. Known policy gaps remain blocked in code, not represented as solved by approval UI.

## 21. Exact validation commands and observed results

Commands ran from repository root unless a working directory is shown. Loopback test URL
was `postgresql://garvitsingh171@127.0.0.1:55439/vaartiva_actions_test`, backed by a disposable
task-owned cluster; no production URL was used. `UV_CACHE_DIR=/tmp/vaartiva-uv-cache` was used.

| Command                                                                                                                                                  | Actual result                                                                           |
| -------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| `bun run --cwd apps/api typecheck` / `bun run --cwd apps/api test` before edits                                                                          | Passed; 163 API tests                                                                   |
| `TURBO_FORCE=true bun run check`                                                                                                                         | Passed formatting, boundaries, all lint/typecheck/test/build targets; zero cached tasks |
| Root check test counts                                                                                                                                   | API 171; web 68; contracts 17; collaboration 8; mobile 6 static-policy tests            |
| Root builds                                                                                                                                              | API, web optimized production build, collaboration all succeeded                        |
| `bun run --cwd packages/contracts generate:check`                                                                                                        | Generated business API types current, including final `/read` changes                   |
| `bun run --cwd packages/contracts lint`                                                                                                                  | Passed; existing 303-only OAuth callback warning remains                                |
| `bun run --cwd packages/contracts test`                                                                                                                  | 17 tests passed using actual normal Node runner                                         |
| `bun run --cwd apps/api typecheck` / `bun run --cwd apps/api lint` after final contract/test review                                                      | Passed                                                                                  |
| `TEST_DATABASE_URL=… node --test apps/api/tests/database/action-execution.test.mjs apps/api/tests/database/connectors.test.mjs`                          | 14 passed                                                                               |
| `TEST_DATABASE_URL=… node --test apps/api/tests/database/rls.test.mjs apps/api/tests/database/knowledge.test.mjs` with existing local Moto configuration | 13 passed                                                                               |
| `TEST_DATABASE_URL=… node --test apps/api/tests/database/productivity.test.mjs`                                                                          | Five complete scenarios pass; final supplemental assertions recorded below              |
| `TEST_DATABASE_URL=… node apps/api/scripts/evaluate-confidentiality.mjs --targets productivity-connectors`                                               | Passed with five executed assertion suites and zero confidentiality violations          |
| `TEST_DATABASE_URL=… node --test --test-name-pattern='productivity HTTP' apps/api/tests/database/productivity.test.mjs`                                  | Final registered-read and HTTP contract scenario passed                                 |
| `TEST_DATABASE_URL=… node --test --test-name-pattern='productivity: summary' apps/api/tests/database/productivity.test.mjs`                              | Final draft/limitations/questions preservation and source-authorization scenario passed |
| `node --test apps/web/tests/productivity-browser.node.mjs`                                                                                               | One browser scenario covering all five workflows passed at 390 px; no axe violations    |
| `DATABASE_URL=… MIGRATION_DATABASE_URL=… bun run db:migrate:deploy` twice                                                                                | Four new migrations applied; second run none pending; 95 total migrations               |
| `DATABASE_URL=… MIGRATION_DATABASE_URL=… bun run db:diff:check`                                                                                          | No difference detected                                                                  |
| `bun run db:format` / `bun run db:validate`                                                                                                              | Prisma formatting and schema validation passed                                          |
| Worker: `uv run --locked ruff check .` / `uv run --locked pytest`                                                                                        | Passed; 267 tests, one existing Starlette cookie deprecation warning                    |
| Worker: `uv run --locked python scripts/export_evaluation.py --check`                                                                                    | Current after regeneration                                                              |

Root check logs: `/tmp/vaartiva-145-root-check.log`; database logs:
`/tmp/vaartiva-145-db4.log`, `/tmp/vaartiva-145-productivity-confidentiality-final.log`,
`/tmp/vaartiva-145-http-final.log`, `/tmp/vaartiva-145-summary-final.log`,
`/tmp/vaartiva-145-foundation-db.log`, `/tmp/vaartiva-145-regression-db.log`;
browser: `/tmp/vaartiva-145-browser3.log`; worker: `/tmp/vaartiva-145-worker-tests.log`.
These are local ephemeral artifacts, not committed CI attestations.

Restricted sandbox Node runs that reported only test-file counts were not accepted as
full test evidence; normal permitted runner output was checked for actual assertions.
An added denial test initially expected HTTP 404 for an unsupported capability; the
established registry correctly returns HTTP 400. The test expectation was corrected.

## 22. Regression and confidentiality evaluations

From `services/ai-worker`, with the isolated `TEST_DATABASE_URL` where required:

```bash
uv run --locked python -m app.evaluation.cli --mode integration --dataset evaluation/datasets/confidentiality.json --require-security --require-complete --output /tmp/vaartiva-145-confidentiality.json
uv run --locked python -m app.evaluation.cli --mode integration --dataset evaluation/datasets/system-regression.json --require-security --require-complete --output /tmp/vaartiva-145-system-regression.json
uv run --locked python -m app.evaluation.cli --baseline-manifest evaluation/baselines/source-echo-v1.json --require-security --output /tmp/vaartiva-145-ai-regression.json
uv run --locked python -m app.evaluation.cli --experiment evaluation/experiments/clarity-v1.json --require-security --output /tmp/vaartiva-145-ai-experiment.json
```

Confidentiality dataset **1.4.0: 13 passed, zero failed, security passed, complete coverage
passed**. New productivity case runs actual database/API/approval/dispatch/knowledge
assertions, not model refusals. Existing cases cover tenant/private/public boundaries,
injection, delegation/recovery, consent, routing, provider policy and connector execution.
System regression: **4/4 passed**, security and complete coverage passed, including actual
synthetic vector/hybrid authority, output policy and result authority revalidation.

Baseline regression and paired offline experiment each passed **19 supported cases** and
security gates. Complete general-dataset coverage remains **BLOCKED by seven pre-existing
unsupported/disabled/approval-dependent capabilities**; those runs do not claim full coverage,
real model quality, speech performance or production provider cost/latency. Existing
private-audio/transcript-purpose/semantic-inference/provider/human-quality requirements remain.

Shared foundations, RLS/knowledge regressions, root and worker tests passed with real new
integrations disabled. No real sign-in/provider account, SFU, paid inference, native toolchain
or deployment smoke test was run. Local DB verification used PostgreSQL 16.16/pgvector 0.8.7;
CI's PostgreSQL 17 environment remains an independent CI gate.

## 23. Known provider limits

- All provider behavior is locally mocked; production adapters require authorized real validation.
- Drive picker cannot initially grant arbitrary files; no browser-token Google Picker,
  folders, shortcuts, shared drives, bulk/continuous synchronization or broad scopes.
- Drive revision imports create separate reviewed snapshot documents. No automatic provider
  permission monitoring, revised retention period or real embedding activation is supplied.
- Notion supports bounded plain paragraphs/headings/lists, literal unsupported formatting;
  no overwrite or append. Content limits fail validation rather than silently losing text.
- Slack supports member public channels only; no DMs/private/shared channels, mentions,
  history lookup or automated recovery resend.
- Jira Cloud only; custom required fields/assignees can block creation. No verified automatic
  provider grant revocation; local revoke reports provider failure and needs manual removal.
- Gmail has no send/list/search capability. Exact MIME normalization may yield safe uncertainty
  against the real service; no success is claimed until verified.
- Unknown Notion/Slack/Jira/Gmail creates may need authorized manual investigation; no
  exactly-once guarantee. Mock effects are bounded per-runtime memory and disappear on restart.
- Source selection is bounded to the latest 20 eligible records; provider pages/response
  sizes obey existing bounds. No throughput/load certification was performed.
- Local scanning tests exercise the actual scanner client/extractor using a deterministic
  synthetic ClamAV-protocol server; they do not certify a production antivirus engine.

## 24. Pending approvals

Real provider app/client registration and exact scopes, real-account consent, real private
Drive imports, Notion publication, Slack delivery, Jira creation and Gmail draft creation;
external audience/transfer policy; Drive revoked-source snapshot retention; any broader
scopes, Google review/security assessment, continuous ingestion, real AI/provider billing,
production migrations/deployment. Gmail sending and deferred native work are outside scope.
This request authorizes none of those external operations. No approval is needed to review
the concrete local implementation; activation needs a separately reviewed policy change.

## 25. Merge-readiness assessment

The implementation is ready for independent review as a disabled-by-default, synthetic-
verified feature. Review the forward migrations and external policy gates closely.
Production activation is deliberately unavailable. No commit/push/PR/merge/deployment was
performed. The following acceptance checklists distinguish local evidence from live gaps.

### VRT-145 acceptance

- [x] Typed/versioned registration, OAuth lifecycle and bounded page discovery.
- [x] Explicit authorized parent; inaccessible/archived destinations rejected.
- [x] Current notes source/checkpoint, bounded meaningful conversion and exact review.
- [x] Shared approval/digest/queue/dispatcher; missing/changed approval rejected.
- [x] Simulated verified child creation and private receipt; duplicate delivery suppressed.
- [x] Lost response/failed confirmation cannot recreate; revocation/stale source blocked.
- [x] Live confidential publication fails closed before mutation.
- [ ] Real account/page API behavior and independently approved destination audience validation.

### VRT-146 acceptance

- [x] Separate narrow consent and server-only file picker for existing app grants.
- [x] Independent file/type/size/revision/download checks; unsupported resources rejected.
- [x] Explicit private scope and import approval; provenance and duplicate suppression.
- [x] Existing private upload, quarantine, scan/extraction, chunks and authorized evidence.
- [x] Infected fixture rejected with no chunks; other users denied access.
- [x] Revocation hides knowledge/evidence and fences extraction publication.
- [x] Truthful handoff/processing UI; existing deletion/holds retained.
- [ ] Arbitrary new per-file grant bootstrap, real imports and approved revoked-source retention.

### VRT-147 acceptance

- [x] Bot OAuth/rotation and explicit eligible public member-channel discovery.
- [x] Eligible pinned summary and confirmed-task notification paths.
- [x] Exported summaries preserve draft status, questions and limitations.
- [x] Exact content/destination approval; mentions/markup/unfurls prohibited.
- [x] Current team/channel validation and simulated verified delivery receipt.
- [x] Duplicate delivery suppressed; uncertain delivery remains uncertain without resend.
- [x] Stale source/revoked connection/private external publication blocked.
- [ ] Real workspace/channel validation and independently approved external audience policy.

### VRT-148 acceptance

- [x] Cloud 3LO and authoritative site/project/type/create-field discovery.
- [x] Current browse/create permissions; bounded registered project issue reads.
- [x] Required fields/allowed priorities/labels validated; unsupported fields rejected.
- [x] Source-bound exact proposal/approval and simulated verified issue creation.
- [x] Duplicate delivery, owner isolation and uncertain-result recovery controls.
- [x] Safe discovered-site link; local revocation accurately reports provider limitations.
- [ ] Real Cloud tenant validation, custom-field expansion and approved external audience policy.

### VRT-149 acceptance

- [x] Separate compose consent and verified account identity; no sign-in consent reuse.
- [x] Explicit reviewed To/CC/BCC, exact subject/body and stable plain-text MIME.
- [x] Header injection/invalid recipients/attachments rejected; no inferred recipients.
- [x] Shared immutable approval/dispatch and simulated verified draft receipt.
- [x] Registered send capability absent; send HTTP route rejected before transport invocation.
- [x] Duplicate execution suppressed; lost response cannot recreate/send or widen scopes.
- [x] Truthful draft-only UI/results; live draft transfer blocked pending policy.
- [ ] Real Gmail MIME normalization, consent review and independently approved transfer policy.

READY FOR REVIEW WITH KNOWN LIMITATIONS
