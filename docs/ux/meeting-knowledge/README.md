# Meeting and Knowledge acceptance report

Local development · 29 December 2026

## Executive summary

An admitted registered participant connected to an active LiveKit room before
the host, recovered a failed credential request and kept the same admission
through link reentry and refresh. A host, an invited account and an anonymous
guest then used the same room in three Chromium contexts. The host opened a
separate hub, shared an agenda item and notes with it, and saw a task created
there appear inside the call. The guest left and the live count fell from three
to two.

A stalled PDF passed the local scanner and published one chunk. A second,
synthetic document survived cancellation and retry, reached Ready, received a
new version and retained the first version. The tests used local storage,
Mailpit, LiveKit and the signed Python worker. The live meeting tests used
synthetic identities, with microphone and camera off. No paid speech or
embedding request was made during this work.

**Verdict — ready for supervised local use. Production sign-off remains open.**
The provider acceptance test and the outstanding checks below are separate
release gates.

## Verified causes and changes

| Observation | Cause and correction |
| --- | --- |
| Open hub returned to the call | The workspace reused a window after that window navigated to the room. Reuse now checks the current hub path and occurrence. The call opens the hub separately and keeps the current connection. A same-origin channel announces presence and focus only. |
| Joining without the host appeared blocked | The database grants credentials to a currently admitted participant in an active occurrence regardless of host connection. The client treated some concealed or transient credential failures as terminal, and admission could precede session start. The client checks current authority, distinguishes pre-start and active states, and offers retry. The exact original failed request was unavailable for forensic replay. |
| Presence included people without a media connection | The admission roster was used for presence. Live counts now use distinct human SDK identities. Admission, moderator leases, observed disconnects, waiting requests and AI presence have separate displays. |
| Captions were hard to find or unavailable | The control was gated by guest status and presentation depended on an assistant session. The toolbar now exposes a personal toggle and the capture session can supply the caption subscription. A guest sees the current policy restriction. |
| Stalled PDF | The ingestion run was queued with zero attempts for over two hours. No regular consumer was servicing it. A restricted ingestion-only batch completed the first scan and extraction. The development watcher remains running. |
| Verification and dialog regressions uncovered in testing | A redirect hook read the wrong header collection. The server now uses Better Auth's response headers. Nested Escape bubbled to the upload dialog. The inner dialog now consumes its own cancel event. |
| Intermittent worker shutdown | A coordinator stop during lease-driven cleanup could cancel persistence of the final gap. A deterministic test reproduced an empty gap list. Only the first stop interrupts work and later stops wait for bounded cleanup. |

## Code and permission boundaries

| Owner | Significant files and behavior |
| --- | --- |
| Web meeting | `apps/web/src/app/join/page.tsx`, `registered-meeting-join.tsx`, `local-device-preview.tsx`, `meeting-lobby.tsx`, `meeting-launch.tsx`, `meeting-media-connection.tsx`, `meeting-detail.tsx`, `meeting-layout.ts`, `meeting-people.tsx`, `meeting-panel.tsx`, `meeting-toolbar.tsx`, `meeting-links.tsx`, `meeting-guests.tsx`, `meeting-tools.tsx`, `meeting-assistant.tsx` and `meeting-captions.tsx` handle identity, launch, admission recovery, tools, personal captions and access messages. Component names here are relative to `apps/web/src/components`. |
| Web workspace | `workspace-experience.tsx`, `workspace-shell.tsx`, `auth-form.tsx` and `app/verify-email` preserve a valid previous workspace, guide account recovery and show a read-only pending email. `knowledge-library.tsx`, `knowledge-progress.tsx`, `knowledge-file-version.tsx` and `surface-dialog.tsx` handle creation, real byte progress, keyboard focus, processing and version-specific actions. `lib/presentation.ts`, `call.css`, `work.css` and `surfaces.css` apply shared labels, units, type and responsive controls. |
| API | `apps/api/src/auth/auth.ts` binds resend to the browser. `src/app.ts`, `modules/meeting/{admission.routes,admission.service,meeting-links}.ts` and `modules/guest/guest.routes.ts` issue and redeem access links. `modules/knowledge/knowledge.{routes,service}.ts` implements named scopes and atomic, replay-safe first reservations. `packages/contracts/src/knowledge.d.ts` carries the read model. |
| Database | `apps/api/prisma/schema.prisma`, `20270316000000_meeting_access_links` and `20270317000000_knowledge_destination_names` add scoped link digests and policies, registered guest-link redemption, waiting status, optional names and a recovery index. The authorized migrations were isolated first, then applied in order to local `vaartiva`. No history edits, resets or volume replacement. |
| Realtime | Existing agenda, Hocuspocus notes and whiteboard, file, poll, decision, task and Knowledge modules remain shared. Panels preserve the room. Workspace participants use Work, Polls, Participants, Meeting privacy and More. The overview opens from the title. Attendee operations require moderator authority. Series administration stays in the hub. |
| Worker | `apps/api/scripts/process-knowledge.ts` and `infra/compose.yaml` add the optional local runner. `services/ai-worker/app/transcription.py` and `tests/test_transcription.py` cover concurrent stop. Existing provider, lease, track attribution and consent checks remain in force. |

