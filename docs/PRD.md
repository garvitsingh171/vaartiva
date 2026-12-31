# Vaartiva web MVP · VRT-001 and VRT-002

Students and small teams need a room that works with AI turned off, a record of what they decided and a way to check where a suggested answer came from. The target is six people plus one visible assistant. A private question stays separate from shared discussion. This is the current scope and acceptance record for January 2027.

**Working and verified** means the named local path ran. **Awaiting configuration** means the adapter exists and actual provider acceptance is outstanding. **Partial** identifies the unverified or missing part. **Deferred** means it is outside this release or still queued. No row implies production launch.

## Feature evidence

Paths in the evidence column refer to [API integration tests](../apps/api/tests/database/), [web tests](../apps/web/tests/) or [worker tests](../services/ai-worker/tests/). The [architecture](ARCHITECTURE.md) maps them to runtime code.

| ID and scope | Status | Evidence and remaining limits |
|---|---|---|
| F01 Identity and workspaces | Working and verified locally | `auth.test.mjs`, `workspace.test.mjs`, `membership.test.mjs`. Password, verification, profile, personal and team roles. Google sign-in and hosted email await configuration. |
| F02 Guests and admission | Working and verified | `guest.test.mjs`, `meeting-links.test.mjs`, `rls.test.mjs`. A guest joined a real browser room, chatted, left and lost access on revocation. |
| F03 Meeting creation and scheduling | Working and verified | `rls.test.mjs`, `experience-browser.node.mjs`. Instant, scheduled, recurring, occurrence edits, co-host permissions, history and reconnect. |
| F04 Real-time media | Partial | `meeting-media-browser.assert.mjs` and `assistant_livekit_scenario.py`. Six isolated Chromium sessions with four guests each received the five other synthetic camera feeds. Separately, six SDK listeners connected with a simulated voice participant. Test physical devices and the live bot together before making a capacity claim. |
| F05 Sharing, chat and presence | Working and verified locally | `meeting-media-browser.assert.mjs`, `rls.test.mjs`. Screen sharing, hand, reactions, chat and device switching with test media. |
| F06 Agenda, notes and tasks | Working and verified | `notes-history.assert.mjs`, `task.assert.mjs`, collaboration tests. Shared edits, recovery, permissions and assignment. |
| F07 Polls and boards | Working and verified locally | `poll.assert.mjs`, `rls.test.mjs` and `whiteboard.service.ts`. Further mobile drawing polish remains. |
| F08 Decision Cards | Working and verified | `decision.assert.mjs` and browser reconnect. A person controls confirmation and supersession. |
| F09 Documents and citations | Partial | `knowledge.test.mjs`, `retrieval.test.mjs`, `rag-evaluation.test.mjs`. Real PostgreSQL, local object storage, ClamAV and permission checks. Paid semantic search awaits configuration. Expanded sources remain below. |
| F10 Captions and transcript | Awaiting configuration | `managed-deepgram.test.mjs`, `captions.test.mjs`, `transcription_livekit_scenario.py`. Attribution, consent withdrawal, persistence boundaries and synthetic audio verified. Real accuracy, latency and language coverage unknown. |
| F11 Visible assistant | Partial | `assistant-pipeline.test.mjs`, `assistant-provider-spending.test.mjs`, `assistant-voice.test.mjs`. Explicit text, cancellation, streamed states and voice publication with doubles. Live text and Flux playback unverified. Dedicated push-to-talk still needed. |
| F12 Private and specialist AI | Partial | `agents.test.mjs`, `private-assistant-http.test.mjs`, `test_agent_dispatch.py`. Private document drafts, decision analysis and summaries use the graph. Room responses follow the existing streaming path. No live quality claim. |
| F13 Approved internal tasks | Working and verified locally | `action-execution.test.mjs`. Approval, queue, cancellation, concurrent duplicate deliveries, transaction and receipt. Requires the job runner. |
| F14 External integrations | Partial | `github-mcp.test.ts`, `action-execution.test.mjs`, `productivity.test.mjs`. MCP discovery and calls, GitHub, Calendar events, Gmail drafts and Drive over synthetic transports. Owned calendar overlap checks use a test transport. Real OAuth, attendee availability and remote reconciliation remain outstanding. |
| F15 Recap and history | Partial | `decision.assert.mjs`, `task.assert.mjs`, `test_agents.py`. Confirmed work and evidence-backed draft components exist. No automatic, complete recap of live discussion or transcript-free inference. |
| F16 Permissions and data rights | Working and verified for tested paths | `rls.test.mjs`, `consent.test.mjs`, `governed-knowledge.test.mjs`. Tenant, guest, audit, deletion and revocation regressions. Schedule actual retention jobs before hosting. |
| F17 Resilience and access | Partial | `experience-browser.node.mjs`, room recovery and keyboard flows across desktop and narrow layouts. Physical mobile, assistive technology, bandwidth and deployment recovery still need testing. |

## What changed and how it was verified

