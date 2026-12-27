# Vaartiva web redesign

This records the previous design pass. See the [current interaction and verification report](INTERACTION_REDESIGN.md) for subsequent changes and screenshots.

## Executive summary

The redesign changes how people enter Vaartiva, find a meeting, join, collaborate
and return to their work. It includes an illustrated entry, a workspace sidebar,
a two-column home, a dark meeting stage and explicit private and public AI areas.
[Compare the screenshots](#screenshot-comparison) or read the [verification results](#verification).
The uncached repository checks and final 43 browser tests passed. **Hold merge** for
investigation of the one failing concurrent agent voice test in the database suite.

## Visual baseline

The starting point is the working tree after [the first web pass](WEB_EXPERIENCE.md), including
its route and capability inventory. The Git commit alone predates both designs. Before this pass,
a local production preview ran all 38 experience tests with intercepted fixtures, eight widths and
both themes. I reviewed the 30 page states, open menus, forms and full-page meeting views, plus the
previous two-client local room captures. The capability boundaries from the first audit still apply.

| Area | What got in the way | Design decision |
| --- | --- | --- |
| Entry and recovery | A small floating box offered little sense of place on a laptop. | Use a continuous illustrated landscape and a dedicated form column. |
| Workspace | The workspace name repeated, administration competed with daily work, and a header spanned the sidebar. | Give navigation a fixed visual anchor, a workspace picker and a separate group for management. |
| Home | A vertical queue of boxes separated the next meeting from recent work. Empty boxes still occupied most of the page. | Group actions with a personal introduction. Let the schedule and meeting history share the first screen. |
| Meetings | Four lines of metadata per item and equally prominent filter labels made comparisons slow. | Align times, titles, organizers and status. Keep search close to the list. |
| Join and call | The preview, name and admission button occupied different rows. The light call controls looked like account forms. | Bring preview and identity together and build a dark stage with a dedicated control bar. |
| AI and shared work | Dense permission text, controls and conversation had similar visual weight. | Mark audience explicitly, put evidence next to answers, and use tool-specific work areas. |
| Library, connections and settings | Long filter forms and nested panels pushed content down. | Separate local navigation, contextual filters and the selected content. |

The product contracts, PRD, workspace and meeting architecture, access and consent guidance,
journeys, error matrix, design kit and ADRs reviewed in the first audit remain the reference.
[Linear’s design retrospective](https://linear.app/now/how-we-redesigned-the-linear-ui) informed
the review of alignment and visual hierarchy. No third-party UI artwork was used.

## What changed

The redesign concentrates daily work on the next meeting. A workspace now opens with
a greeting, local date, permission-aware actions, upcoming occurrences, recent meetings and
activity. A host can move from that page to scheduling, the room, shared work and evidence.
On a narrow screen the schedule moves above the history. An invitation holder can reach
device setup directly from the public entry page.

The visual direction draws on a landscape at sunset. The original local
[landscape](../../apps/web/public/valley.svg) and [voice mark](../../apps/web/public/voice.svg)
give entry, authentication and home a common identity. The mark is provisional.
Serif titles use locally available fonts, with Inter and system sans for navigation, reading
and editing. A dark teal rail sets off an ivory canvas. Copper identifies primary actions.
A green tint marks selection and gold marks public AI. Participant tiles use light initials,
explicit state labels and a contrasting active-speaker outline on a dark stage.
The illustrated header gives way to plain work surfaces once the user enters a tool.

The [token guide](../design/DESIGN_TOKENS.md) covers the shared palette, typography,
dimensions and radius changes. A 232px desktop rail collapses to 78px. The web app limits
regular content to 1184px and rooms to 1640px. The meeting stage, form layouts, information
columns and filter rows respond independently. Large work areas use section headings and
dividers. Menus and dialogs get the shadow. Focus, hover, pressed, disabled, error and busy
states use the shared controls. Reduced motion follows the system preference.

### Routes and interaction

Here `W` means `/workspaces/[workspaceId]` and `M` means `W/meetings/[meetingId]`.

| Route or state | Experience and preserved behavior |
| --- | --- |
| `/` | Sign in, register, open the workspace or paste a same-origin invitation. Invalid invitations show a local validation error. Secrets stay in the existing fragment flow. |
| `/sign-in`, `/sign-up` | Split scene and form, password visibility buttons, field-level recovery and existing sign-in options. The scene contracts to a short banner on mobile. |
| `/forgot-password`, `/reset-password`, `/verify-email`, `/invitations/accept` | The same narrow form area carries recovery, verification, resend, invitation state and available return actions. |
| `/account-closed`, missing page, error boundary | Short status and recovery actions in the entry layout. A missing page is directly covered by the preview. |
| `/workspaces`, `/workspaces/new` | Existing account-scoped initialization and selection lead to a workspace. The picker offers organization creation. The creation form retains account navigation. |
| `W` | Overview, quick actions, inbox, account menu and lazy workspace switcher. Daily tools precede administration. Personal spaces omit organization members. Loading, empty, failed and retry states are distinct. |
| `W/meetings` | Search, scope, sort, pagination and aligned organizer, time and status columns. Ctrl+K or Command+K opens workspace meeting search. It submits to this route and respects its existing API. |
| Creation and scheduling | A keyboard-accessible dialog keeps its context. The success view retains the generated invitation and separate copy actions. Start time, timezone, repeat and daylight saving controls retain the series and occurrence distinction. |
| `M` and occurrence links | Return links, title and available host actions lead the page. The details disclosure groups identity and schedule. Agenda, notes, decisions, tasks, files, polls, whiteboard, transcript and AI use the existing available tools. All remains available. Knowledge opens separately so a call can stay connected. |
| `/join` | Guest and registered flows retain their respective credentials. A camera-off stage, device choices, local level feedback, permission recovery and identity precede admission. The user still chooses when to connect. |
| `/meetings/[meetingId]/guests` | Session controls, a jump to media, live admission requests, guest review and one-time links share a host page. Confirmation remains required for ending and revoking access. |
| `W?view=collaboration` | Tasks and files share a resource selector. Search and status are always available. Additional filters disclose their active count. Status columns, per-task controls and accessible movement retain server capabilities. |
| `W?view=knowledge` | Library, discovery, meeting search and memory have separate views. Upload precedes filters and the document list. Version, processing and publication labels remain visible. The first-page shortcut appears after navigation. |
| `W/members` | Initials, self identification, roles, invitation form and history share a directory. Membership controls continue to reflect existing roles. |
| `W/settings` and `?view=integrations` | Workspace identity and rename controls are separated from personal settings. Connections, approvals, productivity, activity and external meetings have local navigation. Provider rows distinguish simulation, availability and disabled configuration. |
| `/settings` | Profile, preferences and privacy have a local navigation column or a wrapping mobile row. The profile editor retains unsaved input across switches. Export and closure remain in their original protected flows. |

### Calls, assistance and collaboration

The call uses a dark stage with a session header, screen-share filmstrip, device controls
and a separate leave action. A host or attendee can hide the side panel, switch between
chat and participants, and return to an unsent draft. Participant identities stay keyed
while the grid changes. The same media component remains mounted. Disclosure controls
retain access to secondary device choices. A direct link leads to consent and assistance.

The private assistant opens on demand with a lock and an explicit audience. Public questions
show the shared audience before the conversation, the participant question, AI identity,
progress, evidence and a specifically labeled public composer. Transcript consent sits beside
this thread on desktop. A link at the start of the mobile thread leads to the same visible
controls below it. Speech, transcription and transcript use keep separate decisions.
Agent status, facilitation and approval controls reflect API responses. No text in the
production UI simulates an answer, a successful connection or a completed action.

Meeting navigation keeps editors mounted. Numbered agenda items, notes, decisions, task
columns, files and knowledge documents have their own reading and editing layouts.
The earlier agenda and decision retry fixes remain in place. Deep links, resource scope,
read-only modes, citations and human approval continue to use their original contracts.
The browser exercises a populated synthetic board, a public question in progress,
a document list and simulated and disabled connectors in addition to the denied states.


## Visual review log

These are subjective design estimates on a 1–10 scale. They describe the rendered
states reviewed, including the initial iteration's shortfalls. They do not certify
accessibility, measure satisfaction or represent user research. Each row lists the
same eleven scores in order.

1. Visual hierarchy
2. Layout composition
3. Typography
4. Information density
5. Color harmony
6. Brand distinctiveness
7. Consistency
8. Interaction clarity
9. Accessibility
10. Responsive behavior
11. Overall premium product quality

The first column of scores covers the initial implementation of this redesign.
The second covers the rendered result after the first round of fixes. Related routes
share a score when they use the same layout and control system. Scores of six or lower
prompted specific changes. I also revisited several stronger pages.

| Page or closely related views | Review one | Review two | Findings and refinements |
| --- | --- | --- | --- |
| Landing | 7 5 8 7 7 9 8 7 6 6 6 | 8 8 8 8 8 9 8 8 8 8 8 | Trees crossed the paragraph. Anchor scenery to the bottom and mask its top. Lower the treeline again to give the workspace action breathing room. |
| Sign in, registration, recovery, verification and invitation | 8 7 8 8 8 9 8 8 7 7 8 | 9 8 8 8 8 9 8 8 8 8 8 | The sun approached the title on short screens. Bound the art and title separately. Retain a shallow mobile scene and the same form width across recovery states. |
| Workspace selection, creation and menus | 7 7 7 8 8 8 7 7 7 7 7 | 8 8 7 8 8 8 8 6 7 7 7 | Long names competed with the role. Allow a second line. Compact mode needed an explicit accessible picker name. Close menus on outside interaction. Reserve the search submit button's width so its last character stays on the line. |
| Workspace home | 8 7 8 8 8 9 8 8 6 6 7 | 9 8 8 8 8 9 8 9 8 8 8 | At narrow widths the greeting could land on trees. Constrain its measure and strengthen the mask. Keep the scheduled meeting ahead of history on mobile. |
| Directory | 8 8 8 8 8 7 8 8 8 8 8 | 8 8 8 8 8 7 8 8 8 8 8 | Keep organizer, time and status aligned. Check the new keyboard route into filtered results and retain the directory URL. |
| Creation, scheduling and occurrence management | 8 8 8 7 8 8 8 8 7 7 8 | 8 8 8 7 8 8 8 8 8 8 8 | Recurrence and daylight saving choices make small forms tall. Keep daylight saving in a disclosure, allow native dialog scrolling and test focus return and scope changes. |
| Meeting overview and history | 7 5 7 6 8 7 7 7 7 7 6 | 8 8 8 8 8 8 8 8 8 8 8 | The disclosure left half the available width unused. Give the data and schedule a dedicated two-column container and stack them on phones. |
| Guest and registered entry | 8 6 7 6 8 8 7 7 7 6 7 | 8 8 8 7 8 8 8 8 8 7 8 | Card padding intruded on the preview. Scope preview styling, stack device icons with labels, reduce phone gaps and shorten the inactive preview so the request action comes into view. |
| Guest administration | 6 5 7 5 7 6 6 6 7 6 6 | 6 7 8 7 8 7 8 6 8 7 7 | Separate invitations and requests into columns. In the second review media setup still pushed pending requests below the fold. Put them first and add a jump to the single mounted room. |
| Room and call controls | 8 8 7 8 8 8 8 8 7 7 8 | 8 8 8 8 8 8 8 8 8 8 8 | Preserve mic, hand and speaking states in narrow tiles. Check scrolling and filmstrips with long names. Test tile continuity and draft persistence with the panel hidden. |
| Meeting AI and consent | 7 7 7 6 8 7 8 7 7 7 7 | 7 6 7 6 8 7 8 7 7 6 7 | The text above the public thread dominated a phone screen. The second review used an authorized in-progress exchange. Pair the transcript decision with the conversation, add the mobile consent link, align prompt metadata and distinguish the AI response. |
| Agenda, notes, decisions and other meeting tools | 8 7 7 7 8 7 8 8 7 7 7 | 8 8 8 8 8 7 8 8 8 8 8 | Keep numbered topics, document writing and decision records distinct. Verify navigation, reconnect and empty state recovery. |
| Tasks and files | 7 7 7 6 8 7 7 7 7 7 7 | 8 8 7 7 8 7 8 8 7 7 7 | Remove redundant scope guidance. The populated board revealed tall repeated actions. Put secondary actions together, retain full-width movement and give creation a stronger control. |
| Knowledge | 6 7 7 6 8 7 7 6 7 7 7 | 8 8 8 8 8 7 8 8 8 8 8 | Upload followed all results and pagination appeared on empty lists. Move upload above filters and condition pagination on actual position. Check the populated list separately. |
| Connections and approvals | 7 7 7 7 8 7 8 7 7 7 7 | 8 8 7 7 8 7 8 8 8 7 8 | Verify access failure independently from simulated and disabled rows. Keep consequential permissions visible with each provider. |
| Membership and workspace settings | 6 6 7 7 8 6 7 7 7 6 6 | 8 8 8 8 8 7 8 8 8 8 8 | Detached form labels and plain identity rows impeded scanning. Align email, role and submit controls, add initials, combine role and email, and distinguish the loaded empty invitation history. |
| Account settings | 7 4 7 5 8 7 6 6 7 6 5 | 8 8 8 8 8 7 8 8 8 8 8 | A broad grid selector assigned the narrow column to the form. Exclude local navigation from the content rule and verify unsaved profile values survive switching. |
| Loading, failure, signed-out and missing states | 7 7 7 8 8 7 8 8 7 8 7 | 8 8 8 8 8 7 8 8 8 8 8 | Check failed and pending reads separately from empty results. Retain specific recovery actions and improve disabled text and input boundary contrast. |


## Screenshot comparison

The links compare the saved first web pass with the new production preview. Both use synthetic
fixtures. The two connected room sizes come from the local multi-client exercise. The
[older baseline](WEB_EXPERIENCE.md#visual-evidence-and-accessibility) goes back to the original
checkout. Temporary captures from the start of this second redesign were unavailable after
the workspace resumed. The comparison uses the retained first-pass captures directly, so
the repository holds a single copy of each baseline file.

| View | Previous | Redesign |
| --- | --- | --- |
| Public entry, phone | [Before](web-experience/after-landing-dark.png) | [After](product-redesign/after-landing-dark.png) |
| Sign-in, phone | [Before](web-experience/after-signin-dark.png) | [After](product-redesign/after-signin-dark.png) |
| Workspace overview | [Before](web-experience/after-workspace.png) | [After](product-redesign/after-workspace.png) |
| Workspace, phone | [Before](web-experience/after-workspace-dark.png) | [After](product-redesign/after-workspace-dark.png) |
| Meetings | [Before](web-experience/after-meetings.png) | [After](product-redesign/after-meetings.png) |
| Guest preview | [Before](web-experience/after-join.png) | [After](product-redesign/after-join.png) |
| Guest preview, phone | [Before](web-experience/after-join-dark.png) | [After](product-redesign/after-join-dark.png) |
| Live meeting before connecting, phone | [Before](web-experience/after-live-dark.png) | [After](product-redesign/after-live-dark.png) |
| Tasks with denied access, phone | [Before](web-experience/after-collaboration-dark.png) | [After](product-redesign/after-collaboration-dark.png) |
| Library, phone | [Before](web-experience/after-knowledge-dark.png) | [After](product-redesign/after-knowledge-dark.png) |
| Integrations with denied access, phone | [Before](web-experience/after-integrations-dark.png) | [After](product-redesign/after-integrations-dark.png) |
| Account, phone | [Before](web-experience/after-account-dark.png) | [After](product-redesign/after-account-dark.png) |
| Keyboard navigation, phone | [Before](web-experience/key-nav.png) | [After](product-redesign/key-nav.png) |
| Scheduling, phone | [Before](web-experience/key-schedule.png) | [After](product-redesign/key-schedule.png) |
| Occurrence editing, phone | [Before](web-experience/key-edit.png) | [After](product-redesign/key-edit.png) |
| Pending retry | [Before](web-experience/key-loading.png) | [After](product-redesign/key-loading.png) |
| Two connected clients, desktop | [Before](web-experience/room-1366.png) | [After](product-redesign/room-1366.png) |
| Two connected clients, phone | [Before](web-experience/room-390.png) | [After](product-redesign/room-390.png) |

Additional views include the following.

- [Landing](product-redesign/after-landing.png) · [Sign-in](product-redesign/after-signin.png) · [Meeting schedule](product-redesign/after-schedule.png) · [Ended meeting](product-redesign/after-detail.png) · [Guest moderation](product-redesign/after-guests.png)
- [Profile](product-redesign/after-account.png) · [Workspace settings](product-redesign/after-settings.png) · [Members](product-redesign/after-team.png) · [Empty home](product-redesign/after-empty.png)
- [Shared AI](product-redesign/key-ai.png) · [AI on a phone](product-redesign/key-ai-phone.png) · [Collapsed sidebar](product-redesign/key-compact.png) · [Search](product-redesign/key-search.png) · [Instant creation](product-redesign/key-create.png)
- [Task board](product-redesign/key-board.png) · [Documents](product-redesign/key-documents.png) · [Providers](product-redesign/key-providers.png) · [Camera denied](product-redesign/key-denied.png) · [Waiting for admission](product-redesign/key-waiting.png)

## Implementation and review scope

- **Client** — `apps/web/src/app` owns entry, auth and recovery pages, settings, meeting
  guest access, organization management, workspace routes, error states and the global,
  authentication, workspace, work and room stylesheets. The two SVGs are in `apps/web/public`.
- **Components** — `apps/web/src/components` includes the shell, picker, inbox, meeting
  directory and creation, schedule and occurrence editor, meeting detail, local preview, live
  connection, meeting work switcher, agenda, notes, decisions, tasks, files, shared and private
  assistant, library, connector management and status displays. `src/lib` contains the
  invitation parser and meeting and workspace request helpers.
- **Shared design** — `packages/design-tokens/tokens.json` and `tokens.css`,
  [the adapter guide](../design/DESIGN_TOKENS.md) and [contrast results](../design/CONTRAST_REPORT.md).
- **Tests and documentation** — `apps/web/tests`, `apps/web/package.json`,
  [web README](../../apps/web/README.md) and this review. The earlier
  `apps/api/tests/database/rls.test.mjs` change isolates test origins and ports. No API
  business implementation, Prisma migration, native code, worker, collaboration service,
  dependency version or deployment configuration changed.
- **Inspection** — Reviewed the root and web coding rules, repository tree, product and
  architecture references [listed in the first audit](WEB_EXPERIENCE.md#discovery-and-evidence),
  ADRs 0001–0009, including 0003's package placement, and the Next.js 16 bundled guides.
  Traced pages to the listed components, request helpers, shared contracts, API access and
  consent paths, test harnesses, Turbo scripts and CI service setup.


## Verification

### Repository checks

The successful root command was
`TURBO_FORCE=true UV_OFFLINE=1 API_INTERNAL_URL=http://127.0.0.1:49876 NEXT_TELEMETRY_DISABLED=1 taskset -c 4-9 bun run check`.
All four Turbo groups reported zero cache hits. The loopback API address was an unused local
target for the production preview. Browser fixtures intercepted its business requests.

| Target | Result |
| --- | --- |
| `bun run format:check`, `bun run architecture:check` | Prettier and source boundaries passed. |
| `bun run lint` | Five targets passed. The unchanged OpenAPI contract reported two `operation-2xx-response` warnings. |
| `bun run typecheck` | Six targets passed. |
| `bun run test` | Five targets passed, with 77 web, 178 API, 17 contract, 8 collaboration and 6 existing mobile tests. Total 286. |
| `bun run build` | Three targets passed, covering web, API and collaboration. The web build used Next.js 16 with webpack. |

The focused adapter test in `apps/web/tests/experience.test.mjs` compares theme colors and layout
dimensions to the shared JSON. The invitation, shell, summary, inbox, deep-link and schedule tests
remain in the same file. Existing workflow tests cover approval, privacy and evidence behavior.
The expanded `experience-browser.node.mjs` tests cover navigation, menus, keyboard search, creation,
occurrence scope, user settings, permission denial, admission and recovery. The two-client
`meeting-media-browser.assert.mjs` additionally checks that hiding the panel preserves a mounted
tile and the unsent message. Only the screenshot step omits the development toolbar badge.

### Accessibility and layout

Chromium ran with reduced motion and a fixed locale and timezone. The production preview checks
30 route and state combinations in light and dark mode at 360, 390, 768, 1024, 1280, 1366, 1440 and
1920 CSS pixels. The 1366px viewport is 768px tall. The other layout checks use 844px.
The suite checks page width at each size and uses axe on the light desktop, dark phone and
additional interactive states. It also exercises keyboard-only controls, Escape and focus
restoration, long unbroken names, synthetic 403 and 503 responses, retries and blocked storage.

The [solid-color audit](../design/CONTRAST_REPORT.md) covers 52 pairs. Two initially missed
the internal thresholds. Darkening the light-mode interactive boundary raised its contrast
on a raised surface from 2.92 to 3.21. Disabled text improved from 4.29 to 4.78. All measured
pairs now meet their listed thresholds. Those checks cannot assess text over every image,
OS scaling, animation preferences beyond the tested mode or assistive technology behavior.

An additional local geometry check used the compiled CSS, the existing `gridColumns` function
and synthetic camera-off tiles with long names, hand, speaking and microphone labels. All
80 combinations of eight widths, 1, 2, 4, 6 or 16 tiles, and gallery or presentation layout
passed the overflow and caption checks. A dense gallery scrolls vertically. A filmstrip
scrolls horizontally within the stage. Only two clients joined the real local media exercise.


### Performance observations

These are local production previews in Chromium at 1366×768 with the same synthetic
six-meeting workspace. The first measurement comes from the
[previous preview](WEB_EXPERIENCE.md#performance-observations). Height is document height.
Requests include intentionally intercepted access errors and event streams. Script KiB
sums encoded JavaScript resource sizes reported by the browser. The figures describe
these navigations in a reused browser context. They don't measure cold-load time, Core
Web Vitals, media latency or production capacity.

| Route | Height in px, previous → current | API calls | Script KiB |
| --- | --- | --- | --- |
| Home | 1038 → 909 | 9 → 9 | 166 → 163 |
| Meetings | 1081 → 843 | 4 → 4 | 168 → 166 |
| Scheduled meeting | 777 → 768 | 2 → 2 | 230 → 233 |
| Live meeting before connecting | 1024 → 1016 | 15 → 15 | 411 → 414 |
| Account | 776 → 837 | 4 → 4 | 165 → 167 |
| Workspace settings | 768 → 768 | 6 → 6 | 166 → 163 |
| Guest entry | 783 → 768 | 1 → 1 | 375 → 376 |

The directory fits more rows, home places two useful sections side by side and the profile
editor uses more vertical space. The observed script differences are within 3 KiB either
way. The two SVGs total less than 5 KiB uncompressed. The existing view-specific loading
boundaries remain. Retaining live editors also retains their subscriptions. The private
assistant mounts on demand within the shared assistant panel. No new runtime library,
external image host or font request was introduced.

### Local services and regression results

The local run used fresh loopback PostgreSQL with pgvector, Moto, the CI ClamAV fixture
and `LIVEKIT_TEST_IMAGE=livekit/livekit-server:v1.13.10`. Scanner readiness was checked with
`uv run --directory services/ai-worker --locked python tests/wait_for_test_scanner.py`.
No real provider, hosted inference, external delivery, production data or deployment was involved.

- `taskset -c 0-2 bun run db:test` ran 127 tests. **126 passed, one failed, zero skipped**.
  The restricted runtime, guest controls, approvals, knowledge scopes and consent checks ran.
  The three-client browser test recovered decisions in 340 ms and restored notes.
  Two LiveKit clients recovered from a local server interruption in 16.631 seconds with
  microphones muted and cameras off. The 390px and 1366px room images use synthetic devices.
- The failure in `apps/api/tests/database/agent-floor.test.mjs:260` is an assertion about
  suppressing a replacement agent's speech after a simulated human turn. The database gate
  returned `true` where the test expected `false`. The earlier run in the first audit failed
  at line 155 with HTTP 409 in the same scenario. These are different symptoms. Both tests
  call backend logic directly. The agent test, speech code, database functions and leases
  were untouched. Root cause and behavior under real load remain undetermined.


- On disposable services, `node apps/api/scripts/provision-test-roles.mjs` from the root
  followed by `taskset -c 0-3 node --test --test-concurrency=1 tests/database/agent-floor.test.mjs tests/database/rls.test.mjs`
  from `apps/api` passed both files without skipping assertions. The three-client test
  recovered decisions in 239 ms and restored notes. The local media pair recovered in
  16.867 seconds with camera and microphone off. The serial pass does not establish
  that concurrent voice control is reliable. Test services were stopped after the run.

### What the screenshots caught after the second round

The workspace search button now fits on one line. The mobile guest preview, name and
admission control fit the 390×844 screenshot. The AI question and provider status tests
exercised real components with intercepted responses. The desktop question screenshot
shows consent alongside the thread. The phone screenshot shows the audience and first
question with a link to the full consent controls. The mobile room uses two rows of media
controls and a separate chat area below the stage.

One interim build passed all 42 preview tests while its empty guest queue lacked the host
media section. The rendered host page revealed an accidental nesting inside the pending
guest loop. The fix places one media instance after both request and invitation columns.
The expanded suite checks the connection action with no guests, then with two pending
guests, and verifies the jump link moves focus to that independent room.
Focused Prettier and ESLint checks passed for the host page and browser tests after the fix.

After that fix, `bun run --cwd apps/web build` and `bun run --cwd apps/web test:experience`
succeeded. All 43 tests passed, with zero skips. The 480 route, size and theme combinations
had no page-level horizontal overflow. The configured axe checks reported zero violations.
The final host screenshot shows both the request area and connection control at 1366×768.
`git diff --check` passed. The selected 37 new PNGs contain synthetic fixtures and
the two local client captures. Earlier drafts and the synthetic passcode screen were
excluded from the retained images.

### Verification limits and merge recommendation

The first sandboxed production build could not parse TypeScript configuration in the
Next subprocess. The normal local build succeeded with subprocess access. An interim
preview, another build and an initial serial database run ended with SIGTERM. Later
runs exercised those steps. No timeout or underlying permission check was loosened.

Use the images as review artifacts for these specific routes, roles and browser states.
The preview covers all 18 page entries plus variants and a missing page. It does not
exhaust every agent policy, editor, moderation dialog, provider payload or permission
combination. Some tools such as polls, transcript, whiteboard and provider-specific
forms share the new navigation and styles while keeping their existing domain editors.
The general error boundary was reviewed in code. Real phones, Safari, Firefox, live
microphones and cameras, OS screen sharing, screen readers, high zoom, production
load, prolonged packet loss and real external services were outside this verification.
No formal accessibility or brand approval is implied.

**Ready for design and code review. Hold merge pending backend triage of the concurrent
agent voice failure.** Reproduce the gate result with concurrent database workers and
compare human turn timing and ownership. The current evidence does not justify a
change to voice permissions, lease duration or the test's expected result.
