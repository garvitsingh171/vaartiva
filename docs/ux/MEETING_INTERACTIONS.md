# Vaartiva meeting interactions

This review covers the live web room and the two paths into its waiting room. The [previous milestone](DEDICATED_MEETINGS.md) covers the wider workspace, design system and dedicated meeting route.

## Experience and design decisions

The stage, top status bar and controls stay in the same room as the conversation. A host can see a visitor arrive while sharing a screen, decide on the spot or open the queue, then return to an unsent chat message. The person waiting sees a real local preview, their identity and the available invitation information. Admission still requires a separate action to connect media.

| Problem observed in the earlier client | Change and reason |
| --- | --- |
| A raised hand appeared as small text beside microphone state. | A persistent amber hand, a brief entrance and a thin accent mark the tile. The independent blue speaker indication and activity icon still work during a raise. The gallery keeps its order. |
| Participants repeated names, connection labels and moderation links. | Numbered hands lead the list in server order. Remaining people appear once. Initials, roles and device icons leave room for long names. Search appears beyond two entries. Per-person actions distinguish local pinning from host decisions. |
| The chat form occupied the top of a mostly empty pane. | The audience stays above a scrolling conversation. Sender groups, local times and an anchored expanding composer keep a short reply easy to send. New messages do not pull a reader away from earlier history. |
| Guests had to infer how to withdraw a request. | A labeled cancellation action stays beside the preview and device controls. The host sees a single arrival notification, direct decisions and the aggregate queue. The queue uses the actual request time. |
| Assistant, consent and transcript controls interrupted the stage. | Each has a destination in the same panel. Private and public questions have separate prompts, audience guidance and histories. Privacy separates personal choices from the meeting request. The caption button controls only local visibility. |

## Panel and state architecture

- `MeetingMediaConnection` retains room ownership, device operations, track attachment, recovery, admission subscription and the selected panel. `MeetingPanel` provides one named complementary region, a native section picker, close control, focus restoration and Escape handling. Desktop reserves space alongside the gallery. At 650 CSS pixels and below the panel occupies the content area above the call controls. Pre-join inspection, device setup and the overflow action menu retain dedicated dialogs.
- `MeetingToolbar` exposes the active action, pressed state and relevant counts. The meeting work editor mounts on first use. Previously opened tools stay mounted when hidden. Private history starts on explicit selection. Panel changes do not create a new LiveKit room or change track subscriptions.
- A local hand intent gives immediate feedback until the authenticated write and authoritative refresh settle. A revision guard discards stale reads that started before a hand change. Incoming hand alerts compare logical identity and server order, skip the local identity and the first snapshot, and expire after 4.2 seconds. Persistent badges follow the queue. Pinning is local.
- `MeetingChat` owns draft, scroll position, paging and delivery. It merges the API response and subsequent history by message ID, ordering by 64-bit sequence. Retries reuse the request ID for an unchanged draft. The reader can load earlier messages without losing the visible anchor. Only the unread count propagates to the parent. Drafts are in memory for this call.
- The assistant uses escaped React text, paragraphs, bold text, inline code and simple bullet lists. Citation buttons still resolve evidence through the authorized service. Caption lines render into the stage from the existing caption component. Finalized speech has separate history, speaker identification, timing, gap markers and follow controls.
- The waiting room reconciles guest and registered queues after event hints, reconnect and periodic refresh. In-flight decisions lock repeat submissions. Unavailable reads clear the snapshot. The queue can show stale-decision errors and refreshed results. Pending visitors retain the local preview across submission. An invalidated session clears access and a network interruption retries with backoff.

## API, permission boundaries and rollout

