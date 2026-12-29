# Vaartiva meeting workflows

The [product transformation report](PRODUCT_TRANSFORMATION.md) supersedes the navigation, call clock and departure descriptions here. These captures document the prior design.

[Coverage](#coverage-by-request) · [Decisions](#ux-and-architecture-decisions) · [Screenshots](#visual-evidence) · [Setup](#required-local-setup) · [Validation](#validation) · [Limits](#remaining-limits)

## Executive summary

The workspace now prioritizes active calls, the schedule, recent meetings and open work. A host can open a meeting in a separate tab, check devices, review privacy, admit a guest, run a poll and end the session without leaving the call to manage it. The detail page keeps authorized records available after the session ends. The web client and API preserve existing roles, guest restrictions and consent decisions.

The main lifecycle issue was the difference between leaving a room and completing a session. An explicit host action now closes a specific session, including from its detail page after everyone has left. An abandoned session can still stay in progress until a manager ends it. The current system has no approved automatic close rule or reliable continuous presence signal.

## Audit and implementation order

Reviewed the root and web coding instructions, repository layout and current changes before editing. Traced the [PRD](../PRD.md), [MVP scope](../MVP_SCOPE_CONTRACT.md), [architecture index](../architecture/README.md), [ADRs 0001–0009](../architecture/adr/), [meeting management](../architecture/meeting-management.md), [guest access](../architecture/guest-access.md), [authorization](../architecture/authorization-and-rls.md), [collaboration and VRT-082](../architecture/collaborative-workspace.md), [transcription](../architecture/transcription-pipeline.md) and [workspace AI policy](../architecture/workspace-ai-governance.md). Reviewed [brand](../design/BRAND_FOUNDATIONS.md), [tokens](../design/DESIGN_TOKENS.md), [accessibility](../design/ACCESSIBILITY.md), [dedicated meetings](DEDICATED_MEETINGS.md), [room interactions](MEETING_INTERACTIONS.md) and the installed Next.js App Router and CSS guidance.

Work proceeded from baseline captures and shared surfaces through workspace entry, the live room, lifecycle, sounds and interactions, then settings, integration assets and verification. The web app owns presentation and media attachment. The API owns persistence, credentials, authorization and lifecycle. The collaboration daemon retains notes fencing. Changes to processing workers and native clients were outside scope.

### What the eight supplied screenshots showed

| Image | Route and problem | Code and state traced |
|---|---|---|
| 1 | `/meet/[meetingId]` showed a camera-off icon, repeated device information and no visible identity | `MeetingLobby` reads the profile, workspace, meeting and occurrence. `LocalDevicePreview` owns local capture. `MeetingMediaConnection` requests credentials only on entry. |
| 2 | Privacy and AI opened one dense side panel | `MeetingTools` separates `TranscriptionConsent`, `AssistantSpeechConsent` and facilitation controls from the capability catalog. The capture and assistant status APIs remain authoritative. |
| 3 | `/workspaces/[workspaceId]/meetings/[meetingId]` hid important facts and exposed ten competing destinations | `MeetingDetail`, `WorkspaceMeetingWork`, `MeetingWork` and `MeetingKnowledgeSearch` use the meeting, occurrence, collaboration and knowledge APIs. |
| 4 | An empty waiting room consumed a full dock while the toolbar and header competed for space | `MeetingToolbar`, `MeetingPanel`, `MeetingPeople` and `useWaitingRoom` consume guest and registered admission snapshots, events and retries. |
| 5 | A camera track obscured the speaker highlight above the footer | The room tile overlay in `call.css` follows LiveKit speaker state from `MeetingMediaConnection`. The overlay sits above media and preserves geometry. |
| 6 | `/join` accepted an empty display name and showed an inconsistent placeholder | The guest page and shared preview reserve space for identity and validate before guest redemption. |
| 7 | Typing a name changed the visual composition and removed camera status | The same guest state now updates the avatar in place. The test compares field bounds before and after typing. |
| 8 | `/workspaces/[workspaceId]` featured artwork, buried live actions and duplicated Integrations | `WorkspaceShell`, `MeetingExperience`, `LiveMeetings`, `OpenTasks` and `NotificationCenter` use directory, schedule, task and activity data. Settings owns integrations. |

## Coverage by request

Completed describes the implemented web behavior and the evidence below. Partial items identify a specific limit.

| Brief | Status | Outcome |
|---|---|---|
| 1–2. Product and repository review | Completed | Traced routes, policies, database functions, event contracts and tests. Captured a local baseline with synthetic data. |
| 3. Visual system | Completed | Existing neutral and rose palettes, shared tokens, a blue speaking treatment, restrained surfaces and responsive layouts. Removed the dashboard illustration. |
| 4. Authenticated entry | Completed | Named camera-off avatar, microphone state and meter, device settings, supported speaker selection, permission feedback and local capture cleanup. |
| 5. Privacy and AI | Completed | Distinct dialogs. Purpose-specific decisions and expandable disclosures stay separate from assistant actions, capability availability and session state. Sensitive consent grants require confirmation. |
| 6. Interaction surfaces | Completed | Shared `SurfaceDialog`, in-flow docks, anchored reactions, notification actions and caption overlay. The room owner remains mounted while switching tools. |
| 7. Meeting hub | Completed | Visible facts, role-aware actions, occurrence navigation and four work groups. The manager count describes logical connection records. Invitations are issued through attendee management. |
| 8. Browser navigation | Completed | Separate details and meeting tabs, return links with directory filters, opener isolation, direct links and a blocked-window fallback. Guests enter directly. |
| 9. Navigation | Completed | Shared workspace context, mobile navigation and search, one settings destination and a compact call header. Existing sign-in and recovery routes keep their specialized layouts. |
| 10–11. Admission and guest experience | Completed | Embedded host controls, actionable arrivals, a combined People dock, stable preview, validation, wait, cancellation, admission and denial. Member requests are pending-only under the existing host API. |
| 12–13. Room, speaker and tools | Completed | Stable microphone, camera, sharing and leave actions. Secondary tools move into More actions. Full blue speaker border plus activity icon, responsive gallery, screen sharing and expanded whiteboard area for collaboration. |
| 14. Duration | Completed | Actual session time, correct hour and day boundaries, visibility refresh and persisted final duration. |
| 15. Sound | Completed | 18 original synthesized effects, gesture activation, categories, volume, preview, replay protection and silent fallback. Physical audio-device quality remains unverified. |
| 16. Reactions | Completed | Seven permitted emoji, server-attributed packets, local feedback, expiry, bounded rate and queue, reduced motion and reconnect cleanup. |
| 17. Polling | Partially completed | Draft, edit, preview, launch, notify, vote, close, cancel and authorized results reuse VRT-082. Live ballot counts are withheld by the existing policy. Hosts see poll state and deadlines while voting is open. |
| 18. Session lifecycle | Completed | Explicit end, retry handling, concurrent manager protection, room shutdown and retained work. Automatic closure was evaluated and left off under the current policy. |
| 19. Dashboard | Completed | Real active, upcoming and recent meetings, task links, activity, empty and retry states. |
| 20. Integrations | Completed | One management destination with legacy redirect, local marks, status, scopes and approval boundaries. |
| 21. AI governance | Completed | Grouped controls, reasons for restrictions, role-aware editing, confirmation and policy history. |
| 22–23. Accessibility and responsive behavior | Partially completed | Keyboard, focus, reduced motion, axe, width sweeps and real call checks passed. Independent screen-reader, physical-device and cross-engine validation remain open. |
| 24–25. Engineering and phases | Completed | Existing owners and contracts, one additive read function, focused tests, no new runtime dependencies. |
| 26–27. Quality and evidence | Completed | All 28 scenarios mapped below. Before captures apply where the old experience existed. |
| 28–30. Boundaries and handoff | Completed | Local synthetic verification and setup guidance. No deployment, production migration, external processing, paid call or policy change. |

## UX and architecture decisions

- **Workspace and tabs.** Native detail links use `target="_blank"` and `noopener noreferrer`. `useMeetingWindow` gives the host launch control a reusable window handle, clears its opener and offers a same-tab link if blocked. The original tab retains navigation and filters. Guest links continue through `/join`. The registered invitation flow retains admission and handoff checks. A workspace role alone cannot open a host room.
- **Meeting hub.** Overview and schedule stay visible. Preparation contains agenda and files. Collaboration contains notes, whiteboard and polls. Outcomes contains decisions, tasks and transcript controls. Resources scopes existing knowledge search to the meeting and links to the broader library. The phone picker reaches the same tools. Scheduled work stays associated with the selected occurrence.
- **Focused tasks.** Privacy, AI tools, device choice, attendee management, poll composition and termination each need a focused decision, so they use the shared dialog. The privacy view distinguishes current processing from consent and exposes eligibility, provider, retention and withdrawal details. Opening the capability catalog grants no permission. Ongoing assistant conversations, transcripts, People, chat, poll voting and work stay in the dock. Whiteboard can use more room. A narrow screen dedicates the content area to the chosen panel while preserving call controls.
- **Admission.** `MeetingGuestsExperience` also serves the legacy `/meetings/[meetingId]/guests` route. The shared queue merges pending member and guest requests, refreshes on events and falls back to periodic reads. Decisions recheck the API. Guest history and one-time invite actions stay with managers. The guest submission gate rejects blank names, embedded control characters, format-only names and overlong input. Admission precedes authorized media.
- **Lifecycle.** See [session and event contracts](../architecture/meeting-management.md#current-web-entry-session-state-and-live-interaction). `meeting.service.ts` and `media.service.ts` return a scoped session projection via `session-overview.ts`. Existing tables contain the required data but direct reads would expose private state. A narrow SQL function avoids new tables and backfill. Server-backed timestamps drive `CallTime`. Start and end accept optional expected occurrence and session IDs. `EndSessionDialog` names the consequence, preserves future occurrences and surfaces a durable-only notes checkpoint warning. The active room reacts to disconnection. Workspace views resync on focus, visibility, online and a 30-second visible-tab interval.
- **Real time.** `engagement.routes.ts` and `engagement.service.ts` add `POST /meetings/{meetingId}/reactions` and `POST /guest/meetings/{meetingId}/reactions` behind the existing web proxy. `@vaartiva/contracts/reactions` defines the payload and receiver checks. The web client allows one send per second and tracks up to 96 IDs and eight simultaneous reactions, one per sender. The API limits five requests per five seconds. LiveKit loss is acceptable for ephemeral reactions. Poll results, chat and hand state continue using their existing API paths.
- **Poll privacy.** The dock uses `MeetingPolls` only for the authorized durable meeting roster. Guest admission and temporary admission alone do not confer ballot access. Draft preview, selection limits, final submission and deadlines use the existing policy. `AFTER_CLOSE` exposes counts after closing to eligible members. `HOST_ONLY` restricts them to managers. Participant-anonymous ballots hide identities from participants and hosts through the API. Database administrators can correlate records. Named ballots require explicit inspection and the authorized audience.
- **Sound.** `apps/web/src/lib/sounds.ts` generates one short, damped oscillator sweep per effect. The code is original to this change. No audio asset, music, download, license purchase or provider is needed. `SoundController` initializes on a gesture. `SoundSettings` is reachable through account settings and More actions. The default volume is 35%. The two categories are meeting and workspace. The browser destination is the only output. The application does not connect cues to capture, recording, transcription or assistant tracks.
- **Deduplication.** Gesture and autoplay failures fall back to visual feedback. Cooldowns are 320 ms globally and 1.6 seconds per cue. Opaque event IDs use a bounded 120-second browser ledger with Web Locks where available. Reconnect handling remembers returning logical identities for 60 seconds even if LiveKit assigns a different SID. A deliberate rapid rejoin can also be quiet. Initial roster hydration is silent. Restricted storage or missing lock support limits coordination across tabs.
- **Settings and assets.** `?view=integrations` on the workspace redirects to `/workspaces/[workspaceId]/settings?view=integrations`. `ProviderConnections` keeps disabled, simulated and available states distinct. All nine marks load from `apps/web/public/providers`. Google Calendar, Drive, Meet, Gmail and Zoom use flat artwork from [SVG Logos](https://github.com/gilbarbara/logos) via [Iconify logos 1.2.4](https://www.npmjs.com/package/@iconify-json/logos/v/1.2.4). Jira uses the existing [Simple Icons](https://github.com/simple-icons/simple-icons) silhouette in brand blue. The GitHub, Notion and Slack files were retained. The icon collections use CC0. Provider names and marks belong to their owners. This records provenance and does not imply endorsement or provider activation.

| Sound category | Event IDs |
|---|---|
| Meeting | `joined`, `left`, `arrived`, `departed`, `request`, `admitted`, `hand`, `chat`, `poll`, `results`, `interrupted`, `restored`, `ended` |
| Workspace | `notification`, `assigned`, `reminder`, `success`, `attention` |

## Visual evidence

These are browser captures of local pages. The workspace and settings tests use synthetic HTTP fixtures. Live room captures use the local API, database, LiveKit and synthetic camera and microphone inputs. The green test pattern is Chromium's fake camera. Data and viewport sizes can differ across runs. The named guest baseline uses the original source at `7acd629` and a synthetic name. No personal screenshot, real camera or credential is included. New view means that exact in-call interaction or surface had no separate baseline capture. The previous shared AI drawer and standalone guest manager are shown for comparison.

| Workflow | Before | After |
|---|---|---|
| Workspace home | [before](meeting-workflows/before-workspace.png) | [after](meeting-workflows/after-workspace.png) |
| Workspace home, dark phone | [before](meeting-workflows/before-workspace-phone.png) | [after](meeting-workflows/after-workspace-phone.png) |
| Mobile navigation | [before](meeting-workflows/before-navigation.png) | [after](meeting-workflows/after-navigation.png) |
| Meeting hub | [before](meeting-workflows/before-overview.png) | [after](meeting-workflows/after-overview.png) |
| Meeting hub, dark phone | [before](meeting-workflows/before-overview-phone.png) | [after](meeting-workflows/after-overview-phone.png) |
| Manage invitations | [before](meeting-workflows/before-attendees.png) | [after](meeting-workflows/after-attendees.png) |
| Signed-in preview | [before](meeting-workflows/before-preview.png) | [after](meeting-workflows/after-preview.png) |
| Signed-in preview, dark phone | [before](meeting-workflows/before-preview-phone.png) | [after](meeting-workflows/after-preview-phone.png) |
| Guest before typing | [before](meeting-workflows/before-guest-blank.png) | [after](meeting-workflows/after-guest-blank.png) |
| Guest after typing | [before](meeting-workflows/before-guest-named.png) | [after](meeting-workflows/after-guest-named.png) |
| Guest preview, dark phone | [before](meeting-workflows/before-guest-phone.png) | [after](meeting-workflows/after-guest-phone.png) |
| Waiting for approval | [before](meeting-workflows/before-waiting.png) | [after](meeting-workflows/after-waiting.png) |
| Waiting, light phone | [before](meeting-workflows/before-waiting-phone.png) | [after](meeting-workflows/after-waiting-phone.png) |
| Denied camera permission | [before](meeting-workflows/before-permission.png) | [after](meeting-workflows/after-permission.png) |
| Meeting privacy | [before](meeting-workflows/before-privacy.png) | [after](meeting-workflows/after-privacy.png) |
| Processing details | New view | [after](meeting-workflows/after-disclosure.png) |
| AI tools entry | [before](meeting-workflows/before-tools.png) | [after](meeting-workflows/after-tools.png) |
| Live assistant | [before](meeting-workflows/before-assistant.png) | [after](meeting-workflows/after-assistant.png) |
| Multiple participants | [before](meeting-workflows/before-gallery.png) | [after](meeting-workflows/after-gallery.png) |
| Active speaker | [before](meeting-workflows/before-speaker.png) | [after](meeting-workflows/after-speaker.png) |
| Raised hands and people | [before](meeting-workflows/before-people.png) | [after](meeting-workflows/after-people.png) |
| Admission notification | [before](meeting-workflows/before-arrival.png) | [after](meeting-workflows/after-arrival.png) |
| Pending requests | [before](meeting-workflows/before-queue.png) | [after](meeting-workflows/after-queue.png) |
| Chat | [before](meeting-workflows/before-chat.png) | [after](meeting-workflows/after-chat.png) |
| Mobile controls and chat | [before](meeting-workflows/before-controls-phone.png) | [after](meeting-workflows/after-controls-phone.png) |
| Presentation and chat | [before](meeting-workflows/before-presentation.png) | [after](meeting-workflows/after-presentation.png) |
| Reactions menu | New view | [after](meeting-workflows/after-picker.png) |
| Remote reaction | New view | [after](meeting-workflows/after-reaction.png) |
| In-call poll creation | New view | [after](meeting-workflows/after-poll-create.png) |
| In-call voting | New view | [after](meeting-workflows/after-poll-vote.png) |
| In-call results | New view | [after](meeting-workflows/after-poll-results.png) |
| In-call sound controls | New view | [after](meeting-workflows/after-sounds.png) |
| In-call end confirmation | New view | [after](meeting-workflows/after-end.png) |
| Ended meeting details | [before](meeting-workflows/before-ended.png) | [after](meeting-workflows/after-ended.png) |
| Session ended by host | New view | [after](meeting-workflows/after-completed.png) |
| Integration directory | [before](meeting-workflows/before-providers.png) | [after](meeting-workflows/after-providers.png) |
| Integration directory, dark | New view | [after](meeting-workflows/after-providers-dark.png) |
| Integration directory, phone | [before](meeting-workflows/before-providers-phone.png) | [after](meeting-workflows/after-providers-phone.png) |
| AI and intelligence | [before](meeting-workflows/before-governance.png) | [after](meeting-workflows/after-governance.png) |
| AI and intelligence, dark phone | [before](meeting-workflows/before-governance-phone.png) | [after](meeting-workflows/after-governance-phone.png) |
| Policy confirmation | [before](meeting-workflows/before-policy.png) | [after](meeting-workflows/after-policy.png) |

## Required local setup

1. Use the existing Bun workspace, matching Node runtime and the current [local configuration guide](../../infra/ENVIRONMENT.md). Confirm the API migration connection points to the intended local database. Prisma reads `MIGRATION_DATABASE_URL` and falls back to `DATABASE_URL`. Use the migration owner for DDL, then resume the normal restricted runtime roles.
2. From the repository root run `bun run --cwd apps/api migrate:status`. Expect `20270312000000_meeting_session_overview` to be pending on an existing up-to-date installation. Review any other pending migrations first. Run `bun run db:migrate:deploy` on the intended local target before using the updated API. Verify with `bun run --cwd apps/api migrate:status`. The new function needs the existing `vaartiva_app` role. No reset, rewrite or data backfill is needed. Only disposable test databases received migrations during validation.
3. Use the existing local LiveKit deployment for real media, speaker detection and reactions. Match `LIVEKIT_API_KEY` and `LIVEKIT_API_SECRET` between API and server. The local values for `LIVEKIT_DEPLOYMENT_MODE`, `LIVEKIT_URL` and `LIVEKIT_INTERNAL_URL` are typically `self_hosted`, `ws://localhost:7880` and `ws://127.0.0.1:7880` respectively. Use the Compose service address internally for containerized API instances. Keep the existing scoped token lifetime. Start the configured services and run `bun run dev` for the API and web client. For shared notes run `bun run dev:collaboration` separately. Test media on localhost or a secure browser origin.
4. Keep the existing cleanup job running for the local environment. For a single batch use `bun run --cwd apps/api meetings:cleanup` with the existing restricted `MEETING_WORKER_DATABASE_URL` and matching LiveKit configuration. This is a separate process from the web and API dev servers.

**No additional environment variables, audio downloads, icon downloads, external accounts or AI provider approvals are required for this change.** A user can disable effects or adjust the volume in account settings. Speaker routing appears only when supported. An operator-approved provider, workspace policy, host request and individual consent remain separate prerequisites wherever those features require them. The tests use synthetic fixtures and never activate a real provider.

## Validation

### Commands and outcomes

Commands below run at the repository root unless the block changes directory. Bun invokes the existing Node test harnesses. The final scoped formatter check respects `.prettierignore` and excludes the pre-existing user edit in `apps/api/tests/workspace-ai.test.ts` and the generated Next environment declaration.

```sh
bun run architecture:check
bun run --cwd packages/contracts generate
bun run --cwd packages/contracts generate:check
bun run --cwd packages/contracts lint
bun run --cwd packages/contracts typecheck
bun run --cwd packages/contracts test
bun run --cwd packages/design-tokens typecheck
bun run --cwd apps/api lint
bun run --cwd apps/api typecheck
bun run --cwd apps/api build
bun run --cwd apps/api test
bun run --cwd apps/web lint
bun run --cwd apps/web typecheck
bun run --cwd apps/web test
bun run --cwd apps/web build
VAARTIVA_TEST_SCREENSHOTS=/tmp/vaartiva-after bun run --cwd apps/web test:experience
git ls-files -mo --exclude-standard -- apps packages | grep -Ev 'apps/api/tests/workspace-ai.test.ts|next-env.d.ts' | grep -E '\.(ts|tsx|js|mjs|css|json|yaml)$' | tr '\n' '\0' | xargs -0 bun x prettier --check
git diff --check
```

The baseline used `VAARTIVA_TEST_SCREENSHOTS=/tmp/vaartiva-before bun run --cwd apps/web test:experience` and the same database harness with the before path. The extra guest comparison ran `VAARTIVA_TEST_SCREENSHOTS=/tmp/vaartiva-before node --test tests/baseline.mjs` in a temporary archive of the original web source. That temporary harness used the original experience fixture, visited `/join` and captured the display name field before and after typing. The archive is unnecessary for routine validation.

The integration run required installed Playwright Chromium, Docker, local PostgreSQL provisioned for disposable databases, the built API and collaboration service, and a local Moto S3 simulator. The private temporary `test.env` used a loopback `TEST_DATABASE_URL` ending in `_test`, the test `OBJECT_STORAGE_*` settings for Moto and `LIVEKIT_TEST_IMAGE=livekit/livekit-server:v1.13.10`. For a rerun point `tmpdir` to an equivalent private test environment and ensure local ports 57880, 57881 and 57882/UDP are available. Use `bun run --cwd services/collaboration build` to prepare the collaboration service for these tests. The original temporary containers were stopped after validation. The live harness owns and restarts its own isolated SFU.

```sh
tmpdir=$(cat /tmp/vaartiva-ux-path)
cd apps/api
node --env-file="$tmpdir/test.env" scripts/provision-test-roles.mjs
VAARTIVA_TEST_SCREENSHOTS=/tmp/vaartiva-after node --env-file="$tmpdir/test.env" --test --test-reporter=tap tests/database/rls.test.mjs
node --env-file="$tmpdir/test.env" --test --test-concurrency=2 --test-reporter=tap tests/database/{guest,consent,workspace-ai,rate-limit}.test.mjs
```

| Target | Observed result |
|---|---|
| Boundaries, generation, formatting, lint, TypeScript and both builds | Passed. Redocly reported the two existing missing-2XX warnings for Zoom RTMS activation and the provider callback. |
| Contracts, API and web | 3/3 contract files, 182/182 API tests and 87/87 web tests passed. |
| Production Chromium | 52/52 baseline, 53/53 final. Light and dark route sweeps at 360, 390, 768, 1024, 1280, 1366, 1440 and 1920 px. Selected screens checked with axe tags `wcag2a`, `wcag2aa`, `wcag21aa` and `wcag22aa`. |
| Restricted-role integration | 1/1 top-level suite passed with no skips. Includes PostgreSQL migrations, ballots, tenant isolation, terminal cleanup, notes recovery, three browser clients and local SFU restart. Two media clients recovered in 16,985 ms in the final run. |
| Guest, consent, AI governance and limiter | 14/14 tests passed, no skips. |

Intermediate checks caught a lost dashboard detail link, an obsolete duplicate navigation expectation, a token mismatch, a panel assertion that toggled an already-open chat, conflicts between synthetic cleanup jobs, a fixture variable collision and a repeated arrival cue after SFU restart. The fixes were rerun. Local browser and build restrictions required approved runs outside the sandbox. A temporary automatic review quota initially interrupted a rerun. It subsequently succeeded.

### Functional acceptance evidence

| Brief scenarios | Evidence |
|---|---|
| 1–2. Keep workspace and return to details | `experience-browser.node.mjs` opens actual popups, checks null opener, repeated launch, blocked fallback, preserved directory query, attendee dismissal and focus restoration. |
| 3–4. Separate tools and enforce policy | Production dialogs, browser consent tests and restricted-role AI and consent suites cover purpose separation, denial, confirmations and restricted actions. |
| 5–6. Guest stability and validation | `meeting-media-browser.assert.mjs` compares bounds before and after typing. Empty and whitespace submissions remain disabled. The API and guest suite continue to validate redemption. |
| 7–9. Live admission | Independent contexts request access, admit and join, withdraw and deny. Both the host toast and remote waiting state are checked. No call is mounted on denial. |
| 10–11. Speaker and panel layout | A synthetic signal travels through WebRTC and LiveKit. The receiving browser checks all four 3 px borders, nontransparent color and pointer behavior. Room tests exercise chat, people, presentation and mobile controls. |
| 12. Elapsed time | `meeting-engagement.test.mjs` covers 59:59, 01:00:00, 01:01:04 and 25:01:01. The clock uses the session start returned by the API. Elapsed values exercise the hour boundary. The live test used a shorter call. |
| 13–14. Reactions | Remote browser receives applause. Contract and database cases reject malformed, spoofed, wrong-meeting, obsolete and excess requests. TTL and session checks bound replay. |
| 15–18. Polls | `poll.assert.mjs` exercises unauthorized creation, participant votes, retries, invalid selections, duplicates, visibility and closing. The live host browser creates, opens, votes, closes and reads results. The independent participant ballot check is at API level. |
| 19–22. Session termination and history | Browser leave preserves the other client. A separate host ends a two-client session and both leave the connected state. Details, directory and dashboard reflect the end. Restricted-role tests check competing ends, retry, ledger and cleanup uniqueness, token refusal, poll retention and notes checkpoints. |
| 23–25. Settings and integrations | Owner/member production fixtures, governance tests, canonical redirect and successful image decode for all nine marks under both themes. |
| 26–28. Sounds | `sounds.test.mjs` covers gesture, cooldown, preferences, volume, duplicate IDs, audio routing, cleanup and rejected autoplay. Chromium observes Web Audio scheduling across an actual SFU restart and verifies remote speech detection with local effects muted. |

## Remaining limits

- A departure is insufficient evidence to finalize a session. Automatic timeout needs an approved grace rule and reliable presence reconciliation. Until then a host can open the active title on Home and end it from details.
- The existing provider JWT can remain usable until expiry. Room deletion is best effort with durable cleanup retries. The new checks block fresh application credentials for ended sessions. Strict stale-provider-token invalidation remains a release gate.
- Counts on meeting details indicate distinct logical connections issued access. The live People panel is the place to check current presence. Ended chat, knowledge and authorized outputs retain their own access and retention rules.
- Poll counts remain post-close. The local test did not activate speech providers, conduct a full end-to-end real provider finalization, verify every possible hardware switch or certify accessibility. A physical microphone can pick up loud speakers and user-selected system capture can include local audio.
- Results cover Chromium on loopback with fake devices. Validate Safari, Firefox, physical mobile browsers, speaker routing and assistive technology before a broad release. The live stage deliberately stays dark in either workspace theme. No native app changes were made.