Hosts and co-hosts alone can issue or revoke meeting access links. Email
invitations require a verified account matching the target. Replacing a link
invalidates the old link. Revoking a link does not expel a person who was already
admitted. Signed-in visitors keep their registered identity even on a guest
link. Anonymous participants retain their restricted session. The browser test
confirmed denial of invitation management to an invitee and denial of transcript
events to a guest. The signed registration context lasts 30 minutes and the
resend cooldown lasts one minute. Changing a query string cannot authorize
resend or establish successful verification.

[Guest access](../../architecture/guest-access.md) ·
[Account verification](../../architecture/authentication-and-account.md) ·
[Knowledge](../../architecture/knowledge.md) ·
[Managed transcription](../../architecture/managed-transcription.md)

## Before and after

These are screenshots of the running local application. The input attachment
contained text. The five baselines are observations from this checkout before
the changes. No matching historical Knowledge screenshot was available. The
copyable invitation URL was masked during capture. All sample names and
addresses are synthetic.

| Flow | Before | After |
| --- | --- | --- |
| Organization | [Disconnected form](before-organization.png) | [Selected workspace](org-organization-light.png) · [Narrow dark](org-organization-dark.png) · [Created](org-created.png) |
| Verification | [Editable recipient](before-verify.png) | [Personalized](again-verify-light.png) · [Narrow dark](again-verify-dark.png) · [Verified](again-verified.png) |
| Join | [Lobby](before-lobby.png) | [Roster](lobby.png) · [Registered invitee](invitee.png) · [Guest](guest-preview.png) |
| Hub | [Original hub](before-hub.png) | [Lifecycle](hub.png) · [Separate tab](separate-hub.png) · [Return and synchronized agenda](sync.png) |
| Live room | [Earlier call](before-live.png) | [Connected](live.png) · [Work](work.png) · [Task from hub](task.png) |

| Additional evidence | Screens |
| --- | --- |
| Destination selection | [Choices](upload-final-create-light.png) · [Dark](upload-final-create-dark.png) · [Preserved file and title](upload-final-upload-light.png) · [Dark](upload-final-upload-dark.png) |
| Transfer and processing | [Measured progress](upload-final-progress.png) · [Queued timeline](upload-final-processing.png) · [Version history](upload-final-details-light.png) · [Narrow dark](upload-final-details-dark.png) |
| Admission | [Host absent](waiting-no-host.png) · [Moderator queue](waiting.png) · [Admitted](admission.png) · [Retriable failure](retry.png) · [Connected first](joined-first.png) |
| People | [Admitted without a connection](admitted-absent.png) · [Three connected](people.png) · [Dark](people-dark.png) · [Two after departure](disconnected.png) |
| Permissions | [Guest caption policy](guest-captions.png) · [Invited account](registered-captions.png) · [Invitations and sharing](links.png) |

The upload test used Chromium network throttling and observed 16 KiB of
184.3 KiB at 8%. It aborted the PUT, forced a ticket retry to fail, retried
with the original file and verified one document. It selected version 1 after
previewing version 2, checked stale preview removal, clicked beyond the title
and checked Enter and focus return. Organization, verification and Knowledge
checks exercised 390, 768, 1024, 1440 and 1920 pixel widths in both themes. Live
checks included a narrow overflow menu. The media stage retains its dark theme.