The original sign-out revoked the session but left a pending guest identity actionable in the host queue. The existing guest sign-out endpoint now withdraws that request in its audited transaction. The [guest access contract](../architecture/guest-access.md#withdrawing-a-pending-request) describes the status guard and concurrent admission behavior. Deploy migration `20270309000000_pending_guest_withdrawal` before the API. No production database was changed.

The database function accepts no identity parameters. It checks the authenticated guest, workspace, meeting, expiry and pending state. Existing host-only update policies remain in place. A successful withdrawal records `guest.request.withdrawn` and sends the existing admission refresh event after commit. Signing out an already admitted session leaves the roster entry intact. The registered cancellation API, HTTP response shapes, token issuance, authorization scopes and consent ledger are unchanged.

The host and co-host enter through `/meet/[meetingId]`. The invitation and registered admission recovery flows enter through `/join`. A waiting visitor has no room client. A connected restricted guest sees only the tools available to that identity. Transcription, public AI speech and context retain independent authorization. Selecting a tool sends no prompt and grants no consent. No new providers or dependencies were enabled.

## Code and discovery

| Area | Files reviewed or changed |
| --- | --- |
| Web call and navigation | `apps/web/src/components/meeting-media-connection.tsx`, `meeting-toolbar.tsx`, `meeting-tools.tsx`, new `meeting-panel.tsx`, `room-elements.tsx`, and `icon.tsx` |
| Live participation | New `meeting-chat.tsx`, `meeting-people.tsx`, `meeting-engagement.ts`, plus `waiting-room.tsx`, `local-device-preview.tsx`, `registered-meeting-join.tsx`, `src/app/join/page.tsx`, `src/lib/access-api.ts` |
| AI, consent and captions | `meeting-assistant.tsx`, `ask-vaartiva.tsx`, `private-assistant.tsx`, new `assistant-response.tsx`, `transcription-consent.tsx`, `meeting-captions.tsx` |
| Styling and synchronization | `src/app/call.css`, `src/app/room.css`, `meeting-agenda.tsx`, `src/lib/artifact-events.ts` |
| API | `apps/api/src/modules/guest/guest.service.ts`, the new migration and `apps/api/tests/database/rls.test.mjs` |
| Browser and unit checks | `apps/web/tests/meeting-media-browser.assert.mjs`, `meeting-browser.assert.mjs`, `experience-browser.node.mjs`, `assistant-browser.node.mjs`, `transcription-consent-browser.node.mjs`, new `meeting-engagement.test.mjs` and `meeting-panels*` fixtures |

Discovery included the repository tree, root and web agent instructions, README, PRD, MVP scope, ADRs 0001–0009, bundled Next client and styling guidance, brand and accessibility guidance, design tokens and the capability audit. I traced the lobby, invitation, waiting, room, chat, assistant and transcription components through the web clients, shared room and OpenAPI contracts, API guest and engagement services, admission events, authorization and RLS. Reference documents included [meeting management](../architecture/meeting-management.md), [guest access](../architecture/guest-access.md), [authorization](../architecture/authorization-and-rls.md), [interactive assistant](../architecture/interactive-assistant.md), [transcription](../architecture/transcription-pipeline.md) and [collaboration](../architecture/collaborative-workspace.md).

## Accessibility and rendering

The side panel has a native, labeled selector. Its close button returns keyboard focus to the invoking control when available, with the overflow control as a fallback. Escape respects text composition and the inner participant menu. Participants have a named search and clear action. Status icons include accessible text. Hand, speaker and microphone changes have distinct shapes and text as well as color. Reduced motion disables call animations and transitions. Enter submits chat, Shift+Enter adds a line and IME composition leaves the draft alone. The microphone and camera preview use stage colors even on hover in the light theme.

Tile layout and placement objects are memoized. Chat updates and caption changes stay in their own components. Meeting work and reminders share one scoped agenda stream. The original details page, a second meeting tab and the room could otherwise tie up the browser's HTTP/1 connection pool. In the dedicated room over HTTP/1, tasks, polls and files use existing periodic, visibility and online refresh plus a focus refresh. This can delay remote work updates by a polling interval. Other routes keep push updates. The admission stream and its fallback reads remain active for authorized hosts.

## Visual comparison

These are local Chromium captures with test accounts, browser devices and a disposable LiveKit server. The earlier production bundle was still available after the original temporary captures were cleared. The baseline capture used a single connected host. The new room includes a second connected participant. Tile widths differ with participant count. Select a preview to open the full-size capture.

| View | Earlier application | Redesigned application |
| --- | --- | --- |
| Raised hand | [![Previous raised hand](meeting-interactions/before-hand.png)](meeting-interactions/before-hand.png) | [![Redesigned raised hand](meeting-interactions/after-hand.png)](meeting-interactions/after-hand.png) |
| Participants and queue | [![Previous participants and queue](meeting-interactions/before-people.png)](meeting-interactions/before-people.png) | [![Redesigned participants and queue](meeting-interactions/after-people.png)](meeting-interactions/after-people.png) |
| Empty conversation | [![Previous empty conversation](meeting-interactions/before-chat.png)](meeting-interactions/before-chat.png) | [![Redesigned empty conversation](meeting-interactions/after-chat.png)](meeting-interactions/after-chat.png) |
| Host admission | [![Previous host admission](meeting-interactions/before-waiting.png)](meeting-interactions/before-waiting.png) | [![Redesigned host admission](meeting-interactions/after-waiting.png)](meeting-interactions/after-waiting.png) |
| Guest waiting | [![Previous guest waiting](meeting-interactions/before-guest.png)](meeting-interactions/before-guest.png) | [![Redesigned guest waiting](meeting-interactions/after-guest.png)](meeting-interactions/after-guest.png) |
| Assistant audience | [![Previous assistant audience](meeting-interactions/before-assistant.png)](meeting-interactions/before-assistant.png) | [![Redesigned assistant audience](meeting-interactions/after-assistant.png)](meeting-interactions/after-assistant.png) |
| Consent and restrictions | [![Previous consent and restrictions](meeting-interactions/before-privacy.png)](meeting-interactions/before-privacy.png) | [![Redesigned consent and restrictions](meeting-interactions/after-privacy.png)](meeting-interactions/after-privacy.png) |
| Caption display and transcript | [![Previous caption display and transcript](meeting-interactions/before-transcript.png)](meeting-interactions/before-transcript.png) | [![Redesigned caption display and transcript](meeting-interactions/after-transcript.png)](meeting-interactions/after-transcript.png) |

Additional captures show [chat with messages](meeting-interactions/after-conversation.png), [the arrival prompt](meeting-interactions/after-arrival.png), [guest waiting on a phone](meeting-interactions/after-guest-phone.png), [mobile chat](meeting-interactions/after-390.png) and [screen sharing alongside chat](meeting-interactions/after-share-chat.png). The live test meeting had processing disabled. Its captions view shows the actual unavailable state.

## Verification

| Requested behavior | Exercise and observation |
| --- | --- |
| Solo, pair, camera off and camera on | A host entered alone. A registered attendee joined independently. Both appeared with cameras off. A generated video stream reached the other client. |
| Local and remote raises, ordering, active speaker | Both clients raised and lowered hands. Two hands appeared in one queue. The host lowered a guest hand after searching by name. The [camera-on speaker](meeting-interactions/after-speaker.png) used a synthetic microphone and real LiveKit speaker detection. |
| Search, long rosters, scrolling | A separate Chromium fixture rendered 80 entries, including long names. It scrolled, filtered and cleared the query. No host actions appeared for the restricted viewer. |
| Chat | Two participants exchanged multiline and emoji text. The host also received guest chat. Counts appeared while closed. Drafts survived switching. The browser fixture covered a long URL, escaped markup, IME Enter, 503 retry with the same request ID, older-page position and the first catch-up cursor. |
| Guest admission | The guest camera preview stayed mounted when the invitation was redeemed. The visitor had no room before admission. Host approval led to a separate join action. Further visitors withdrew and were denied. Both left the pending queue. |
| Assistant, privacy and speech | In the live room the host switched between [private](meeting-interactions/after-private.png) and [public](meeting-interactions/after-public.png) without submitting a prompt. Opening privacy left the toolbar accessible. Separate tests covered failed consent changes, withdrawal, cancellation, evidence and restoration. |
| Captions and transcript | The room toggled display independently of processing. The browser fixture used 32 synthetic finalized segments to verify scrolling and the stage caption target. Other fixtures covered interim text, gaps, follow behavior, revocation and reconnection. |
| Sharing, recovery, keyboard and reduced motion | The host presented a generated canvas with the chat panel open. The media server was stopped and replaced with Participants open. Escape returned focus. The host browser emulated reduced motion. The fixtures use keyboard submission, Shift+Enter, and composition events. |

Live room checks measured document overflow, stage and toolbar positions, panel overlap and control bounds with chat open for both connected registered clients at 360×800, 390×844, 768×1024, 1024×768, 1280×720, 1366×768, 1440×900, 1920×1080, 1024×576 and 853×480. Compare the [laptop](meeting-interactions/after-1366.png) and [short viewport](meeting-interactions/after-853.png). Presentation and video remain on dark stage surfaces in either theme.

The review caught three issues that were corrected and retested. The public composer could cover its audience guidance. Remote video had an unsized wrapper and left part of a tall tile empty. Initial chat history arrived newest first while forward pages arrived oldest first. The client now normalizes the page order and tests the first subsequent sequence. The API test also accounts for all three durable browser messages when verifying older history.

## Results and limits

| Verification | Observed result |
| --- | --- |
| Formatting and source boundaries | `bun run format:check`, `bun run architecture:check` and `git diff --check` passed. |
| Static checks | All six typecheck and five lint targets ran uncached and passed. Redocly retained two existing `operation-2xx-response` warnings on Zoom RTMS activation and the integration provider callback in the unchanged business OpenAPI file. |
| Workspace suite | `bun run test` ran all five targets. 292 passed across web (83), API (178), contracts (17), collaboration (8) and mobile (6). |
| Database and media | 37 targeted tests passed across guest, consent, database, captions, transcription, transcript, assistant and private assistant HTTP suites. The separate restricted runtime suite passed against fresh loopback PostgreSQL, storage, ClamAV, Hocuspocus and LiveKit. The agent speaking-floor test also passed separately. |
| Recovery | The final LiveKit restart took 21.641 seconds to restore both participants. The participant panel stayed open with camera and microphone off. Notes restore and decision recovery passed. This observation is specific to the local setup. |
| Production | All three build targets ran uncached and passed. The `bun run --cwd apps/web test:experience` test runner reported 50 passed and zero failed, skipped or cancelled. A repeat run exited successfully and confirmed all 50 results. The suite used intercepted synthetic business responses. |
| Theme and accessibility coverage | The production preview exercised 31 views in light and dark at eight widths from 360 to 1920 pixels, with axe checks at 1366 light and 390 dark and on additional interactive states. The live room used separate real client contexts and measured ten viewport sizes. |

See [light lobby](meeting-interactions/after-lobby-light.png), [dark mobile lobby](meeting-interactions/after-lobby-dark.png), [waiting after a camera denial](meeting-interactions/after-denied-device.png) and [synthetic transcript fixture](meeting-interactions/fixture-transcript.png). The last capture uses minimal fixture styling and generated speech records. The earlier bundle was used solely to record the prior UI. The abbreviated baseline capture omitted decision creation, so the surrounding export test lacked a decision record. The full redesigned workflow included it and passed.

An earlier baseline run of the public speaking-floor test reported an expired stream lease. The same test passed on its isolated rerun. The [earlier review](DEDICATED_MEETINGS.md) records related timing sensitivity. The local tests did not cover physical devices, hardware echo cancellation, real desktop capture, screen readers, Safari, Firefox, production network conditions or live AI inference. Browser tests used fake camera input, generated test audio and a generated canvas. No external speech or inference provider was enabled. Large-list testing used a synthetic roster, without a production-scale media load test or CPU profile. The full database matrix was not rerun in this pass.
