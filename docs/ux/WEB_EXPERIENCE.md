# Vaartiva web experience review

For the subsequent redesign, visual reviews and latest validation, see [the product redesign report](PRODUCT_REDESIGN.md). This file records the first implementation and its baseline.

## Baseline at 598af46

The web client owns this change. The canonical palette and dimensions live in
`packages/design-tokens`. Express remains responsible for permissions, identity,
data and all writes. Hocuspocus handles document sync, LiveKit handles media and
the worker processes scoped requests. No new provider or native scope.

### Discovery and evidence

Reviewed root and web AGENTS, repository and app READMEs, service and contracts
guides, [PRD](../PRD.md) §§5–9, [MVP scope](../MVP_SCOPE_CONTRACT.md) and approval
record, [user journeys](USER_JOURNEYS.md) and [state/error matrix](STATE_AND_ERROR_MATRIX.md),
VRT-004 brand, [accessibility](../design/ACCESSIBILITY.md), contrast, UI kit and
[token guidance](../design/DESIGN_TOKENS.md).
Cross-checked [ADRs 0001–0009](../architecture/adr/), authentication/account,
workspace, [authorization/RLS](../architecture/authorization-and-rls.md),
guest access, meeting management, [recovery and decisions](../architecture/meeting-recovery-and-decisions.md), collaborative workspace,
transcription, interactive assistant, agent coordination, facilitation, knowledge,
connector approvals, execution, productivity and external meeting architecture.
The VRT issue references and implementation reports in these documents describe
intent and limits. No separate local issue tracker was found.

Inspected App Router pages, layout and boundaries, globals, components, client
requests, generated business types and room contracts, corresponding API modules,
worker/service ownership, web tests and optional media/browser assertions, Next
16 bundled layout, navigation, client and CSS guides, TypeScript/ESLint, Turbo and
CI. Browser baseline used a local webpack build and Playwright route interception
with synthetic data. Unhandled business calls deliberately return a denial.
This exercises UI states and cannot establish production permissions.

### Capability inventory

|Status|Evidence and limits|
|---|---|
|Implemented|Email auth, verification resend, recovery, account, workspace initialization, selection, creation and rename, membership/invitations, guest and registered entry, admission, host controls, scheduling/recurrence, directory filters, LiveKit room, chat, hands, presentation and reconnect have web components and API paths. Actual media requires a local SFU.|
|Implemented|Agenda, notes/history, decisions, tasks, polls, whiteboard, files, comments, mentions, notifications and activity have scoped clients. Sync, storage and historical restore need their service dependencies.|
|Implemented|Library, versions, ACLs, evidence, publication/redaction, meeting search, transcript revisions, memory controls, privacy exports and deletion have UI and request paths. Ingestion, grants, cleanup and retention depend on server state.|
|Partial|Google login depends on configured credentials. Captions, public Ask, private chat, agent roster/delegation, speech and indexing consent, suggestions and facilitation have request/state UI. Synthetic coverage does not establish live inference or capture.|
|Implemented but disabled by default|Connector configuration, action proposals, approvals, history and reconciliation, GitHub, Calendar, Drive, Notion, Slack, Jira, Gmail and Meet metadata/synthetic imports depend on server capabilities and configured adapters. Messaging actions remain draft-only where specified.|
|Planned or absent from web|No unrestricted global search, numeric-ID-only join, general recording control, standalone summary dashboard, speaker-output selector or autonomous publishing. No UI entry points should promise them.|
|Blocked by policy or infrastructure|Real AI provider activation, keyword listening, unrestricted transcript use, real external processing and Zoom RTMS lack required approvals or implementation. ADR-0009 is proposed. Native work stays deferred.|

### Initial findings and ordered plan

All 18 page files are below. W means `/workspaces/[workspaceId]` and M means
`W/meetings/[meetingId]`. P0 covers blocked or unsafe access and accessibility,
P1 significant friction, P2 consistency and P3 polish.