## Local configuration and operational results

The database was the Compose development database `vaartiva` on the local
PostgreSQL container. The two approved migrations ran through the migration
identity, one at a time after isolated tests. The final check found 109
completed migrations, zero failures, no unapplied migration and no schema
drift. The managed transcription migration was already present. The existing
private managed settings override stayed in use. No credentials were changed.
The API, web, PostgreSQL, LiveKit, collaboration, Mailpit, object storage,
Redis, ClamAV and AI worker reported healthy. Knowledge ingestion was running.
The signed API-to-worker smoke check passed.

These are the operational commands used, grouped by purpose. The private
machine-specific override path is represented by `$MANAGED_OVERRIDE`. Use
the file from the running Compose project. The read-only Prisma mount made
the new migrations visible to the existing DB initialization image. These
operations have already been applied locally.

```bash
docker compose --project-directory infra -f infra/compose.yaml -f "$MANAGED_OVERRIDE" \
  run --rm --no-deps -v "$PWD/apps/api/prisma:/workspace/apps/api/prisma:ro" db-init bun run migrate:status
docker compose --project-directory infra -f infra/compose.yaml -f "$MANAGED_OVERRIDE" \
  run --rm --no-deps -v "$PWD/apps/api/prisma:/workspace/apps/api/prisma:ro" db-init bun run migrate:deploy
docker compose --project-directory infra -f infra/compose.yaml -f "$MANAGED_OVERRIDE" \
  run --rm --no-deps -v "$PWD/apps/api/prisma:/workspace/apps/api/prisma:ro" db-init bun run diff:check
docker exec vaartiva-api-1 bun run generate
docker restart vaartiva-api-1
docker exec -e EMBEDDING_ENABLED=false vaartiva-api-1 bun run knowledge:process --batch=10 --ingestion-only
docker compose --project-directory infra -f infra/compose.yaml -f "$MANAGED_OVERRIDE" \
  --profile knowledge up -d --no-deps knowledge-ingestion
docker exec vaartiva-api-1 node --import tsx scripts/smoke-ai-worker.ts
docker ps --format '{{.Names}} {{.Status}}'
```

- The [ingestion profile](../../../infra/README.md#local-knowledge-ingestion)
  uses the development maintenance identity, private object storage,
  `AI_WORKER_INTERNAL_URL`, the service signing key and matching worker public
  key, and ClamAV. `EMBEDDING_ENABLED=false` is mandatory in this mode. The
  watcher handles all eligible local uploads and backs off to 15 seconds while
  idle. It leaves staged-object cleanup, retention and unrelated maintenance
  to existing restricted jobs. The PDF completed on its first attempt with a
  clean scan, Ready status and one published chunk. No external embeddings ran.
- Verification and invitations use the existing Better Auth secret and URL,
  matching browser origin and SMTP configuration. The local sink is Mailpit.
  The real browser check used localhost ports 3000 and 8025 and local LiveKit.
  Keep private URLs, tokens and service keys out of reports and logs.
- The earlier synthetic managed Deepgram authorization expired at **18:42:11
  IST on 29 December 2026**. The local check found zero usage reservations.
  No approval was renewed. A listening test needs a fresh reviewed deployment
  and workspace grant, workspace owner settings, host intent, the current
  policy and each eligible member's explicit consent. The [managed activation
  guide](../../architecture/managed-transcription.md) describes the regional
  endpoint, opt-out and controls. The earlier 300-second cap is an aggregate
  ceiling across all tracks and retries. Production remains disabled.
- Local synthetic accounts, organizations, documents and meeting records
  remain in the development database. The browser harness ends its meeting
  in cleanup. No destructive cleanup ran against existing records or volumes.

## Verification record

Commands below ran from the repository root, with directories changed inside
subshells. Tests use synthetic data. Database tests use disposable databases
and restricted roles. Speech integrations used local test transports.

