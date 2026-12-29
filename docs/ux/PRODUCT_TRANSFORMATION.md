# Vaartiva product transformation

[Browser gallery](product-transformation/README.md) · [Meeting architecture](../architecture/meeting-management.md) · [Contrast measurements](../design/CONTRAST_REPORT.md)

## Executive summary

Workspace home now answers three immediate questions. Which meetings are active? What is next? What needs follow-up? The compact welcome and action row span the workspace. A live strip and dated schedule sit alongside open tasks and recent activity. Recent meetings lead to the same hub as the directory, schedule and notifications.

The workspace and one meeting tab carry the normal journey. The hub starts in preparation, moves to a private device check and hosts the live room, collaboration panels and departure. A call clock now follows the actual media room even when a manager has left the underlying business session open for days. The host can leave personally or end the session for everyone. The exit view checks access before offering rejoin and shows where the tab will go in 60 seconds.

## Discovery and design decisions

I inspected the working tree and existing implementations before editing. The workspace already contained uncommitted changes, including the earlier [meeting overhaul](MEETING_WORKFLOWS.md), guest and reaction work and local Compose fixes. I kept those changes. The baseline included eight earlier user screenshots, fresh production-page captures and the previous local live-room captures. The latest brief referred to four additional images that were not attached separately.

I reviewed the root and web coding instructions, [PRD](../PRD.md), [MVP scope](../MVP_SCOPE_CONTRACT.md), [architecture index](../architecture/README.md), [ADRs 0001–0009](../architecture/adr/), [meeting management](../architecture/meeting-management.md), [guest access](../architecture/guest-access.md), [authorization and RLS](../architecture/authorization-and-rls.md), [collaborative workspace](../architecture/collaborative-workspace.md), [dedicated meetings](DEDICATED_MEETINGS.md), [meeting interactions](MEETING_INTERACTIONS.md), [brand](../design/BRAND_FOUNDATIONS.md), [design tokens](../design/DESIGN_TOKENS.md), [accessibility](../design/ACCESSIBILITY.md) and [local startup](../../infra/README.md). ADR-0003 governs package location. The API retains Prisma and migration ownership.

Code traced included the Next route tree, shared layouts and theme controller, workspace shell and directory, launch and invitation handlers, lobby, guest and registered admission, LiveKit connection owner, lease and handoff paths, room reducer, panels, work editors, meeting API client, lifecycle SQL, media service and routes, credentials, session overview, OpenAPI, reaction exports, browser fixtures and database harness. I also checked the installed Next guidance and the running Compose services.

The audit led to a sequence of changes. Establish the baseline, unify the palette and hierarchy, fix tab ownership, make everyday controls visible, separate call time from lifecycle time, then test navigation and recovery in real browsers. The second visual pass removed duplicate host information, shortened the phone overview, corrected the workspace switcher and settings navigation, grouped in-call work controls and gave the countdown a theme-aware progress line.