|Route or surface|Priority and finding|Acceptance check|
|---|---|---|
|Root layout, 404, error|P1 Form styles miss controls outside stacks, hidden upload lacks visible focus, theme reads assume storage. P2 recovery screens diverge.|Keyboard focus, safe errors, usable controls and theme fallback.|
|/|P1 Promotional screen gives returning users no direct join path.|Workspace and safe invitation entry visible at laptop and phone sizes.|
|/sign-in, /sign-up|P1 Password mistakes are hard to correct. Social retry can overlap email submission.|Reveal passwords, preserve values, indicate pending state and invitation return.|
|/forgot-password, /reset-password|P1 Missing token discovered only after entering two passwords.|Early recovery link and generic reset response.|
|/verify-email|P1 Duplicate sign-in links and ambiguous failed resend. Error query can accompany success flag.|Clear steps, retry and distinct failure.|
|/invitations/accept, /account-closed|P2 Standalone context, long identifiers and recovery navigation.|Readable narrow flow with existing checks intact.|
|/settings|P1 Profile, preferences and deletion compete in 2,484px of page height.|Separate personal sections, retain pending edits and feedback.|
|/workspaces, /workspaces/new|P1 Notifications fetched before redirect, duplicated selector and links.|Keep account-scoped selection, clear recovery and creation.|
|W|P0 A 100-letter workspace name overflows 390px by 1,159px. P1 At 1366×768, 4,347px tall, 14 requests, two meeting lists, management below knowledge/tasks. Failed upcoming fetch also claims empty.|No page overflow, role-aware actions first, scoped views, explicit failure and empty states.|
|W/members|P1 Detached navigation and role change with no review.|Return to workspace, distinguish admin actions, confirm changes.|
|W/settings|P1 Integration requests mount outside main before workspace resolves.|Keep configuration and approval history in scoped navigation.|
|W/meetings|P1 Creation link ignores role. Cards obscure timing and filters.|Retain query/cursor history, show local times and permitted actions.|
|M|P1 Active host room below artifacts on 4,410px page. Transcript links and unsaved editors need stable scope.|Room first, occurrence links and focused artifact navigation without disconnecting editors.|
|/join|P0 Width capped at 36rem even for live video. P1 No useful direct entry without token. Admitted and connected states far apart.|Visible media state, local preview and usable controls. Keep guest restrictions and fragment handling.|
|/meetings/[meetingId]/guests|P1 Media mixed with long invitation and moderation forms.|Separate review and waiting controls, preserve access.|
|Live room across routes|P0 Grid positions omit consent/AI siblings and cap height. P1 Shared/private assistance, devices, chat and people compete.|Keep consent visible, switch secondary panels, preserve subscriptions, track identity and reconnection.|
|Knowledge, collaboration, integrations, inbox|P1 Nested containers and unselected controls look alike. Inbox reports zero before data. P2 Dense long IDs and actions. P3 Motion.|Readable lists, current view, authoritative feedback, keyboard dismissal, no unverified availability.|

1. Establish baseline, then token and control foundations. Verify token types and rendered focus.
2. Deliver navigation, auth, home and meeting discovery. Check role branches, keyboard and reflow.
3. Reorder room and work surfaces, retain consent and synchronization, verify recovery and media controls.
4. Refine AI audience, library, approvals and settings, run focused browser fixtures.
5. Review cross-product states, both themes, 360–1920px and production build. Record gaps explicitly.

Baseline commands from the root were `bun run format:check`, `bun run architecture:check`
and `bun run --cwd apps/web` with lint, typecheck, test and build. Formatting, boundaries,
lint, types and build passed. Local listener restrictions required rerunning tests
and the build outside the sandbox. 68 of 69 web tests passed. The integration
lifecycle fixture timed out selecting the external artifact while two controls
shared its label prefix.

## Implementation report

### Summary and review order

The redesign gives workspace members a short home page and direct destinations
for ongoing work. The room keeps people and shared content together with the
controls that affect them. Personal and workspace administration have separate
entry points. No database, provider, API contract, dependency or native runtime
change is required. Review the token adapter and shared styles first, then
navigation and entry, the meeting lifecycle, and finally the scoped tools and
regression tests. This is a web change for review. Live third-party processing
and formal accessibility certification remain outside the verification evidence.

### Design system and interaction