```bash
bun run architecture:check
git diff --check
bun run --cwd apps/api build
bun run --cwd apps/api typecheck
bun run --cwd apps/api lint
bun run --cwd apps/api test
bun run --cwd apps/web typecheck
bun run --cwd apps/web lint
bun run --cwd apps/web test
NEXT_TELEMETRY_DISABLED=1 bun run --cwd apps/web build
bun run --cwd apps/web test:experience
bun run --cwd packages/contracts generate
bun run --cwd packages/contracts generate:check
bun run --cwd packages/contracts lint
bun run --cwd packages/contracts typecheck
bun run --cwd packages/contracts test
(cd apps/api && node --env-file=../../infra/.env --test --test-concurrency=1 \
  tests/database/{transcription-pipeline,auth,meeting-links,guest,knowledge-uploads,knowledge,captions,managed-deepgram}.test.mjs)
(cd apps/api && node --env-file=../../infra/.env --test --test-concurrency=2 tests/database/meeting-links.test.mjs)
(cd apps/api && node --env-file=../../infra/.env --test --test-concurrency=2 tests/database/{transcription-pipeline,meeting-links,knowledge-uploads,captions}.test.mjs)
(cd services/ai-worker && uv run --offline --no-sync python -c 'import runpy; check = runpy.run_path("tests/test_transcription.py")["test_concurrent_revocation_does_not_cancel_gap_persistence"]; [check() for _ in range(100)]; print("Concurrent revocation regression passed 100 times")')
(cd services/ai-worker && uv run --offline --no-sync pytest -q tests/test_knowledge.py tests/test_transcription*.py)
(cd services/ai-worker && uv run --offline --no-sync ruff check app/transcription.py tests/test_transcription.py)
(cd services/ai-worker && uv run --offline --no-sync ruff format --check app/transcription.py tests/test_transcription.py)
VAARTIVA_LOCAL_MEETING=1 node apps/web/tests/local-meeting.node.mjs
```

| Check | Observed result |
| --- | --- |
| API and database | API build, type check and lint passed. 182 API tests passed. The serial integration run passed all 19 tests, including real API-to-Python traffic against synthetic speech streams. A separate rerun passed the expanded invitation assertions. |
| Web | Type check, lint and production build passed. 88 web tests passed. The production build passed 54 browser checks with intercepted application data, including both themes, reflow, keyboard navigation and automated accessibility checks. |
| Contracts and ownership | Type generation, freshness, type check, three test files, architecture boundaries and whitespace checks passed. OpenAPI lint passed with two existing warnings for the Zoom activation and connector callback responses. |
| Worker | 110 Knowledge and transcription tests passed. Ruff lint and format checks passed on the two touched shutdown files. |
| Live stack | [Opt-in Playwright script](../../../apps/web/tests/local-meeting.node.mjs) passed with two fresh verified accounts and one anonymous guest. The host started the session via the normal API, remained outside the room and admitted the invitee. A deliberately interrupted first credential request recovered with Retry. No host-presence bypass or denial override was used. |

Additional one-off Chromium checks used `node /tmp/va-ux-check/run.mjs before`,
`node /tmp/va-ux-check/product.mjs email auth`, `node /tmp/va-ux-check/product.mjs again auth`,
`node /tmp/va-ux-check/product.mjs org org`, `node /tmp/va-ux-check/product.mjs upload-final`
and `node /tmp/va-ux-check/multi.mjs final`. These temporary capture tools are
local evidence only. The repository contains the reusable meeting harness and
browser regression suites. The checks observed a rejected mismatched resend,
HTTP 429 during cooldown, a successful retry after the minute elapsed,
verified redirect, organization creation and the real upload flow above.

The host copied a newly issued link, sent an invitation to local SMTP and
managed the waiting room. The final participant view showed two connected,
one disconnected and one unjoined recipient. The host-only group uses active
accepted email links, excludes moderators and addresses with an admission
request for this occurrence, and refreshes while open. It considers the most
recent 100 links. A request is never evidence of a connection.

The meeting test opened the hub from the room header, a separate dashboard
and the narrow More menu. It checked the connected state after returning.
Agenda and notes moved from the room to the hub and a task moved back. The
browser opened Files, Decisions, Whiteboard and Polls. Opening a panel alone
does not verify every change a person could make inside it. Personal caption
preferences and unavailable states were exercised with the producer off.

### Failed checks and recovery

- The sandbox denied test listeners. Loopback runs passed with local socket
  access. Some initial Prisma generation and lint jobs overlapped. Running
  generation separately removed that conflict.
