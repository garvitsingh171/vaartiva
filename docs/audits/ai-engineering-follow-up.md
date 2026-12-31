# AI engineering follow-up

Baseline `10672ac` plus the existing Deepgram/OpenAI migration working tree. Reviewed ADR-0008, managed transcription, workspace AI governance, interactive assistant, facilitator and turn observation policies, agent configuration and dispatch, knowledge embedding policy, service authentication, CI and the web App Router guidance. Traced the existing API-owned dispatch, PostgreSQL role functions, Python worker and LiveKit publisher before extending them.

## Engineering status

| Area | Implementation and remaining checks |
| --- | --- |
| Public OpenAI text | The enabled worker can stream through the existing assistant runtime. Project, model, deployment revision and request/response caps must match the API’s reservation. A restricted database grant binds the deployment to one workspace and meeting. Existing policy revision, host, session, generation, owner lease, requester membership and evidence checks still apply. File the provider entitlement and retention review before configuring real credentials. |
| LLM and speech spending | PostgreSQL serializes all reservations for a deployment. It applies cumulative request counts and deployment, workspace, meeting and participant ceilings. A committed reservation is charged at the worst-case rate before any provider call. Replays never authorize a second dispatch. Completion with validated usage reconciles the charge. Uncertain, cancelled and expired attempts retain the original charge. Expiration is recovered on a later reservation or via the operator command. |
| Public spoken replies | India Flux synthesizes separately reserved sentences through the existing public playback permits. Direct websocket uses `wss://api.in.deepgram.com/v2/speak`, opt-out, raw 24 kHz PCM, exact model handshake and bounded output. Signed authority and separate playback consent govern publication. Europe/US OpenAI Speech remains staged only. Actual pronunciation, code-switching and latency await supervised acceptance. |
| Explicit spoken-question drafting | A participant can copy their own recently finalized live caption into the public question editor. The user reviews it and submits through the existing explicit path. The draft stays in the browser until submission. Participant identity, active capture and consent, bounded length and the live caption window apply. This uses the existing LiveKit transcription feed. |
| Opt-in proactive speech | The India path reuses deterministic agenda and decision reminders, current turn observation, the separate facilitation and playback permissions, and speech reservations. Capture and assistant authority remain independent. Real microphone keyword invocation, requester-scoped continuous speech capture and provider-backed private audio still require implementation. The web private assistant now supports on-device read-aloud for completed authorized answers. |
| Native tool calls | Responses can plan one scoped read-only source lookup, validate the reference, require a second application spend permit, submit its result, and stream a structured answer. Exercised with mock provider HTTP. The released specialist dispatch retains its one-call profile. Durable per-specialist tool dispatch, cancellation across replica boundaries, and real model profile selection are still pending. Connector draft/approval paths remain API-owned. |
| India embedding pathway | Added an executable loopback-only synthetic comparison for multilingual E5 Base and BGE-M3. Exact model/revision and differentiated vector dimensions are checked. The normal application still uses the existing keyword and approved OpenAI-vector paths. India-hosted production ingestion/index routing, staged re-embedding and hardware measurements remain open. |
| Deepgram captions/transcripts | Existing Nova-3 India handling, opt-out, reconnect and consent fencing exercised in isolated tests. Account entitlement, throughput, billed opt-out and multilingual audio quality require approved live acceptance. |

## Spending and isolation

- API reservations bind current room authority and exact workspace approval. The signed grant carries the deployment revision. Empty or mismatched configuration, revoked deployment or workspace grant, missing current room authority and exhausted caps fail closed.
- Text reserves one token per permitted input byte with framing headroom plus the entire output cap, including reasoning tokens. Speech reserves the approved rate against UTF-8 bytes of a committed sentence and reconciles to valid provider-reported characters. Usage outside the reservation stays conservatively charged. The ledger records case status, time and amount, plus a revision-specific requester key. It stores no prompt, source bytes or provider secret.
- A missing callback cannot release the budget. All API replicas share the same database row lock for reservations. Retrying a request reuses the existing request ID and never gives the worker a fresh provider permit. A cancelled in-flight request retains the maximum charge and loses output authority.
- Public OpenAI transactions restrict automatic evidence to approved document versions. A reviewed caption draft is explicitly submitted by its speaker. The assistant media role can publish only under current permits and has no microphone subscription. Transcription’s authorized track leases remain the source of proactive turn metadata. Active guests and incomplete track or consent coverage block proactive speech.
- Remove the API deployment UUID to disable new permits or revoke the deployment or individual workspace grant with the operator command. An in-flight vendor call can already have incurred a charge when revocation is processed. Existing heartbeat, turn and audio publication bounds fence delivery.

## Database and rollback