The JSON token source and CSS adapter in `packages/design-tokens` now cover
control, reading, form, rail, content and room dimensions, overlay elevation,
and a consistent dark video stage. Warm ivory, graphite and copper retain the
product's existing identity. Gold identifies agents, destructive controls have
explicit text, and media labels have their own foreground. System fonts and
small inline SVGs avoid new font requests and icon dependencies.

`apps/web/src/app/globals.css` owns base controls, shared type, surfaces,
feedback, pressed, disabled, hover, focus and reduced motion states. Auth,
workspace and room styles live in the adjacent `auth.css`, `workspace.css` and
`room.css`. Native inputs, details, buttons and confirmations keep standard
keyboard behavior. Groups that select content use named buttons with pressed
state. A skip link reaches workspace content. The inbox supports Escape and
outside dismissal. The menu, selector, meeting forms and password validation
have explicit focus paths. Status and error messages remain in context.
No new command palette, custom select library or toast system was needed.

### Route changes

W and M have the same meanings as in the audit above.

|Surface|New behavior and retained boundaries|
|---|---|
|/|Open a workspace or paste a complete invitation. Only same-origin guest and registered join fragments in the existing formats are forwarded. No token is put in a query by the paste flow.|
|/sign-in, /sign-up|Focused form, separate social action, password visibility, mismatch focus, in-flight feedback and invitation-aware return. Ordinary sign-in now goes to workspaces. Better Auth still owns the session.|
|/forgot-password, /reset-password, /verify-email|Generic recovery feedback, early missing-token handling, explicit verification steps, existing resend endpoint and retry.|
|/invitations/accept, /account-closed, missing and error pages|Single-purpose layouts with recovery links, readable wrapping and safe error presentation.|
|/settings|Profile, Preferences and Privacy & data keep personal changes separate. Switching sections retains form drafts. File input focus, feedback and save states share the common controls.|
|/workspaces, /workspaces/new|Resolve membership before restoring a selection. Keep working if browser preference storage throws. Creation has a dedicated form.|
|W|Create or schedule where authorized, join by invitation, open upcoming occurrences and recently created meetings, then review activity. Failed upcoming loads have retry. Recent items use the existing newest-first endpoint with a five-item request.|
|W?view=collaboration, W?view=knowledge|Separate Tasks & files from Knowledge. Keep meeting/occurrence selectors, citations and publication scopes. Legacy home anchors for knowledge, files and tasks open the right view. Notifications route to the relevant context.|
|W/members|Shared workspace navigation, membership actions and explicit review before role changes. Personal spaces omit the organization members link.|
|W/settings, W/settings?view=integrations|Rename within workspace permissions. Load connection management only in the selected workspace view after membership resolves.|
|W/meetings|Directory with query, sort and cursor return, role-aware creation, readable meeting state, organizer and local time. Create meeting opens the form and focuses the title. A failed list request can be retried without resetting the filter.|
|M and occurrence query|Start and guest controls, room, meeting details and scoped work. Select an upcoming occurrence to edit. Management uses host or co-host role and eligible meeting state. The editor starts with the organizer's local date and time. Changes preserve occurrence and series version checks, cancellation confirmation and API re-fetch.|
|/join|Guest and registered paths keep separate credentials, admission states and recovery. Preview controls explain local media. Pending users see waiting information. Admission remains separate from connecting.|
|/meetings/[meetingId]/guests|Media session actions and the waiting list precede invitation administration. The room remains available on the host page. Waiting, admission and revocation use the existing API.|

### Meeting, consent and AI

- The room uses a stage, gallery or presentation filmstrip, controls and
  contextual panels. Participants and chat switch without losing the unsent
  message. Secondary device and sharing settings use disclosure. Leave is
  visually distinct. Controls wrap on phones, and labels reflect media state.
  Dense galleries and screen sharing use the width of each participant tile
  to place its name above status text. Names can truncate with a full title.
  Speaking, hand and microphone status wrap independently.
- The room header receives transcription status from the existing consent
  component through a portal. Unknown or stale state is labeled unverified.
  Consent and withdrawal stay in the room. Transcription, audible AI speech,
  indexing, memory and knowledge processing keep separate choices. No new
  capture, recording, listening, proactive behavior or inference was enabled.
