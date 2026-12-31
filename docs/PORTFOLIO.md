# Demonstration and interview kit

## Two-and-a-half-minute recording

| Time | Screen and narration |
|---|---|
| 0:00–0:15 | Show a small team's workspace. “We need to remember which launch date we actually agreed on and who will follow up.” |
| 0:15–0:40 | Start a room with AI turned off. In a second browser request guest access. Switch back, admit the guest and send a chat message. |
| 0:40–1:00 | Edit shared notes in two windows, then confirm a Decision Card and show its owner. Point out that the guest cannot access the workspace library. |
| 1:00–1:35 | Show the fictional Atlas document, ask a private question and open its evidence. Keep the room chat visible in the other window. If using the local provider, say “The graph is running with a simulated model that quotes the source.” |
| 1:35–1:55 | Show an internal task awaiting review in a prepared fixture, then the receipt. If no proposal is available, create a task manually and explain which part you performed. Never simulate a successful remote write in a live account. |
| 1:55–2:20 | Show the [graph](AI.md) and retrieval results. Explain a missed paraphrase and why unsupported answers should abstain. |
| 2:20–2:30 | Close on the hosted URL only after verification. Otherwise show the local README and testing instructions. |

### Before recording

- Use fictional accounts, a separate guest profile, two browser windows and an empty notification tray. Close consoles, email inboxes, environment files and token-bearing invite URLs before capture.
- Check camera and microphone permissions, headphones, readable zoom, captions, keyboard focus and narrow-screen reflow. Obtain permission before recording anyone. Meeting recording is outside the product.
- Start only required workers. Confirm the document says Ready. Rehearse the exact source link, revoked-user denial and task history. Prepare a clean restart if the provider is unavailable.
- Label mock inference, mock speech, synthetic devices and connector fixtures on screen. Publish no screenshot of a secret or unrelated account.
- Record at 1080p, review audio and captions, and test links in a signed-out window. Keep claims aligned with [feature status](PRD.md).

## Résumé draft

**Vaartiva — real-time collaboration and document retrieval** · TypeScript, Express, Next.js, PostgreSQL, Python, LangGraph, LiveKit

- Built a web meeting workflow with scoped guest admission, real-time shared notes, version recovery and human-approved follow-up actions.
- Implemented permission-aware retrieval and cited structured drafts with pgvector and LangGraph. Measured 0.80 Recall@3 on ten fictional multilingual text-search questions and tested isolation against 513 closer inaccessible vectors.
- Consolidated 117 historical migrations into five fresh database migrations. Verified repeat deployment, schema consistency and multi-browser meeting recovery locally.

Use only bullets you can demonstrate and explain. Describe hosted deployment, real-provider accuracy and adoption only after collecting corresponding evidence.

## LinkedIn draft

I’ve been building Vaartiva, a web meeting app for small teams. A question I kept coming back to was how someone could ask about a private document during a meeting without putting the answer in the room chat.

My implementation separates the public room from private, cited drafts. Express checks access before retrieval and again when a result comes back. LangGraph routes the question, and a person reviews proposed actions before execution.

I tested the meeting workflow locally with multiple browser sessions and a guest. My first ten-question multilingual retrieval benchmark found the intended source in the top three eight times. The two misses give me a concrete way to test whether semantic retrieval improves paraphrases.

I’m preparing a demo and would welcome feedback on retrieval evaluation, real-time systems and making AI features easier to understand. Live model and hosted service verification are still pending.

## Questions to rehearse

| Interview question | What to explain |
|---|---|
| Why separate Express and Python? | Express owns identity, data and grants. Python can process a bounded job without unrestricted SQL access. A signed digest prevents swapping its input. |
| Why keep PostgreSQL when you have R2? | Objects hold bytes. Relational rows hold membership, scope, version and deletion state. Vectors refer to chunks with traceable source positions. |
| How would a tenant leak occur? | Ranking everything before filtering can exclude the only authorized result. Scope first, rank eligible rows, then check access again when opening a citation. |
| What does 0.80 mean? | Eight of ten queries found their target in the first three. MRR discounts lower ranks. The benchmark measures local text retrieval. A grounded answer needs claim-by-claim review. |
| Why LangGraph? | A conditional edge selects an allowed specialist. A bounded inference returns a schema-checked draft. Evidence verification and cancellation are explicit steps. A chain of autonomous agents would add cost here. |
| How do you prevent a duplicate issue? | Bind an exact proposal to its digest. Claim one operation, verify authorization and store the receipt. Reconcile ambiguous provider outcomes before another attempt. |
| What does MCP add? | A standard discovery and invocation protocol for an approved external read. The server URL, tool and repository are constrained by application code. |
| What happens if speech fails? | Keep the ordinary meeting available. Preserve useful text, report speech failure, invalidate the audio lease on withdrawal and avoid presenting partial words as a saved transcript. |
| What limits free hosting? | Cold starts, separate process hours, outbound bandwidth, database wake-ups and scanner memory. Demonstrate the measured local system first and verify cloud constraints independently. |
