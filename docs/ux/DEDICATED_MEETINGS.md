# Vaartiva web design and verification

See [Meeting interactions](MEETING_INTERACTIONS.md) for the subsequent in-call panel, guest waiting and chat redesign. This document records the earlier milestone.

## What changed

The previous workspace placed the primary action beside a large landscape in a tinted banner. A high-contrast teal rail, the orange action, and the sunset all drew attention at once. Recent meeting rows repeated opaque identifiers below titles. Provider cards repeated borders and status pills, even when no connection was available. Credentials, consent, participant tools and the call itself each needed a clearer place. Dense layouts also had to handle long names, small screens and missing permissions. The [capability audit](CAPABILITY_COVERAGE.md) maps the existing operations, gaps and access boundaries.

The new page hierarchy starts with the next user decision. On Home, meeting actions sit above recent work, alongside a date-led schedule. Search is available from the top bar. During a call, the video stage fills the workspace and the controls stay put when a tool opens. Administrative tasks live outside the call.

### Design system

- Porcelain `#FCFBF8`, ink `#252225` and oxblood `#832C40` make the light theme feel like a printed agenda. Dark mode uses charcoal `#191819`, warm white `#F8F4EE` and rose `#F1ACB4`. Both keep video on `#151416`. Copper and sand identify AI alongside explicit role and audience text.
- Newsreader sets large titles and greetings. Instrument Sans handles controls, forms, dense lists and captions. The 16px base, 14px supporting text and 12px metadata use distinct line heights. Numeric clocks stay stable as they update.
- A 4px spacing scale, thin row rules and 6, 9, 12 and 16px radii distinguish controls from larger surfaces. Filled actions carry the main decision. Text actions keep repeated rows quiet. Shadows identify temporary layers. The flat arcade illustration appears only on entry and Home.
- Shared icons, native dialogs, navigation lists, form feedback, status regions and empty states follow the same focus and dismissal conventions. Menus support keyboard navigation. Dialogs return focus on dismissal. Inline disclosure is reserved for expandable information such as meeting details. Motion uses 120, 200 and 320ms tokens and responds to reduced motion.
- See [brand foundations](../design/BRAND_FOUNDATIONS.md), [token mappings](../design/DESIGN_TOKENS.md) and [contrast measurements](../design/CONTRAST_REPORT.md).

## Route review

| Web route | Main interaction |
| --- | --- |
| `/` | Public entry separates sign-in, workspace access and validated invitation entry. |
| `/sign-in` | Split illustration and form on desktop. One compact form on phones. Password visibility, recovery, provider availability and session redirects stay explicit. |
| `/sign-up` | Shared form shell, account creation and verification guidance. |
| `/verify-email` | Result state and contextual continuation. |
| `/forgot-password` | Single email action and neutral delivery feedback. |
| `/reset-password` | Password entry, validation and invalid-link recovery. |
| `/account-closed` | Focused confirmation and public navigation. |
| `/invitations/accept` | Dedicated invitation result and next step. |
| `/settings` | Profile, preferences, security and data controls grouped in local navigation. |
| `/workspaces` | Session-aware workspace resolution, selector and organization creation. |
| `/workspaces/new` | Guided organization form in the workspace shell. |
| `/workspaces/[workspaceId]` | Personal and organization Home, recent meetings, upcoming schedule, activity, notifications and search. Tasks, files, Knowledge and integrations retain their workspace deep links. |
| `/workspaces/[workspaceId]/members` | Role-aware member directory and cancellable invitation dialog. |
| `/workspaces/[workspaceId]/settings` | Workspace details and permission-dependent management controls. |
| `/workspaces/[workspaceId]/meetings` | Searchable, sortable meeting history with creation actions and row navigation. |
| `/workspaces/[workspaceId]/meetings/[meetingId]` | Meeting details, versioned edits, start/join, recurrence, occurrence selection, guest management and collaboration work. |
| `/meet/[meetingId]` | Dedicated host and co-host device check and live room, including occurrence context. |
| `/join` | Restricted invitation, guest or registered entry, waiting, admission and media access. |
| `/meetings/[meetingId]/guests` | Standalone waiting room with admission and denial decisions. |
| Missing pages and route failures | Explicit fallback, recovery action and workspace-aware way back where available. |