- The public question area and private assistant have different labels and
  icons. Private conversation deletion requires confirmation. Response text
  preserves line breaks. Existing streaming, pending cancellation, recovery,
  citations, agent identity, read grants and server-reported availability
  remain in the feature components. The assistant uses the existing session
  and permissions. There are no generated examples in the application.
- The shared meeting work selector keeps editors mounted when hidden. This
  preserves synchronization, drafts and linked task creation. The optional
  All view remains available. Each host, registered and guest route supplies
  its existing set of components. Transcript targets select the transcript
  view without replacing the room. Authorization still happens on each API call.
- On a transient network failure the decision register clears stale data
  and retries a read once after 1.5 seconds. A new reconciliation or unmount
  cancels the timer. Server denials and writes stay outside this retry.
  Agenda refresh reports a failed read and clears the message on recovery.

### Collaboration, knowledge, integrations and administration

Task columns appear after the board loads. Search, ownership, filters, deadlines
and task actions keep their existing request shapes. The knowledge library
groups search, publication, meeting discovery and memory. Uploads, versions,
reviews, signed access, redaction and evidence still use their existing flows.
The UI never derives object visibility from a client workspace choice alone.

Connections, Approvals, Productivity, Activity and External meetings separate
discovery from action review. Switching sections keeps mounted forms and
existing refresh behavior. Failed connector refresh clears unavailable choices.
Provider-specific scope, destination, confirmation, history and result data
still come from connector contracts. Existing mock adapters and synthetic
imports remain labeled in those workflows. A queued or approved proposal
does not establish execution. Account deletion and export states stay in the
personal privacy section.

### File map

All UI paths below are relative to `apps/web/src`. The changed test files are
listed with the verification evidence.

|Area|Primary files|
|---|---|
|Foundations|The four stylesheets above, components/icon.tsx, components/theme-controller.tsx, packages/design-tokens/tokens.json and tokens.css at repository level|
|Entry and recovery|app/page.tsx, app/error.tsx, app/not-found.tsx, app/account-closed, app/verify-email, app/invitations/accept, components/auth-form.tsx, auth-shell.tsx, invitation-entry.tsx and lib/invitation-link.ts|
|Navigation and settings|app/settings, app/workspaces/[workspaceId] and its members and settings pages, components/workspace-shell.tsx, workspace-experience.tsx, notification-center.tsx, privacy-data-section.tsx and lib/workspace-api.ts|
|Meetings|app/join, app/meetings/[meetingId]/guests, lib/meeting-api.ts, components/meeting-experience.tsx, meeting-directory.tsx, meeting-detail.tsx, meeting-schedule-panel.tsx, registered-meeting-join.tsx, local-device-preview.tsx, meeting-media-connection.tsx, meeting-work.tsx, meeting-agenda.tsx and meeting-decisions.tsx|
|Scoped features|components/transcription-consent.tsx, meeting-assistant.tsx, private-assistant.tsx, workspace-collaboration.tsx, task-board.tsx, knowledge-library.tsx, integration-management.tsx and external-meeting-import.tsx|
|Guides|apps/web/README.md, docs/design/DESIGN_TOKENS.md and this review with the accompanying screenshots|

### Visual evidence and accessibility

Browser captures use local synthetic identities. The production-build checks
intercepted same-origin API calls, aborted external requests and returned a
denial for unhandled calls. Empty, long-name, member, failure and populated
variants were intentional. Only the room captures use the real local test
stack and SFU. The mobile room capture includes the Next development badge.