The local recovery branch `recovery/pre-mvp-20261231` preserves the original work in progress. The comparison includes six files present locally beyond the original 1,263 tracked files. The 117th migration came from that pending work. The [architecture decisions](ARCHITECTURE.md) explain the retained services. The [database guide](DATABASE.md) maps the schema changes and the role of each table.

| Measure | Checkpoint `d745294` | Web MVP |
|---|---:|---:|
| Tracked files | 1,269 | 750 |
| Code files including tests, generated contracts and configuration | 633 | 623 |
| Markdown files in the repository | 152 | 16 |
| All files in `docs/` including images | 393 | 11 |
| Direct runtime / development declarations | 56 / 57 | 42 / 51 |
| Distinct direct dependencies | 80 | 68 |
| Prisma models | 99 | 98 |
| Migration directories | 117 | 5 |

Counts use Git paths, excluding ignored build output. Code includes JS, JSX, MJS, TS, TSX, Python and CSS. Declarations include repeated workspace references across all package manifests and the Python project and development groups. Most removed files were superseded documentation, screenshots and historical migrations. Other removals include the dormant native workspace, provider trial runner, second speech implementation, alternate text profile and unused Redis service.

The local release check ran 199 API unit tests, 142 database integration tests, 90 web tests, 54 production browser checks, 10 collaboration tests, two object storage checks and 319 Python tests. The database suite exercised restricted roles, real PostgreSQL and pgvector, Moto, ClamAV and local LiveKit. Follow-up checks for changed paths are separate reruns. No counts include live external AI or OAuth acceptance. See [retrieval and model evaluation](AI.md) and the [fresh database verification](DEPLOYMENT.md).

`TURBO_FORCE=true bun run check` passed formatting, architecture checks and all 16 uncached tasks across lint, types, tests and builds. Contract lint reported two warnings about missing 2xx responses. The Zoom activation endpoint always denies requests and the OAuth callback redirects on success. Python lint, format, tests and contract checks passed. The offline model evaluation still marks live-provider and full discussion coverage incomplete.

An isolated Compose rehearsal used fresh secrets, empty volumes and separate loopback ports. The first startup exposed a missing mount point for generated Prisma files under the read-only source directory. After fixing setup, both setup runs succeeded, all eight services became healthy and the second migration run had no pending work. Two fictional users registered through the Next.js proxy, verified email in Mailpit and signed in. The WebSocket upgrade passed. Scanner and ingestion checks ran separately from this default Compose boot.

To repeat the six-browser check, build the API, web and collaboration projects first. Use the [CI service configuration](../.github/workflows/ci.yml), a disposable loopback test database and a free block of three ports. From `apps/api` run the following.

```sh
VAARTIVA_TEST_SIX=1 LIVEKIT_TEST_IMAGE=livekit/livekit-server:v1.13.10 LIVEKIT_TEST_PORT=58360 node --test tests/database/rls.test.mjs
```

## Remaining work in priority order

Each estimate is hands-on engineering time. Waiting on approvals, provider reviews or service availability can extend the calendar. Plan 20–50 hours per ten days. Cut lower-priority work if live acceptance takes longer.

| Dates | Work and acceptance target | Estimate |
|---|---|---|
| Jan 1–2 · P0 | Rehearse the switch on the demo machine. Check the full knowledge profile, restore a document, and verify R2 CORS in an authorized sandbox. | 3–5 h |
| Jan 3–4 · P0 | Repeat the room exercise with physical devices, a mobile browser and the assistant. Verify a declining participant blocks managed capture. Check Nova-3 using consented fictional speech after a budget is approved. | 5–8 h |
| Jan 5–6 · P0 | Check project entitlement, real Global Responses and vector ingestion. Repeat the multilingual benchmark with paid embeddings, verify citations manually, check deletion and token costs. | 5–8 h |
| Jan 7 · P1 | Add push-to-talk with a visible hold/release state, test cancellation and compare both Flux voices. Keep text usable on speech failure. | 4–7 h |
| Jan 8 · P1 | Validate GitHub OAuth/MCP, one approved issue and duplicate recovery in a sandbox. Verify Calendar, Gmail draft-only and Drive access separately. | 5–9 h |
| Jan 9–10 · P1 | Rehearse restricted Neon roles and hosted cold starts, measure resource use, record a reproducible demo and rerun release checks. Deployment needs separate permission. | 5–9 h |
| Jan 11–15 · P1 | Finish consented live-discussion summaries, structured decision and task review, attendee availability if authorized and a shared private-inference spend ceiling. | 10–18 h |
| Jan 16–20 · P1 | Host if authorized and within budget. Verify email, reconnect and accessibility. Rehearse the [demo and interview](PORTFOLIO.md). | 8–14 h |
| Remaining P2 | Improve opt-in wake phrases, silent suggestions and mobile board controls. Add safe XLSX, OCR, selected repository files, URL ingestion with network isolation, and explicit notes/decision import. Expand ranking and real answer evaluation. | 24–45 h, likely beyond the sprint |

Keep recording, native clients, permanent personal memory, other connectors and external meeting capture deferred. Live provider trials require a separate cap and data authorization. See [AI](AI.md) for transfer boundaries and [deployment](DEPLOYMENT.md) for the account checklist.