- [Google Meet layout guidance](https://support.google.com/meet/answer/10550593?hl=en) informed the separation of presentation space, camera tiles and always-available controls.
- [Teams meeting notes](https://support.microsoft.com/en-us/teams/meetings/take-meeting-notes-in-microsoft-teams) informed continuity of collaborative work before, during and after the call.
- [Slack navigation preferences](https://slack.com/help/articles/212596808-Adjust-your-sidebar-preferences) informed the compact workspace rail and persistent access to search.
- [WAI dialog guidance](https://www.w3.org/WAI/ARIA/apg/patterns/dialog-modal/) informed focus restoration, explicit dismissal and the separate termination confirmation. The room uses a group of native buttons with normal tab order. Panels stay non-modal.

## Page coverage and UX audit

The table distinguishes browser coverage with synthetic API responses from the local multi-client run against the real API. Reference images are linked in the [comparison index](product-transformation/README.md). A rendered page alone cannot establish that an external provider works.

| Route or feature | Problem and change | Verification and scope |
| --- | --- | --- |
| `/` | Unbalanced public actions. Separate invitation form and foreground workspace action with a consistent branded surface. | Both themes, invitation validation and popup fallback |
| `/sign-in`, `/sign-up` | Dense entry forms. Contained form, distinct account scene and clearer action contrast. | Render and keyboard checks. Local sign-in exercised by the integration harness |
| `/forgot-password`, `/reset-password`, `/verify-email` | Recovery copy competed with fields. Shared entry structure and status hierarchy. | Route fixtures. External email delivery untested |
| `/account-closed`, `/invitations/accept`, fallback and error states | Weak separation of message and recovery actions. Common surfaces and responsive typography. | Closed, invalid invitation and missing routes rendered |
| `/workspaces` and `/workspaces/new` | Low workspace context. Active rail, switcher, account menu, organization form and retained redirects. | Switching, keyboard navigation, personal bootstrap and organization creation covered across web/API tests |
| `/workspaces/[workspaceId]` | Upcoming work was secondary, and abandoned sessions looked active. Full-width actions, live connection hint, dated preparation links, deadlines, activity and history. | Populated, empty, failure, long-name and non-creator fixtures. Completion checked against local records |
| Workspace search and notifications | Repeated meeting links could create more tabs. Shared launch handling and contextual activity icons. | Search, shortcut, inbox, collapsed navigation and focus return |
| `…/members` | Member and invitation actions had little hierarchy. Shared rail and member surfaces. | Invite dialog, role selection and cancellation |
| `…/meetings` | Directory and Home had different entry points. Filtered list retains its sort order and opens the hub. | Search, filters, retries, deep links, repeated clicks and blocked windows |
| Creation, scheduling and occurrences | Separate entry actions obscured the next step. Cohesive action row, dated preparation link, distinct occurrence management. | One-time credential handling, recurring editor, co-host edit and attendee restrictions |
| `…/meetings/[meetingId]` | Flat facts and two levels of tool selection. Context header, organizer and role, schedule, invitations, direct work rail and separate join step. | Hub overview, keyboard navigation, in-place attendees, role and occurrence checks |
| `/meetings/[meetingId]/guests` | The host could launch an extra room. Same-tab device check, retained direct link and admission controls. | Queue, stale request handling, denial and cancel |
| `/meet/[meetingId]` | Third tab and minimal orientation. Contextual lobby, private device preview, account and cancel link. | Permission and consent checks, reload, role restrictions and local media |
| `/join` | Guest and member entry lacked consistency. Shared preview and waiting design with separate admission and terminal states. | Named guest, empty name, waiting, denial, approval, restricted membership, departure and redirects |
| Live room and presentation | Frequent controls were buried. Grouped desktop controls, smaller-screen overflow, stronger stage, call time and title details. | Multi-client camera, microphone, screen share, pinning, reconnect, handoff, hand raise and speaker border |
| People, chat, polls and reactions | Generic picker hid the purpose of each panel. Fixed heading, count, close, direct controls and retained draft state. | Guest moderation, long roster, retries, synchronized chat and emoji, final vote and results |
| Agenda, notes, decisions, tasks, files, whiteboard and transcript | Nested groups obstructed work. One-level tool navigation with mounted editors, scoped meeting search and authorized evidence. | Live panel switches retain media. Shared note recovery, decision synchronization, task updates, file handling and whiteboard tests. Transcript display uses synthetic segments |
| Captions, assistant and consent | Important tools required extra navigation. Direct controls for eligible users, separate privacy and processing settings. | Consent, failed revocation recovery, public/private separation and restricted AI tests. No paid providers |
| Departure and completed sessions | Generic leave page, hidden host action, no redirect. Split exit, separate confirmation, authorized outcomes and deadline. | Local host, attendee and guest clients, terminal and voluntary exits, recovery, rejoin checks and history |
| `?view=collaboration` | Scope and filters blended into the task board. Distinct scope, filter surface, task board and file views. | Board, filters and file deep links. API authorization and object storage exercised locally |
| `?view=knowledge` | Search controls and empty states competed. Clear scope, filters, library and upload surface. | Populated and empty library, filtering, upload dialog, deletion history and evidence fixtures |
| `/settings` | Profile and account controls lacked a common frame. Local navigation and profile surface. | Account routes, privacy and preferences fixtures |
| `…/settings` | Identity and management actions blended together. Distinct workspace properties and icon navigation. | Owner and member layouts, keyboard access |
| `…/settings?view=ai` | Dense governance settings. Section hierarchy, policy context and retained availability explanations. | Manager confirmation, member disclosure and restricted provider paths |
| `…/settings?view=integrations` | Nested destinations and low visual separation. One settings destination, provider catalog and management views. | Legacy route redirect, disabled and simulated states, filtering, approval and recovery fixtures |

## Meeting navigation and lifecycle

### Two-tab journey

`WorkspaceShell` intercepts ordinary same-origin workspace meeting links through `openWorkspaceMeeting`. It creates a blank window synchronously, clears its opener, replaces the blank history entry and holds the window handle in the originating document. Repeating a link focuses the matching hub or live room. Modified clicks retain browser behavior. If opening a window is blocked, the current tab navigates directly. Reloading the original workspace loses its window handles. A user-opened window or another browser cannot be reliably rediscovered. No invitation credentials, messages or tokens are exchanged between the two tabs.

`MeetingLaunch` pushes the existing `/meet` URL with the occurrence where applicable. Preview requests no device access until the user chooses a device. Existing `/join` links continue to use guest or registered admission. `MeetingMediaConnection` owns the room across participant, chat, work and assistant transitions. The title opens a local information dialog. No collaboration tool opens another meeting tab. Ordinary invitees still require valid admission.

### Why 49 hours appeared

A local read-only inspection found an open media session roughly 49.3 hours old, three logical connection records, **zero valid leases** and **zero LiveKit rooms**. The schedule migration reuses a business session until explicit completion. Releasing the final connection can leave the session in progress. The old timer subtracted the stored session start from the current time, counting the empty interval. The issue was independent of the meeting creation date and duration formatting.

The API now checks the configured LiveKit room's creation time after an owned connection succeeds. It records the call origin separately from the lifecycle start. Normal heartbeats return database time and the current call origin. The browser uses `performance.now()` between synchronizations. Missing clock data prompts another synchronization. The same provider room keeps its clock, including calls longer than a day. A later room gets its own clock once the reconnect window has passed. A different room created within **90 seconds** of the last observation counts as recovery. That duration is a design choice based on three lease periods. A very quick fresh call can therefore retain the previous clock, and a prolonged SFU outage that destroys the room can start a new clock. The rule never finalizes a business session.

A host's personal Leave releases that connection. The host-only split control opens a dismissible menu. End requires explicit confirmation and the expected session ID. Existing API management permissions, including co-host authority, remain unchanged. The API's serialized end, audit trail, notes checkpoint and room deletion still determine finalization. Sessions without historical provider timing show a separately labeled session duration. No historical times were guessed.

`DepartureSummary` checks the same session's current eligibility without minting a token, then checks again on rejoin. Valid rejoin returns to preview with publishing off. Timers update on focus, visibility and pageshow, and history replacement removes obsolete departure views. The normal destination is the known workspace or the workspace selector when there is no authorized workspace reference. Guests return to `/`. A denied request, expired access or an interrupted connection retains its own recovery UI. A temporarily suspended browser runs redirect logic when it can execute again.

## Engineering and operations

- `packages/design-tokens` contains the updated JSON and CSS palettes. `apps/web/src/app/surfaces.css` adapts the shell, forms, meeting layouts, controls and motion. [38 contrast pairs](../design/CONTRAST_REPORT.md) were recalculated for both themes.
- `apps/api` adds `20270313000000_live_call_clock`, three nullable fields and two scoped SQL functions. Persistence lets another client and a later history view share a clock after browser reload or provider room deletion. The earlier session overview stays intact. No data reset, historical rewrite, worker change or new processing permission was required.
- `media.routes.ts` and `media.service.ts` extend registered and guest heartbeats with optional `clock=1` and add a read-only `media-session/current` eligibility endpoint. Meeting listings expose a limited connection hint. Session overview adds `callStartedAt`. OpenAPI and generated types reflect these changes. Existing LiveKit and collaboration event contracts are unchanged.
- The running local database at `127.0.0.1:5433/vaartiva` had one pending migration. I applied it using the repository's migration workflow and verified all 105 were current. Production was untouched. Another environment needs its migration owner to review and deploy the additive schema before the updated API. For rollback, revert the application first and leave the nullable fields in place. Any eventual removal requires a separately reviewed forward migration and preservation of clock history.
- All nine local Compose services reported healthy. Workspace, meeting and API health requests returned HTTP 200. The running web container resolved `@vaartiva/contracts/reactions` with all seven entries. No extra sound assets are needed. The existing local Web Audio cues require browser interaction. Existing provider configuration, workspace approval, consent and retention gates still apply.

## Validation record

The baseline production-page test passed 53 checks before this work. The final run passed all 54. The web browser suite initially failed to open local listeners and Chromium inside the sandbox. The rerun with local browser and loopback access passed. The API, browser and database tests executed against local or synthetic services.

| Command | Observed result |
| --- | --- |
| `bun run --cwd packages/contracts generate` and `bun run --cwd packages/contracts generate:check` | Generated and up to date |
| `bun run --cwd packages/contracts lint` | Passed with two existing warnings about missing 2xx responses on disabled Zoom RTMS activation and the OAuth redirect callback |
| `bun run --cwd packages/contracts test` and `bun run --cwd packages/contracts typecheck` | Three test files passed and TypeScript passed |
| `bun run --cwd packages/design-tokens typecheck` | Passed |
| `bun run --cwd apps/api build`, `bun run --cwd apps/api validate`, `bun run --cwd apps/api typecheck`, `bun run --cwd apps/api lint` | Passed, including Prisma client generation and schema validation |
| `bun run --cwd apps/api test` | 182 passed |
| `bun run --cwd apps/api migrate:status`, `bun run --cwd apps/api migrate:deploy`, `bun run --cwd apps/api migrate:status` | One pending local migration applied. Current afterwards |
| `bun run --cwd apps/web typecheck`, `bun run --cwd apps/web lint`, `bun run --cwd apps/web build` | Passed, including the final production build |
| `bun run --cwd apps/web test` | 87 passed across 36 files |
| `VAARTIVA_TEST_SCREENSHOTS=/tmp/vaa-after bun run --cwd apps/web test:experience` | 54 passed. Both themes at widths 360, 390, 768, 1024, 1280, 1366, 1440 and 1920 |
| `cd apps/web && VAARTIVA_TEST_SCREENSHOTS=/tmp/vaa-after node --test tests/meeting-panels-browser.node.mjs tests/transcription-consent-browser.node.mjs` | Two passed |
| Disposable database harness below | One integration suite passed. Three independent meeting clients plus additional guest contexts. LiveKit restart recovered in 14.47 seconds in the final run |
| `bun run prettier --check` on affected sources, tests and OpenAPI, plus `git diff --check` | Passed |

The baseline used `VAARTIVA_TEST_SCREENSHOTS=/tmp/vaa-before bun run --cwd apps/web test:experience`. The local integration command used a private temporary environment with a loopback `TEST_DATABASE_URL` ending in `_test`, isolated Moto object storage and `LIVEKIT_TEST_IMAGE=livekit/livekit-server:v1.13.10`. The API and collaboration service must be built for that harness. It creates an isolated database and owns a separate local SFU. Set `tmpdir` to an equivalent private environment directory for a rerun.

```sh
cd apps/api
node --env-file="$tmpdir/test.env" scripts/provision-test-roles.mjs
VAARTIVA_TEST_SCREENSHOTS=/tmp/vaa-after node --env-file="$tmpdir/test.env" --test --test-reporter=tap tests/database/rls.test.mjs
```

### Acceptance evidence

| Scenarios from the brief | Tests and evidence |
| --- | --- |
| 1–4, 25, 27–30 | `experience-browser.node.mjs` checks the hub popup, cleared opener, reuse, same-tab join and cancel, original directory filters, blocked window fallback, responsive bounds, keyboard and focus. The gallery covers both themes and dense, empty and error states. |
| 5–11 | `meeting-browser.assert.mjs`, `meeting-media-browser.assert.mjs` and `meeting-panels-browser.node.mjs` cover direct work, agenda, tasks, notes, fixed panel heading, chat drafts, an attached tile surviving switches, poll vote, emoji delivery and a guest admitted in a connected call. |
| 12–13 | `rls.test.mjs` seeds a 48-hour stale observation and an uninterrupted 26-hour room. Wrong ownership fails. The browser checks a fresh clock, refresh, skew, a shared room and SFU restart. `meeting-engagement.test.mjs` checks hour rollover and 25-hour display. |
| 14–18 | Host leave keeps the other client connected. End removes the guest room, preserves final timing and notes, and updates history and Home. The API rejects an ordinary participant and serializes concurrent end requests. |
| 19–24 | The local browser run advances wall time and dispatches visibility change. It checks guest home, authenticated workspace, rejoin cancellation, no rejoin on termination and connection release. Media uses synthetic devices. |
| 26 | Workspace policy fixtures, API tests, assistant audience checks and consent browser tests run without activating external providers. |

## Limits and manual requirements

The [gallery](product-transformation/README.md) contains 73 current views and 67 matching earlier captures. Six new or changed views have no comparable saved baseline, including the new menu, details dialog and countdown states. The browser harness uses synthetic records. I did not test physical-device release indicators, mobile Safari, Firefox, screen readers, real background suspension, external email delivery or production provider accounts. Long and stale sessions were simulated using controlled timestamps. No paid AI, transcription, external integration or production deployment was attempted. No credentials or sample customer content are included.