|Screen|Baseline|Redesign|
|---|---|---|
|Workspace, 1366×768|[Before](web-experience/before-workspace.png)|[After](web-experience/after-workspace.png)|
|Workspace, 390px dark|[Before](web-experience/before-workspace-dark.png)|[After](web-experience/after-workspace-dark.png)|
|Directory|[Before](web-experience/before-meetings.png)|[After](web-experience/after-meetings.png)|
|Guest pre-join|[Before](web-experience/before-join.png)|[After](web-experience/after-join.png)|
|Sign-in, 390px dark|[Before](web-experience/before-signin-dark.png)|[After](web-experience/after-signin-dark.png)|
|Account, 390px dark|[Before](web-experience/before-account-dark.png)|[After](web-experience/after-account-dark.png)|
|Entry, 390px dark|No comparable baseline|[Landing](web-experience/after-landing-dark.png) and [guest preview](web-experience/after-join-dark.png)|
|Workspace tools, 390px dark|Previously embedded on home|[Tasks and files](web-experience/after-collaboration-dark.png) and [knowledge](web-experience/after-knowledge-dark.png)|
|Synthetic access denials|No comparable baseline|[Consent status unavailable](web-experience/after-live-dark.png) and [connection status unavailable](web-experience/after-integrations-dark.png)|
|Upcoming schedule, mobile dark|No comparable baseline|[Error at 390px](web-experience/after-fail-dark.png) and [retry at 360px](web-experience/key-loading.png)|
|Two connected clients, camera off|No comparable live baseline|[1366px](web-experience/room-1366.png) and [390px](web-experience/room-390.png)|
|Keyboard and forms|No comparable baseline|[Mobile navigation](web-experience/key-nav.png), [weekly schedule](web-experience/key-schedule.png) and [co-host edit](web-experience/key-edit.png)|

The production preview was inspected with Chromium at widths 360, 390,
768, 1024, 1280, 1366, 1440 and 1920 CSS pixels in light and dark mode.
The laptop capture used 1366×768. The browser check measured document width
against viewport width, captured both themes and ran axe with WCAG 2 A, AA,
2.1 AA and 2.2 AA tags on the 1366px light and 390px dark views. Across
30 route and state combinations, including all 18 page entries, the 404
and co-host and participant branches, no unexpected page overflow or tagged
violations were reported. The 100-character name wrapped. The smoke run
recorded no uncaught page errors or application console errors. Expected
resource failures from deliberate HTTP denials were separated from application
exceptions. The local SFU interruption test deliberately causes failed
network requests while the server is unavailable.

Keyboard checks used Tab, Enter and Escape to enter and leave mobile
navigation, the workspace selector and inbox, enter and dismiss meeting
creation, and check focus restoration. Additional browser assertions covered
a wrong-origin invitation, weekly recurrence, schedule close, search and scope
URLs, old library and files anchors, password reveal and mismatch focus,
retained profile drafts, pending guest state, blocked preference storage,
co-host and attendee controls, cancellation dismissal and the occurrence
update payload. These are interaction samples. Automated accessibility
results cannot verify assistive technology announcements or every contrast
pair in live video.

A separate offline layout probe used the production stylesheet, the existing
`gridColumns` helper and synthetic camera-off markup. It exercised 1, 2, 6
and 16 tiles at all eight widths, with and without a presentation. A 100-letter
name and several simultaneous statuses exposed clipping inside narrow tiles
even when the document fit the viewport. The revised styles passed the 64
geometry checks. The permanent preview test includes small gallery and
filmstrip samples. This checks layout only. The real SFU run had two clients.

### Performance observations

These are single local production-build observations in the same route order
with a reused Chromium context and synthetic data. The baseline sampled
500 ms after load and the final suite waited for 500 ms of network idle.
Fixtures also evolved to cover additional responses. Height is document
scroll height at 1366×768. Requests count
intercepted API and event stream requests, including denials. Script KiB is
the rounded sum of encoded script resource sizes seen by the browser. This
is a sample of page activity, sensitive to route prefetch and timing. It
does not establish cold-load latency, Core Web Vitals or production capacity.

|Route|Height before → after in px|Requests before → after|Script KiB before → after|
|---|---|---|---|
|Workspace home|4,347 → 1,038|14 → 9|177 → 166|
|Directory|1,311 → 1,081|2 → 4|176 → 168|
|Scheduled detail|1,273 → 777|2 → 2|410 → 230|
|Live host detail before connecting|4,410 → 1,024|15 → 15|410 → 411|
|Personal settings|2,484 → 776|4 → 4|177 → 165|
|Workspace settings|1,765 → 768|11 → 6|187 → 166|
|Guest entry|1,215 → 783|1 → 1|370 → 375|