### Workspace tools

Tasks keep scope, search, filters, status changes and a compact board. Files retain scoped access. Knowledge pairs a searchable document list with category and status filters, upload, document status, versions and deletion tracking. Eligible files can become a new version through the existing API. Eligibility depends on write access, scope and a ready file. Occurrence-specific files stay excluded. Quarantine and authorization checks remain server-side.

The integrations directory places availability and action next to each provider. Connection details show permissions and simulation or disabled status. Approvals, productivity, action history and external meetings have distinct destinations. Execution history ties results to the original proposal. Real provider writes, imports and processing remain subject to the original gates.

## Meeting workflow

1. **Open a room.** A deliberate Join action opens a tab with its opener disconnected. Repeat clicks reuse the open meeting where possible. When the browser blocks the tab, a same-tab link remains. The host URL contains the meeting identifier and optional occurrence. Invitation links keep the supported fragment format. Existing sessions and workspace authority still come from the API.
2. **Prepare.** The dedicated host route checks meeting state, role, workspace and optional occurrence. The invitation flow keeps guests on their restricted route. People preview their devices, change inputs and see what will be on when they enter. The join action and the privacy controls are separate. Admission, microphone permission and transcription consent have separate meanings.
3. **Admit.** The same waiting-room component handles guests and registered requests inside and outside the call. It listens for host events and reconciles the paginated queue every five seconds. Each decision locks independently. Stale requests cause a refresh. The server checks eligibility.
4. **Talk.** The ordinary navigation disappears. The compact header shows meeting context, connection and the available transcription state. A local elapsed timer appears when connected where space permits. This timer describes the current call session. No recording state is inferred. Frequently used device actions remain in the bottom bar. Smaller screens move secondary actions to More.
5. **See people.** A resize observer measures the available stage. Stable identities preserve media elements while a panel changes. The camera layout accounts for available width, height and group size, centers incomplete rows and pages dense groups. Pinning is local. Presentations take priority over pins and use a filmstrip. The active speaker, raised hands, muted microphone, camera-off initials and AI participant have text or icon cues.
6. **Collaborate.** The room panel switches between available tools. On wide screens it shares space with the stage. On phones it occupies the stage area while call controls stay accessible. Workspace meeting work loads on first use and reuses the detail-page editors. Restricted users keep their existing scoped tools. Privacy and assistant controls have deliberate entry points. State survives switching as long as the tool remains mounted.
7. **Leave or recover.** The media connection owns its listeners and local tracks. Leaving, unloading and revocation release access. The recovery test restarts a disposable LiveKit server and checks muted recovery. No handoff relies on a long-lived token in the workspace URL.

## Architecture and files

Discovery covered the repository tree and status, root and web instructions, README, PRD, MVP scope, [ADRs 0001–0009](../architecture/adr), [architecture index](../architecture/README.md), [authorization and RLS](../architecture/authorization-and-rls.md), [guest access](../architecture/guest-access.md), [meeting management](../architecture/meeting-management.md), [collaboration](../architecture/collaborative-workspace.md), [connectors and approvals](../architecture/connectors-and-approvals.md), AI processing, knowledge, recovery, design and UX documentation. I reviewed the App Router pages, components, API clients, shared contracts, existing browser fixtures and database tests, and the bundled Next.js guidance on client boundaries, routing, fonts and CSS.