The additive migrations `20270319000000_assistant_provider_spending` through `20270323000000_authorized_proactive_speech` add restricted approval and reservation tables, speech rows, workspace readiness and budget diagnostics. Existing migrations and vectors remain intact. The migration fixture is disposable PostgreSQL 17 with pgvector. Verify status and drift before deployment. For rollback revoke grants or clear the API deployment UUID, stop the worker capability and restore the previous application image as needed. Preserve the additive tables for reconciliation. No production migration, paid provider call or external account mutation took place.

## India model candidates and acceptance

| Candidate | Documented capabilities | Evaluation needed |
| --- | --- | --- |
| Multilingual E5 Base | MIT, 12-layer multilingual encoder, 768 dimensions, query/passage prefixes and a 512-token limit. Candidate for CPU-first serving with bounded batching, with GPU testing for throughput. | Benchmark semantic top-1 and MRR for English, Hindi, romanized Hindi and code-mixed queries. Record p50/p95 query and document latency, peak process memory, CPU threads and, if tested, GPU memory and throughput. [Model card](https://huggingface.co/intfloat/multilingual-e5-base) |
| BGE-M3 dense | MIT, 1024 dimensions and up to 8192 tokens. The model card also supports sparse and multi-vector modes. The current evaluation uses dense vectors. Larger weights and longer contexts increase the provisioning and benchmark scope. | Compare ranking against E5 with the same query and document fixtures. Measure CPU and GPU separately under the intended maximum chunk length, batch and concurrency. [Model card](https://huggingface.co/BAAI/bge-m3) |
| Deepgram Flux India | Public docs list Hindi voice `flux-rajesh-hi`, Hindi text normalization, English voices with Indian accents, and the India endpoint. The funded project’s voice entitlement and contracted per-character tariff need confirmation. | Listen to English, Hindi and Hinglish with names, dates, amounts and technical terms. Record time to first playable audio, interruptions, pronunciation, naturalness and language switching. Exact model quality across mixed-language sentences remains unmeasured. [India endpoint](https://deepgram.com/blog/deepgram-india-endpoint-now-generally-available) · [Flux voices](https://developers.deepgram.com/docs/flux-tts/voices) · [Flux streaming](https://developers.deepgram.com/reference/text-to-speech/speak-flux?explorer=true) |
| AI4Bharat Indic Parler-TTS | Apache-2.0, Hindi and Indian English support, self-hostable. Candidate if managed Flux quality or project terms differ from the review. | Measure first audio, cancellation and compute/memory requirements in the intended India deployment. Use a fixed licensed voice and no uploaded reference audio. No production adapter is activated. [Model card](https://huggingface.co/ai4bharat/indic-parler-tts) |

For the offline embedding comparison, serve each fixed model commit on loopback using a pinned Text Embeddings Inference image. Disable truncation, egress and payload logging. The score path accepts only fictional built-in data and validates `/info` and vector shape. Benchmark results from mocked vectors verify the harness. Obtain an actual model run on the reviewed target before selecting weights. For production, key a new vector table and cosine index by the model revision, dimension, normalization and chunking configuration. Preserve existing 1536-dimensional vectors. Run an additive resumable backfill subject to the existing source/access policy, build the index, evaluate scoped hybrid ranking, and switch query/write configuration together. Roll back by restoring the last approved read configuration or keyword mode. [Text Embeddings Inference](https://huggingface.co/docs/text-embeddings-inference/en/quick_tour)

The initial CPU trial pinned E5 to `d128750597153bb5987e10b1c3493a34e5a4502a` and BGE-M3 to `5617a9f61b028005a4858fdac845db406aefb181`. The TEI services stayed in model startup waiting for large ONNX artifacts. Bounded direct downloads received 48.1 MB of 1.11 GB for E5 and 172.7 MB of 2.27 GB for BGE-M3 before timing out. No ranking, inference latency or loaded model memory was measured. The reported model dimensions are from the upstream model cards and verified fixture shapes.

On December 31, 2026, both full weight artifacts matched their published SHA-256.
After E5 exceeded the local Docker VM memory limit during TEI initialization,
the two pinned exports ran natively on an Intel Core i5-1334U with ONNX Runtime
1.24.4 and four inference threads. The evaluation used eight fictional documents
and nine distinct English, Hindi and Hinglish prompts repeated three times.
E5 used query/passage prefixes and mean pooling. BGE-M3 used its dense output.
Both runs normalized their vectors and used the same scorer.

| Candidate | Dimensions | Top-1 and MRR per language | Eight-document batch | Query p50 | Query p95 | Process peak RSS |
| --- | --- | --- | --- | --- | --- | --- |
| Multilingual E5 Base | 768 | 1.00 and 1.00 | 559.45 ms | 55.36 ms | 90.07 ms | 2,143.89 MiB |
| BGE-M3 dense | 1024 | 1.00 and 1.00 | 1,015.99 ms | 122.23 ms | 198.27 ms | 1,603.22 MiB |

These figures cover the development host and this small synthetic corpus.
The target India deployment still needs model serving, corpus-level quality
and load tests, versioned routing and index/backfill verification. The model
loader verified E5 weight SHA-256
`84a4d426f7e87a6bf5bf195f0bae2c4a7d15f675b23ca96f42fab8326d7a77aa`
and BGE-M3 external weights SHA-256
`1eebfb28493f67bba03ce0ef64bfdc7fc5a3bd9d7493f818bb1d78cd798416b4`.

## Current deployment decision

| Mode | Decision |
| --- | --- |
| Basic meetings | **Conditional GO** after normal staged TLS, TURN, SMTP, Google OAuth, device and network acceptance. |
| Deepgram captions and saved transcription | **Conditional GO** after project review, managed deployment and workspace approval, and separate supervised checks for temporary versus durable text. |
| Public India text | **Conditional GO for a bounded synthetic trial** after account entitlement, model, pricing and processing approval. Public production acceptance remains pending. |
| Public India voice and deterministic spoken reminders | **Conditional GO for a bounded synthetic trial** after confirming the exact voice, entitlement and scopes, and reviewing language and interruption quality. |
| On-device private read-aloud | **Verified with a Chromium fixture.** Uses the completed authorized reply and explicitly selects a local voice. Capture and network synthesis are outside this feature. |
| Live keyword invocation, specialist tools in production and India-hosted semantic retrieval | **NO-GO** pending the engineering work above and independent acceptance. |
| Full AI-enabled production | **NO-GO** until the remaining internal and external gates close. |

The [provider-account acceptance runbook](../setup/provider-account-acceptance.md) records five independent supervised trials, environment settings, activation gates and rollback. Global OpenAI trials use fixed fictional fixtures in an operator-only ledger. India workspace settings continue to require the separate approved regional path.

## Changed modules

| Owner | Code |
| --- | --- |
| Business API and PostgreSQL | `apps/api/src/modules/meeting/assistant.routes.ts`, `assistant-worker.ts`, `assistant.service.ts`, `assistant-context.ts`, `facilitation-controls.ts`, `transcription.routes.ts`, the workspace AI status service, the authorized knowledge retrieval filter, `apps/api/prisma/schema.prisma` and the five migration directories above. |
| Worker | `services/ai-worker/app/config.py`, `main.py`, `routes/assistant.py`, `assistant_runtime.py`, `assistant_providers.py`, `assistant_openai.py`, `assistant_deepgram.py` and the evaluation command `app/evaluation/local_embeddings.py`. |
| Web | Meeting media, tools, captions and assistant panels, the public Ask editor, caption selection, assistant failure messages and facilitation controls under `apps/web/src`. |
| Operator, contracts and evidence | `apps/api/scripts/configure-assistant-provider.mjs`, API and worker environment templates, the Business API and worker OpenAPI contracts and generated types, shared facilitation validation, restricted-role spending and facilitation suites, provider/tool and local embedding tests, LiveKit scenario, operator runbook and architecture notes. |

## Executed verification

- The full API unit suite passed 190 tests. API build, lint, typecheck, contracts and architecture checks passed. The selected existing assistant, capture, workspace and Deepgram database group passed 13 checks. Three final spending and operator tests verified a hard deployment ceiling across two distinct workspaces, settlement, replay, expiration, denial before a provider call, policy previews and scoped revocation. Mock and authorized India proactive tests passed against attributed track fixtures.
- The full worker suite passed 318 tests. Ruff and contract exports passed.
- Disposable PostgreSQL 17 applied the migration chain, including all five additions. Prisma reported no schema drift. No production database or migration history was changed.
- Web tests passed 90 checks and the experience suite passed 54 browser checks. The new caption test covers foreign speech, assistant output, gaps and stale caption exclusion.
- Local LiveKit carried synthetic microphone input and PCM replies through the mock OpenAI and mock India Flux paths. A native SDK shutdown abort occurred after the audio assertions. The fixture now completes native teardown before the event loop exits, and the final runs exited successfully.
- The production worker image ran healthy as non-root with network access disabled and no provider credentials. Provider simulations used intercepted HTTP and WebSocket transports. Actual account entitlements, spoken Hindi and Hinglish quality, multi-replica production behavior and provider charges await supervised verification.


## Provider-account follow-up verification

The Global runner was exercised with mocked OpenAI HTTP and WebSocket responses.
The PostgreSQL integration tests verified the single-attempt reservation under
concurrency, role restrictions, replay, revocation and expiry. The operator CLI
previewed all three scopes and checked approval, credential rejection and closeout
using a disposable ledger. Managed Deepgram tests verified consent, temporary
versus durable text and rejection above the synthetic lifetime spend cap.
Chromium verified local voice selection, remote-voice rejection, and stop behavior
when playback or private answer access is withdrawn. The verified device used a
browser voice fixture for this check. No paid inference or real workspace transfer
was performed.
