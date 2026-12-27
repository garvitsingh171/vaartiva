# Vaartiva interaction redesign and verification

> This report records an earlier iteration. See the [latest redesign and verification](DEDICATED_MEETINGS.md) for the current web experience.

## Executive summary

A participant now sees the device preview, the planned microphone and camera state, a Join meeting button and the transcription status together. A member can upload directly from the Knowledge header, scan version and processing information in rows and follow deletion requests in a side panel. These changes build on the [workspace and entry redesign](PRODUCT_REDESIGN.md) and the [original audit](WEB_EXPERIENCE.md).

**Hold merge.** A concurrent database test previously allowed a replacement agent to speak after a simulated human interruption. The focused test passed in isolation. The frontend changes leave the backend speech gate untouched.

## Scope and evidence

I checked the working tree, repository and route trees, root and web AGENTS, local Next.js guidance, the [PRD](../PRD.md), [MVP scope](../MVP_SCOPE_CONTRACT.md), [ADRs 0001–0009](../architecture/adr/), [journeys](USER_JOURNEYS.md), [error matrix](STATE_AND_ERROR_MATRIX.md), [accessibility guidance](../design/ACCESSIBILITY.md) and [token specification](../design/DESIGN_TOKENS.md). The [first audit](WEB_EXPERIENCE.md#discovery-and-evidence) lists the architecture material on accounts, authorization, guest access, meeting recovery, consent, AI, collaboration, document access and approvals. ADR 0003 changes the API package location. The web-first boundary and provider restrictions still apply.

I inspected all 18 App Router pages, error boundaries, shell, theme controller, global and feature styles, device and LiveKit components, guest flow, consent controls, caption rendering, assistant views, workspace tools and tests. Existing APIs and native browser controls provided the necessary behavior. The sequence was to establish a visual baseline, fix shared controls and navigation, separate the meeting and document workflows, then test the other routes and refine the rendered result.

## Shared design and behavior

- The existing account and system theme mechanism selects matching JSON and CSS tokens. Dark surfaces progress from charcoal canvas to elevated panels with soft peach actions. Light surfaces retain warm ivory, deep teal and copper. AI, ordinary selection, errors and focus have separate roles. The video stage stays dark. See the [64 measured color pairs](../design/CONTRAST_REPORT.md).
- Functional titles, labels and row metadata use the sans stack. Greetings and illustrated entry use the display face. The shell and content widths respond separately. Repeated spacing steps, shared control heights, wrapping action groups, reduced motion and visible keyboard focus apply across tools.
- Workspace and account buttons expose expanded state, arrow navigation, outside dismissal and Escape. Navigation links retain their normal semantics. Native dialogs provide modal focus containment and restoration. Temporary actions can unmount on dismissal. Long-lived meeting controls stay mounted so closing a panel preserves subscriptions.
- Upload, versioning, sharing, deletion history, member invitations, advanced filters, device settings, permission review and assistant threads have explicit triggers. Remaining disclosures group task descriptions, decision rationale, transcript history, meeting metadata, time changes and exact action details. They retain native keyboard behavior with one shared chevron.
- Failed loads have a retry path distinct from successful empty data. Scope, role and current API availability determine controls. The UI makes no claim about documents or workspaces the user cannot see.

## Route inventory

`W` means `/workspaces/[workspaceId]`. The status covers the cumulative redesign in this working tree. The new pass concentrates on interactions, device preparation, Knowledge and the dark theme. Shared indicates an existing composition improved through common styles or navigation.

| Route | Status | Result |
| --- | --- | --- |
| `/` | Redesigned | Illustrated entry, account actions and same-origin invitation entry. |
| `/sign-in` | Redesigned | Focused form with password visibility, recovery and existing Google entry. |
| `/sign-up` | Redesigned | Registration in the same layout with validation focus. |
| `/forgot-password` | Shared | Recovery form and private status text. |
| `/reset-password` | Shared | New password form or missing token guidance. |
| `/verify-email` | Shared | Verification status and return action. |
| `/invitations/accept` | Shared | Invitation status and account actions. |
| `/account-closed` | Shared | Closure status and receipt access. |
| `/settings` | Redesigned | Profile, preferences and privacy navigation with retained edits. |
| `/workspaces` | Shared | Existing account-scoped selection and redirect logic unchanged. |
| `/workspaces/new` | Shared | Organization form with account navigation. |
| `W` | Redesigned | Start, join and schedule actions above the upcoming schedule, recent meetings and activity. |
| `W?view=collaboration` and `#files` | Redesigned | Scoped tasks, active filter count, status columns, file metadata, upload and restricted actions. |
| `W?view=knowledge` | Redesigned | Document list and dedicated upload and management surfaces. The library anchor still works. |
| `W/meetings` | Redesigned | Search, scope, sorting, time and status rows, creation dialog and pagination. |
| `W/meetings/[meetingId]` and occurrence links | Redesigned | Device setup, live room, agenda, notes, decisions, tasks, files, polls, whiteboard, transcript and AI within the existing role rules. |
| `/join` | Redesigned | Guest and registered invitation paths, preview, permission recovery and admission state. |
| `/meetings/[meetingId]/guests` | Redesigned | Host controls and one room remain available independently of the pending queue. |
| `W/members` | Redesigned | Directory, role-aware invitation dialog and separate history. |
| `W/settings` | Redesigned | Identity, membership details, editable name when permitted and integration link. |
| `W/settings?view=integrations` | Redesigned | Connections, approvals, productivity, activity and external meetings. Provider rows distinguish simulated access, disabled configuration and connection state. |
| Missing page and error boundary | Shared | Missing page checked in production preview. Uncaught-error recovery inspected only. |

The page inventory excludes API handlers. No page was blocked from inspection. Real mail delivery, third-party account flows and the other unverified paths below remain outside the browser fixtures.

## Meeting and privacy

Local preview requests a device only on user action. Camera, microphone level and device choice stay local until admission and explicit joining. A user can turn off a prior entry choice. Failed acquisition without an existing track clears that choice. The first connection still checks publishing permissions. Following a successful join, recovery starts muted with the camera off. Chat, participants and reminders share the side area. Hiding the panel leaves tiles and the chat draft intact. Device selection and optional shared audio live behind Devices & sharing.

The pre-join and room indicators show server-confirmed transcription state or explicitly flag an unverified state. The privacy drawer separates transcription and public speech. Members also have facilitation, captions, transcript and assistant sections. Each purpose retains its own policy, notice, revision, explicit choice, pending or failed state and revocation flow where supported. Joining sends no grant. Captions can render on the live stage when the drawer closes. Private and public assistants have labeled audience controls. No external service, capability or processing permission was enabled.

## Knowledge

Search by title, category and latest upload state apply together. The result count describes the current page. Refresh and pagination use the submitted filters. Clear resets both the displayed and submitted fields. An obsolete request cannot overwrite a later response. The library distinguishes loading, errors, empty writable destinations, no visible documents and searches or filters without results. The service does not report how many invisible documents exist.

The dialog keeps file picking, dropping, type and size checks, destination access, content digest, signed transfer, progress, cancel, retry and quarantine. A new version can be pending while an earlier one remains available. Sharing, extracted text, source evidence, indexing, memory and deletion still use the existing permission checks. Deletion requests load when opened and expose paging, failure recovery and cleanup status. Deleting still needs explicit confirmation. Access removal, retention and physical cleanup remain distinct.

## Significant files

- `packages/design-tokens/tokens.{json,css}` and `apps/web/src/app/{globals,workspace,work,room,auth}.css` define the visual system.
- `apps/web/src/components/` contains the shell, icon set, shared surface dialog, preview, meeting connection, meeting tools, assistant, document library, deletion history, board, files and provider views. The members route owns invitation state.
- `apps/web/tests/` includes the production preview, component tests, assistant, document and media browser fixtures. The web package adds a test script. The only API-side edit in the cumulative diff is isolated fixture port alignment in `apps/api/tests/database/rls.test.mjs`.
- Existing authentication, authorization, persistence, business contracts, Prisma migrations, processing workers and collaboration services remain in their owning runtimes. No runtime dependency was added.


## Visual verification

I captured the immediately preceding working tree before making this pass, then inspected an intermediate production build and the refined build in Chromium. The earlier [baseline report](PRODUCT_REDESIGN.md#screenshot-comparison) also shows the longer transformation. The comparisons below use 1366 × 768 and 390 × 844 viewports. The last two pairs show the live canvas element, including its full height. The other images show the viewport. Synthetic fixtures prevent external writes. The files baseline demonstrates access failure and the revised image uses an accessible sample PDF. The meeting fixture progressed from an unverified transcription response to an explicit unavailable policy. Those differences are fixture changes.

| Surface | Starting point | Revised |
| --- | --- | --- |
| Home and workspace rail | [Before](interaction-redesign/before-workspace-dark.png) | [After](interaction-redesign/after-workspace-dark.png) |
| Mobile dashboard | [Before](interaction-redesign/before-workspace-light-phone.png) | [After](interaction-redesign/after-workspace-light-phone.png) |
| Meeting directory | [Before](interaction-redesign/before-meetings-light.png) | [After](interaction-redesign/after-meetings-light.png) |
| Meeting work on a phone | [Before](interaction-redesign/before-detail-dark-phone.png) | [After](interaction-redesign/after-detail-dark-phone.png) |
| Meeting schedule | [Before](interaction-redesign/before-schedule-dark.png) | [After](interaction-redesign/after-schedule-dark.png) |
| Guest preparation | [Before](interaction-redesign/before-join-light-phone.png) | [After](interaction-redesign/after-join-light-phone.png) |
| Member pre-join | [Before](interaction-redesign/before-live-dark.png) | [After](interaction-redesign/after-live-dark.png) |
| Member pre-join on a phone | [Before](interaction-redesign/before-live-light-phone.png) | [After](interaction-redesign/after-live-light-phone.png) |
| Document metadata | [Before](interaction-redesign/before-documents-dark.png) | [After](interaction-redesign/after-documents-dark.png) |
| Mobile library | [Before](interaction-redesign/before-documents-light-phone.png) | [After](interaction-redesign/after-documents-light-phone.png) |
| Upload | [Before](interaction-redesign/before-upload-light.png) | [After](interaction-redesign/after-upload-light.png) |
| Upload on a phone | [Before](interaction-redesign/before-upload-dark-phone.png) | [After](interaction-redesign/after-upload-dark-phone.png) |
| Deletion history | [Before](interaction-redesign/before-deletions-dark.png) | [After](interaction-redesign/after-deletions-dark.png) |
| Deletion history on a phone | [Before](interaction-redesign/before-deletions-light-phone.png) | [After](interaction-redesign/after-deletions-light-phone.png) |
| Task board | [Before](interaction-redesign/before-board-dark.png) | [After](interaction-redesign/after-board-dark.png) |
| Files | [Before](interaction-redesign/before-files-light.png) | [After](interaction-redesign/after-files-light.png) |
| Providers | [Before](interaction-redesign/before-providers-dark.png) | [After](interaction-redesign/after-providers-dark.png) |
| People | [Before](interaction-redesign/before-team-light-phone.png) | [After](interaction-redesign/after-team-light-phone.png) |
| Workspace settings | [Before](interaction-redesign/before-settings-light.png) | [After](interaction-redesign/after-settings-light.png) |
| Personal settings | [Before](interaction-redesign/before-account-dark-phone.png) | [After](interaction-redesign/after-account-dark-phone.png) |
| Sign-in | [Before](interaction-redesign/before-signin-dark.png) | [After](interaction-redesign/after-signin-dark.png) |
| Sign-in on a phone | [Before](interaction-redesign/before-signin-light-phone.png) | [After](interaction-redesign/after-signin-light-phone.png) |
| Live room on desktop | [Before](product-redesign/room-1366.png) | [After](interaction-redesign/room-1366.png) |
| Live room on mobile | [Before](product-redesign/room-390.png) | [After](interaction-redesign/room-390.png) |

Additional views show the [privacy drawer with unavailable capture](interaction-redesign/after-consent-dark-phone.png) and [separate assistant audiences](interaction-redesign/after-tools-light-phone.png).

The starting library had a small disclosure above the filters, a long inline form and another disclosure below the results. The live meeting entry gave permission text and secondary actions nearly the same weight as connecting. The first revision solved those hierarchy problems but put Upload below Deletion requests on phones. It also clipped the default microphone label, repeated meeting context on narrow screens and split letters in Whiteboard and Knowledge. The follow-up puts Upload first, shortens the default option under labeled controls, reduces duplicate context and wraps whole meeting controls. A regression assertion checks the labels at both phone widths. I also reviewed the loading and retry views, keyboard focus, menu placement, device-denied state, public composer, disabled connectors, empty rows, document metadata and dialog spacing.

## Engineering verification

| Check | Observed result |
| --- | --- |
| `TURBO_FORCE=true UV_OFFLINE=1 bun run check` with a loopback API target and CPU affinity | Passed. Prettier, architecture boundaries, five lint tasks, six type-check tasks, five test tasks and three builds ran uncached. OpenAPI lint retained two existing `operation-2xx-response` warnings. |
| Repository tests | 286 passed across web (77), API (178), contracts (17), collaboration (8) and mobile (6). This target excludes the independent database suite. |
| Final refinements | Web lint, TypeScript generation and check, and `bun run --cwd apps/web build` passed again. Next.js generated all 14 static outputs. Focused Bun tests for document upload, consent, public and private assistants, shell, files and tasks passed 17/17 across seven files. |
| `bun run --cwd apps/web test:experience` | 46/46 passed, zero skipped in the production Chromium preview. Eight widths (360, 390, 768, 1024, 1280, 1366, 1440 and 1920 pixels), two themes and 30 route states give 480 horizontal overflow checks. Keyboard tests cover workspace and account navigation, forms, scheduling, consent, invitations, library filters and recovery. |
| Automated accessibility | All 82 inspected states passed the configured rules. The production preview runs axe on light desktop and dark phone layouts and on additional interactive states, using the WCAG A and AA rule tags configured in the test. The governed upload fixture initially caught a heading-level jump. Restoring a section heading fixed it. The fixture’s scoped browser tests and the production preview use different CSS. |
| Local database and end-to-end tests | With fresh loopback PostgreSQL/pgvector, Moto, the CI ClamAV fixture and a disposable LiveKit server, both `agent-floor.test.mjs` and `rls.test.mjs` passed serially. The test runner provisioned isolated roles. No existing database was reset. |
| Prior full `taskset -c 0-2 bun run db:test` | **126/127 passed, one failed, zero skipped**. The failure and earlier related HTTP 409 are recorded in the [database findings](PRODUCT_REDESIGN.md#local-services-and-regression-results). The full 127-case run predates this interaction pass. The two focused files were rerun after changing the room. |

The real local room test toggled synthetic camera and microphone before joining. It checked both clients, retained drafts and participant tiles, keyboard dismissal and focus return for device and privacy controls, visibility of Leave meeting across eight widths, and a local server interruption. Recovery took 21.476 seconds in the last run with the microphone muted and camera off. Three clients recovered decisions in 219 ms and restored notes. These are single-run measurements. The browser fixture also checks that opening and canceling privacy review sends no meeting mutation. Separate component tests exercise grant, pending confirmation, failed revoke, retry and synchronization.

The browser runs use loopback listeners and headless Chromium. To reproduce the visual suite, build first and set `VAARTIVA_TEST_SCREENSHOTS` to an absolute directory as described in the [web README](../../apps/web/README.md). The additional paired screenshots came from the same preview and fixtures with explicit viewport, theme and panel selections. The final working tree passed `git diff --check`.

### Performance observations

The preview records the sum of encoded script sizes and intercepted calls after initial navigation in a reused browser context. These diagnostics include fixture behavior, prefetching and timing. They do not measure field performance or cold-start Web Vitals.

| View | Previous → current script KiB | Previous → current calls |
| --- | --- | --- |
| Home | 163 → 164 | 9 → 9 |
| Meetings | 166 → 167 | 4 → 4 |
| Library | 175 → 177 | 8 → 8 |
| Live pre-join | 414 → 418 | 15 → 16 |
| Guest entry | 376 → 378 | 1 → 1 |
| Account | 167 → 168 | 4 → 4 |
| Workspace settings | 163 → 164 | 6 → 6 |

The live route still carries the most script weight. The extra observed call coincides with the change to an explicit transcription fixture. The measurements cannot establish causation. Workspace feature imports remain split, history loads on demand, document search requires submission and the private assistant opens on demand. Keeping the room and consent components alive retains their background subscriptions.

## Limitations and readiness

- **Blocking** — [the concurrent speech gate assertion](../../apps/api/tests/database/agent-floor.test.mjs#L260) returned true where the test expected false after a human turn. It exercises backend logic directly. A serial pass does not explain the concurrency failure or prove that speech is suppressed under load. The cause remains unverified. No lease, permission, assertion or approval requirement was relaxed.
- **Verified within the fixtures** — role-sensitive actions, guest waiting, consent state and retry, upload integrity and quarantine presentation, scope filtering, explicit deletion confirmation, cleanup state, keyboard and responsive workflows. The earlier database run exercised real scanning and scoped access. Most visual tests use intercepted business responses.
- **Unverified** — physical camera, microphone, screen capture and shared audio, real provider processing and OAuth, delivered emails, production credentials, network conditions outside loopback, Safari, Firefox, native screen readers, real phones and production performance. Automated checks do not establish full accessibility conformance. Native mobile workflows were not redesigned. No migration, deployment or production data change was performed.