| Area | Files and decision |
| --- | --- |
| Shared system | [tokens.json](../../packages/design-tokens/tokens.json) and [tokens.css](../../packages/design-tokens/tokens.css) hold palette and scale. Rendering lives in [the web app](../../apps/web/src/app) in globals, auth, workspace, work, room and call styles. |
| Navigation and forms | [Web components](../../apps/web/src/components) include workspace-shell, auth-shell, auth-form, icon, surface-dialog, invitation-entry and notification-center. Workspace context flows through links and session state. |
| Meeting | The new meet route, meeting-launch, meeting-lobby, meeting-detail, meeting-metadata-editor, meeting-layout, meeting-media-connection, meeting-toolbar, waiting-room, meeting-tools and workspace-meeting-work share existing data and editor paths. |
| Work | Workspace collaboration, files, Knowledge library, knowledge-file-version, integration-management and action-execution-history use existing [web API clients](../../apps/web/src/lib). Changes retain expected versions, retries and server authority. |
| Tests | [Web tests](../../apps/web/tests) cover layout, interaction, authorization failures and media. The [RLS test](../../apps/api/tests/database/rls.test.mjs) uses isolated web and LiveKit test ports 53000 and 57880. This is the only API-tree change. |

There are no new runtime dependencies, migrations, business endpoints, provider activations or changes to API, AI worker or collaboration runtime authorization. Backend-only and deferred capabilities are listed in the [coverage matrix](CAPABILITY_COVERAGE.md). Native development and restoration instructions stay separate.

### Asset provenance