Workspace tools are loaded by view. Meeting detail defers media until needed.
The directory gained an inbox request and notification stream. Guest entry
still imports room support. Hidden meeting panels keep live subscriptions
and their initial requests. This trade-off preserves editor state when changing
views. The rail, control groups and video grid use CSS and existing room sizing
logic. No dependency was added.

### Security and regression coverage

- API ownership, Prisma data, RLS, Better Auth, guest tokens, processing
  policy, action idempotency, grants, protected storage and provider configuration
  are unchanged. Role-aware UI limits misleading affordances. API denial remains
  authoritative. Route fixtures exercised rendering and keyboard behavior only.
- The web browser suite exercises consent pending, withdrawal and retry,
  captions, public questions and cancellation, private assistant streams and
  identity cleanup, reminders, agent visibility, notification reconciliation,
  escaped hostile citation text, processing consent, redaction, memory grants,
  connector revocation, immutable action review, draft-only behavior, history
  and ambiguous execution results. Synthetic providers stay isolated.
- `apps/web/tests/experience.test.mjs` covers invitation rejection and exact
  fragments, scope navigation, unknown states, occurrence editing, meeting
  labels, mounted work views and transcript targeting. `workspace.test.mjs`
  adds unavailable storage. `knowledge-discovery.test.mjs` and `tasks.test.mjs`
  distinguish unknown from zero. The loaded zero is tested by the notification
  browser fixture and the loaded empty column by the meeting browser assertion.
- `integration-lifecycle-browser.node.mjs` uses an exact label for the artifact.
  `private-assistant-browser.node.mjs` tests dismissing and accepting deletion.
  `meeting-browser.assert.mjs` covers panel selection before collaborative edits.
  `meeting-media-browser.assert.mjs` waits for two tiles, switches panels, checks
  an unsent draft and tests reflow and leave access at all eight widths.
- `apps/web/package.json` exposes the optional production browser suite in
  `tests/experience-browser.node.mjs`. It starts and stops its own preview,
  checks route rendering, keyboard and form behavior, business request shapes,
  reconnection after an interrupted decision read and agenda refresh after
  an HTTP error. It can also save the screenshots above.
- The only change under `apps/api` is the test fixture in
  `tests/database/rls.test.mjs`. Its matching web and local SFU tests use
  53000 and 57880–57882 to avoid the development services on 3000 and
  7880–7882. Origin and invitation assertions still check the exact origin.
  Set `VAARTIVA_TEST_SCREENSHOTS` to a private scratch directory to capture
  the two synthetic room sizes during this optional media test.

### Validation commands and outcomes

Commands ran from the repository root unless otherwise indicated. The web
development smoke used `bun run --cwd apps/web dev -H 127.0.0.1 -p 4392`.
Production captures used `bun run --cwd apps/web build` followed by
`bun run --cwd apps/web start -H 127.0.0.1 -p 4391` and later the scripted
preview on an available port. Preview builds used an unused loopback
`API_INTERNAL_URL`. Playwright supplied synthetic responses. The separate
database suite used the real API against disposable local data.

- `TURBO_FORCE=true UV_OFFLINE=1 bun run check` passed, including
  `format:check`, `architecture:check`, all five lint targets, six type
  checks, five test targets and three production builds. Turbo reported
  zero cache hits for all four groups. The 285 passing tests comprised
  76 web, 178 API, 17 contracts, eight collaboration and six existing
  mobile tests. The build compiled web, API and collaboration. The unchanged
  OpenAPI definition produced two nonblocking `operation-2xx-response`
  warnings. The baseline integration fixture's ambiguous selector was
  resolved and that browser test passed.
- After the last tile CSS and browser test changes, focused Prettier and
  ESLint checks passed. `bun run --cwd apps/web build` succeeded again.
  `VAARTIVA_TEST_SCREENSHOTS=/tmp/vaartiva-review bun run --cwd apps/web test:experience`
  passed 38 of 38 with no skips, counting the parent test, 30 route states
  and seven interaction or layout checks. The suite verified 480 combinations
  of viewport, theme and page state. Axe sampled two combinations per state
  and selected open forms, panels and loading states. Earlier preview runs
  caught a test that counted the Next route announcer as a schedule error
  and a double-handled synthetic request. The final test checks alerts
  within the schedule and main region, with a single handler for the retry.