- The hub regression test expected same-tab navigation. It now checks that
  the original URL is preserved and the popup opens and closes correctly.
  The nested Escape and verification redirect failures uncovered by browser
  testing led to the fixes described above.
- A concurrent database run exposed a lost final gap during worker shutdown.
  The focused regression failed before the stop fix. One further isolated
  run reported `WORKER_INTERRUPTED` on a final claim. Its cause is unresolved.
  Both the standalone pipeline and full serial suite subsequently passed.
  A final two-way concurrent run passed all four selected database tests.
  The deterministic revocation test also passed 100 consecutive executions.
  Sustained concurrent testing remains necessary.
- An early local run hit a registration failure without a recorded status.
  The harness now logs the operation and status without tokens. A separate
  run saw an agent request fail during a tab switch. Loading agents on first
  use avoided the abandoned request and the final run verified HTTP 200.
  The invitation check initially matched text in two panels. Scoping it to
  Participants verified the actual row. An interrupted production browser
  rerun exited on SIGTERM. The final standalone suite passed 54 of 54.

## Coverage and remaining release gates

| State | Scope |
| --- | --- |
| Implemented and verified | Local signed ingestion, named destinations, upload progress and recovery, keyboard row access, version history, organization creation, verification and resend safeguards, admitted entry before the host, waiting states, live counts, guest restrictions, moderator invitations, hub continuity and cross-tab agenda, notes and task updates. |
| Implemented, awaiting external configuration and live verification | Real SMTP delivery beyond the local sink, production object storage and scanner operations, and actual regional speech recognition, caption latency and saved transcript expiry under a newly authorized test. A configured key or healthy worker does not demonstrate provider entitlement. |
| Blocked by policy or approval | Anonymous guests cannot subscribe to the managed transcript stream. Whole-room capture pauses on active guest admission. A registered invitee also needs current eligibility and consent. The personal control explains unavailability and never starts capture. No new audio purpose, transcript permission, provider grant, public processing or indexing was enabled. |
| Not implemented | An independent guest caption service, a durable per-device attendance history, separate scan and extraction percentages, or a full copy of series scheduling and editing in the call. Use the hub for series administration. Direct meeting links with no target cannot identify an unjoined person. |
| Not fully exercised | Real hardware, production load, other browser engines and screen readers, host disconnect and rejoin, simultaneous joins, duplicate devices, long token expiry and outage recovery with active captions. The broader organization failure matrix, destructive actions in every live panel and a visual review of every product page remain open. Browser focus after Return depends on browser policy. The connected state was verified. |

Local state is suitable for supervised testing of the workflows above.
**Hold production rollout.** Confirm behavior under repeated concurrent
shutdowns, complete the missing device and role coverage, and obtain separate
approval before any real provider test. A guest-capable speech design would
also need an explicit change to the current consent and access policy.

## Review trail

The investigation covered the root and web coding rules, repository tree,
[PRD](../../PRD.md), [ADRs 0001 through 0009](../../architecture/adr),
[design tokens](../../design/DESIGN_TOKENS.md),
[accessibility](../../design/ACCESSIBILITY.md), the installed Next.js guide
on server and client components, [meeting workflows](../MEETING_WORKFLOWS.md),
[meeting management](../../architecture/meeting-management.md),
[authorization and RLS](../../architecture/authorization-and-rls.md),
[collaboration](../../architecture/collaborative-workspace.md),
[object storage](../../architecture/object-storage.md), and the authentication,
guest, Knowledge and transcription guides linked above. The runtime review
traced the web panels and browser clients through Express authorization,
Better Auth, Prisma and SQL policies, LiveKit credentials, Hocuspocus,
storage, scanner and Python processing. The existing managed transcription
work was already in the checkout and remains separate from the UX changes.

In addition to the implementation files above, the shared business OpenAPI
and generated types document the access-link operations, admission state,
named destinations, first upload reservation and processing metadata.
Regression coverage includes `apps/api/tests/database/{auth,meeting-links,knowledge-uploads}.test.mjs`,
the web experience, Knowledge, assistant, layout and local meeting suites,
and `services/ai-worker/tests/test_transcription.py`. Next.js regenerated
`apps/web/next-env.d.ts` with the production type paths during the build.