The local Latin variable fonts are [Instrument Sans](https://fontsource.org/fonts/instrument-sans) and [Newsreader](https://fontsource.org/fonts/newsreader), distributed under the OFL. Their licenses sit [beside the fonts](../../apps/web/src/app/fonts). The [provider marks](../../apps/web/public/providers) use six monochrome [Simple Icons](https://github.com/simple-icons/simple-icons) assets and the GitHub, Slack and Notion marks from [SVG Logos](https://github.com/gilbarbara/logos). Provider names and marks identify the corresponding services. The [arcade illustration](../../apps/web/public/arcade.svg) is an original local SVG. The app loads these assets locally.

## Rendered comparisons

Each pair compares the running web application at the start of this visual pass with the revised version. Earlier iterations are catalogued in [the interaction review](INTERACTION_REDESIGN.md). Desktop workspace images use 1366 × 768 and phone images use 390 × 844. Connected room images come from the two-client test, including its synthetic presentation. Other views use local fixture data with production Next.js assets.

| View | Surface | Before | After |
| --- | --- | --- | --- |
| Entry | Light | [Before](meeting-experience/before-landing-light.png) | [After](meeting-experience/after-landing-light.png) |
| Sign-in | Dark | [Before](meeting-experience/before-signin-dark.png) | [After](meeting-experience/after-signin-dark.png) |
| Home | Light | [Before](meeting-experience/before-workspace-light.png) | [After](meeting-experience/after-workspace-light.png) |
| Home | Dark | [Before](meeting-experience/before-workspace-dark.png) | [After](meeting-experience/after-workspace-dark.png) |
| Home | Light · phone | [Before](meeting-experience/before-workspace-light-phone.png) | [After](meeting-experience/after-workspace-light-phone.png) |
| Meeting directory | Dark | [Before](meeting-experience/before-meetings-dark.png) | [After](meeting-experience/after-meetings-dark.png) |
| Meeting work | Dark | [Before](meeting-experience/before-management-dark.png) | [After](meeting-experience/after-management-dark.png) |
| Scheduled meeting | Light | [Before](meeting-experience/before-schedule-light.png) | [After](meeting-experience/after-schedule-light.png) |
| Device check | Light | [Before](meeting-experience/before-live-light.png) | [After](meeting-experience/after-live-light.png) |
| Device check | Dark · phone | [Before](meeting-experience/before-live-dark-phone.png) | [After](meeting-experience/after-live-dark-phone.png) |
| Consent | Light · phone | [Before](meeting-experience/before-consent-light-phone.png) | [After](meeting-experience/after-consent-light-phone.png) |
| Knowledge | Light | [Before](meeting-experience/before-documents-light.png) | [After](meeting-experience/after-documents-light.png) |
| Tasks | Dark | [Before](meeting-experience/before-board-dark.png) | [After](meeting-experience/after-board-dark.png) |
| Integrations | Light | [Before](meeting-experience/before-providers-light.png) | [After](meeting-experience/after-providers-light.png) |
| Account | Dark | [Before](meeting-experience/before-account-dark.png) | [After](meeting-experience/after-account-dark.png) |
| Members | Light | [Before](meeting-experience/before-team-light.png) | [After](meeting-experience/after-team-light.png) |
| Invitation | Dark · phone | [Before](meeting-experience/before-join-dark-phone.png) | [After](meeting-experience/after-join-dark-phone.png) |
| Empty workspace | Dark | [Before](meeting-experience/before-empty-dark.png) | [After](meeting-experience/after-empty-dark.png) |
| Unavailable state | Light | [Before](meeting-experience/before-fail-light.png) | [After](meeting-experience/after-fail-light.png) |
| Single participant | Live room | [Before](meeting-experience/before-call-solo.png) | [After](meeting-experience/after-call-solo.png) |
| Two participants | Live room | [Before](meeting-experience/before-call-pair.png) | [After](meeting-experience/after-call-pair.png) |
| Chat | Live room | [Before](meeting-experience/before-call-1366.png) | [After](meeting-experience/after-call-1366.png) |
| Chat | Live room · phone | [Before](meeting-experience/before-call-390.png) | [After](meeting-experience/after-call-390.png) |
| Presentation | Live room | [Before](meeting-experience/before-call-sharing.png) | [After](meeting-experience/after-call-sharing.png) |
| Host admission | Live room | [Before](meeting-experience/before-call-waiting.png) | [After](meeting-experience/after-call-waiting.png) |

[Pinning](meeting-experience/call-pinned.png), [opening meeting work](meeting-experience/call-work.png) and [tablet chat](meeting-experience/call-853.png) show the connected room. The meeting work capture includes the loading state.

The following isolated browser samples use synthetic camera-off tiles and the production layout function and CSS. They include an AI label for visual inspection. They do not demonstrate an active AI service or a live call with dozens of clients.

- [Three participants](meeting-experience/grid-3-1366.png)
- [Nine participants](meeting-experience/grid-9-1366.png)
- [Twenty-five participants on a phone, first page](meeting-experience/grid-25-390.png)

## Verification on 27 December 2026

### Rendered review and accessibility

- Chromium exercised 31 views covering all 19 page routes, alternate roles, long names, empty, missing and failed states. Production layouts passed horizontal overflow assertions at widths 360, 390, 768, 1024, 1280, 1366, 1440 and 1920 in light and dark. That gives 496 checks. The test used 844px height except at 1366 × 768. It intercepted data requests on loopback. No production accounts or external writes were used.
- The first pass showed mismatched dashboard headings, a wrapped workspace label and hard-to-reach phone privacy controls. The second pass aligned the list headers, adjusted spacing around the illustration, tightened the selector and placed the two device selectors side by side on narrow host lobbies. An axe target-size failure exposed the workspace menu partly covering Tasks & files. Expanding the picker in normal flow fixed it. The collapsed rail has room for a flyout.
- The production suite ran axe with WCAG 2 A, 2 AA, 2.1 AA and 2.2 AA tags at desktop light and phone dark plus interaction states. There were no reported violations in the final run. Keyboard checks include skip navigation, opening and closing dialogs, picker traversal, focus return, invalid input, workspace search and reduced motion. Supplemental picker checks passed at 1366 × 768 expanded and collapsed, 1024 × 580, 768 × 1024, 390 × 844 and 360 × 720. See the [desktop picker](meeting-experience/picker-desktop.png), [narrow picker](meeting-experience/picker-narrow.png), [search](meeting-experience/key-search.png) and [loading state](meeting-experience/key-loading.png).
- Chromium fake devices exercised camera preview, microphone meter and releasing both tracks. A separate test simulated [denied camera and absent microphone](meeting-experience/denied-missing.png) at 360 × 800. These checks used an additional local harness. The committed browser suites retain preview toggling, denied access, consent and media-flow checks.
- Isolated gallery review covered 1, 2, 3, 4, 6, 9, 16 and 25 participants plus a pinned group of 9 at 360 × 720, 390 × 844, 768 × 1024, 1366 × 768 and 1920 × 1080. All 45 samples passed tile overlap, caption and edge checks. This used a temporary CSS harness with the compiled layout function. The committed unit tests cover layout, participant order, pinning and pagination.
- The connected test checked both clients at 360 × 800, 390 × 844, 768 × 1024, 853 × 480, 1024 × 576, 1024 × 768, 1280 × 720, 1366 × 768, 1440 × 900 and 1920 × 1080. The document fit the viewport without page scrolling. It checked control bounds, overlap, panel fit, draft retention and preservation of mounted media. Screen sharing used a synthetic canvas at 390 × 844, 853 × 480 and 1366 × 768.
- Browser resource observations on this machine were 165 KiB of encoded script resources for Home, 177 KiB for integrations, 209 KiB for meeting detail and 335 KiB for the host lobby. These are single local samples with fixture data. No production latency or bandwidth claim follows.

### Automated checks

| Target | Result |
| --- | --- |
| `bun run format:check` and `bun run architecture:check` | Passed. |
| `bun run lint` | All five targets passed. The contract linter retained two operation-2xx-response warnings in business-api.yaml at lines 834 and 1722. |
| `bun run typecheck` | All six targets passed. |
| `bun run test` | 288 passed across five uncached targets. Web 79, API 178, contracts 17, collaboration 8 and mobile 6. |
| `bun run build` | All three uncached targets passed, including the Next.js production build. |
| `bun run --cwd apps/web test:experience` | 50 passed, including the parent test. No failures or skips. |
| Local media and collaboration | Two LiveKit clients recovered with microphone muted and camera off in 21.728 seconds following a local server restart. Three collaboration clients passed decision recovery and notes restoration. The host admitted and revoked a guest. The integration run also checked the opener, device toggles and meeting work panel. |

The aggregate `bun run check` stopped during tests. Formatting, architecture, lint and type-check targets had finished. I reran the test and build stages separately with the task cache disabled. The aggregate database command was also interrupted. The database results below use independent groups of the existing test files with isolated PostgreSQL, object storage, scanner and media services.

**Database and service integration** covered all 41 database test files. The six completed groups passed 127 tests in total with zero failures, cancellations or skips. The transcript group was restarted after an interrupted process. Counts exclude incomplete runs.

| Group | Tests passed |
| --- | ---: |
| Public speaking floor, RLS and browser collaboration | 2 |
| Accounts, workspace, guests, consent, knowledge and assistants | 32 |
| Actions, agent boundaries, voice and attribution | 24 |
| Connectors, productivity, facilitation, search and retrieval | 24 |
| Migrations, publication, governed knowledge and discovery | 23 |
| Transcripts, capture, retention and upgrades | 22 |

The earlier combined run had an intermittent human-interruption assertion in the public speaking floor test. It passed when run serially with the RLS suite, including the before and after captures. No backend fix was made. A fully concurrent pass remains unconfirmed.

### Scope and remaining checks

- The tests exercised authorization, workspace separation, guest admission and revocation, current access to documents, approval boundaries and consent denial or withdrawal. The browser fixtures verify presentation for simulated, disabled and unavailable features. No unapproved processing or real third-party effects were enabled.
- The timer measures local connected time. Pinning applies only to the current viewer. The room panel adapts to screen size automatically. There is no draggable resize handle. Larger gallery checks used layouts, and the live media check used two clients.
- Physical cameras, microphones, mobile browser engines, assistive technologies, forced-colors environments, full translation coverage and production network behavior remain unverified. Automated accessibility results do not certify WCAG conformance.
- The [web test instructions](../../apps/web/README.md) cover the production preview and screenshot option. The extra gallery, picker and simulated-device checks used temporary local harnesses. No deployment or external provider activation was performed.