- A local Bun comparison checked 14 layout, media and overlay values across
  the JSON and CSS adapter and resolved all 53 distinct `--v-*` references
  in the web stylesheets. `git diff --check` passed. All linked screenshots
  use synthetic accounts.

#### Database and multi-client checks

The test setup used isolated PostgreSQL with pgvector, Moto, the repository's
ClamAV test fixture, `uv run --directory services/ai-worker --locked python tests/wait_for_test_scanner.py`
and `LIVEKIT_TEST_IMAGE=livekit/livekit-server:v1.13.10`. Only the scratch
database received test roles and migrations. Test containers were stopped
after the runs. The development stack and its data were left in place.

- `taskset -c 0-3 bun run db:test` passed 125 of 127 tests. The agent voice
  concurrency case returned `AI_STATE_CHANGED`. A browser waiting for an
  accepted decision after going offline timed out. The second client showed
  a failed read. That finding led to the retry and agenda recovery changes
  described above. The timing of the failure varied across runs.
- On a fresh database, `node apps/api/scripts/provision-test-roles.mjs`
  at the root followed by `node --test --test-concurrency=1 tests/database/agent-floor.test.mjs tests/database/rls.test.mjs`
  from `apps/api` passed both files after the recovery changes. The original
  assertions and time limits remained in place. The three-client run reported
  decision recovery in 253 ms, successful notes restore and a 390px mobile
  check. Two local LiveKit clients recovered after a server interruption
  in 20.5 seconds with the microphone muted and camera off. These are single
  local observations with synthetic media devices.
- The final full run, `taskset -c 0-2 bun run db:test`, passed **126 of
  127**, with no skips. RLS, guest and membership restrictions, connector
  approval paths, knowledge, consent, migration and multi-client checks
  passed. Decision recovery took 199 ms. Notes restored and the two media
  clients recovered in 15.5 seconds. The one failure was the simultaneous
  agent speech request in `apps/api/tests/database/agent-floor.test.mjs:155`.
  It again received HTTP 409 with `AI_STATE_CHANGED` from the API. This
  test calls the backend directly. Its implementation, the assistant
  services and the database code are unchanged from the original checkout.
  The isolated pass did not resolve the failure under concurrent execution.
- Earlier attempts also encountered assistant lease and stream failures,
  migration and media timeouts during concurrent runs and interrupted
  processes. Subsequent runs covered those cases successfully. No backend
  cause was established and no lease, migration, permission, timeout or
  media policy was changed to obtain a passing result.

### Verification limits

- Chromium ran on Linux with reduced motion in the production preview. The
  viewport checks do not cover physical phones, other browser engines, a
  screen reader, every OS permission dialog or every combination of account
  and workspace policy. The axe checks are a regression signal. Formal
  WCAG 2.2 AA conformance is unverified.
- The media exercise used browser test devices, two clients and a deliberate
  server interruption. Real display capture, a large connected audience,
  prolonged packet loss and production load remain unverified. Neither
  screenshot geometry nor local script sizes measure production latency.
- No real Google login, third-party delivery, hosted inference, live speech
  processing or recording was requested from an external service. The
  checks used local services, deterministic test adapters and intercepted
  data. No deployment or production migration was run.
- Advanced editors, permission reviews and provider forms retain their
  domain-specific flows. Their shared styles, navigation and visibility
  changed. The route inventory and selected browser flows do not establish
  that every permission-dependent modal and provider result was exercised.

### Merge readiness

**Ready for review. Hold merge until the database failure is resolved or
explicitly triaged by the backend owner.** The web build, regular tests and
local meeting checks support review of the redesign. The full database
suite still exits with an error. Investigate the simultaneous speech requests
and capture the underlying database error before considering changes to the
assistant's state checks. A passing isolated run alone gives insufficient
evidence for that change. The local checks also leave real device and
assistive technology review outstanding.
