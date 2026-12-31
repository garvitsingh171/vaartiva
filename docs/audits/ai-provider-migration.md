# Deepgram and OpenAI migration

This records the migration baseline and its acceptance results. The [engineering follow-up](ai-engineering-follow-up.md) covers subsequent activation, spending, India voice, tools and local embedding work.

## Baseline inspection and migration plan

Baseline `10672ac`. Inspected the root and web repository rules, ADR-0003 and ADR-0008, provider and AI architecture, workspace governance, managed transcription, interactive assistant, agent evaluation, knowledge and privacy policies, deployment and verification guides. Traced the web AI settings and meeting controls through Express, Prisma policies, service JWTs, FastAPI runtimes, LiveKit and the provider boundary. Reviewed the worker dependency lock, settings templates, CI, Compose and operator scripts.

| Component | Existing provider or dependency | Disposition | Risk and verification |
| --- | --- | --- | --- |
| Assistant streaming and speech | Vertex Gemini and Cloud TTS, worker Google ADC, HTTP adapters, test fixtures and `google-auth[requests]` | Replace executable Google path with OpenAI Responses and Speech adapters. Keep historical ADR and issued profile identifiers for provenance. | Verify bounded streaming, cancellation, terminal status and usage. Keep live invocation behind a separate approval. |
| Structured agents | Source-echo simulation and unreleased Google profile metadata | Add structured response support to the provider interface and pass the existing schema from the orchestrator. Preserve the versioned simulation and result validation. | Untrusted evidence, schema drift and unsupported profiles must fail closed. |
| Live captions and transcript | Deepgram Nova-3 multilingual, India, improvement opt-out | Retain capture pipeline, format and purpose boundaries. Review current status diagnostics and re-run transport and RTC tests. | Check entitlement, consent withdrawal, spend caps and missed audio independently. |
| Knowledge and vectors | OpenAI small embeddings at 1536 dimensions, PostgreSQL pgvector, private R2 and ClamAV | Retain model identity, historical vectors and policy IDs. Review endpoint residency before using funded credentials. | Existing exact configuration and query grants must still apply. No implicit cutover or re-embedding. |
| OAuth and connector APIs | Better Auth Google login, Calendar, Drive, Gmail, Meet metadata | Retain. Google connector and consent configuration is independent of Vertex billing. | Run existing contracts and authorization tests. Real OAuth remains a separate acceptance step. |
| Infrastructure dependencies | No executable Google STT, embedding or object storage adapter found. Google references include historical ADRs, evaluation fixtures and inactive model metadata. | Retain history and provider-neutral contracts. Clean obsolete configuration from current setup instructions. | Confirm a basic worker can start with no provider credentials. |
| Voice input and proactivity | Explicit Ask, speech publication and interruption, synthetic keyword and rule-based facilitation | Preserve current purpose and authorization. A new microphone-to-assistant invocation path requires its own purpose, authority and supervised acceptance. | Capture consent does not authorize private or public LLM transfer. |

Sequence the work through provider transports and isolated tests, worker configuration and workspace status, transcription and retrieval verification, then the operator guide. ADR-0008 approves specific Google configurations only. The migration brief authorizes implementation with synthetic inputs and mock transports. Live activation and data transfer remain separate decisions.

## Result

The worker has no executable paid Google Cloud dependency. OpenAI Responses and Speech use the existing worker inference and media interfaces. Deepgram remains the caption and capture provider. OpenAI embeddings retain the deployed model identity and vector shape. The application continues to use Better Auth Google login and the separately permissioned Calendar, Drive, Gmail and Meet connectors. Basic meetings can operate with AI off.

Removed the Vertex and Cloud TTS adapters, HTTP tests, Google ADC integration, `google-auth[requests]` and its exclusive transitive dependencies, and the obsolete active setup variables. Retained ADR-0008, historical audit material and versioned Google profile metadata for provenance. The staged Google profile is ineligible for execution. The legacy disabled `google` selector is tolerated during a config upgrade and rejects enabled startup. No executable Google STT, embedding or storage client was present in the baseline.

### Runtime architecture and region

| Capability | Transport and selection | Conditions and model rationale |
| --- | --- | --- |
| Captions and transcription | `wss://api.in.deepgram.com/v1/listen`, Nova-3 multilingual, `mip_opt_out=true` | Existing contract uses PCM16k mono with 20 ms frames, partials and finals, 300 ms endpointing and bounded reconnect. English and Hindi are supported. Confirm exact account entitlement, India processing, improvement opt-out, metadata retention, quotas and actual code-switching accuracy. [Deepgram data handling](https://developers.deepgram.com/trust-security/your-data), [models and languages](https://developers.deepgram.com/docs/models-languages-overview/), [rate limits](https://developers.deepgram.com/reference/api-rate-limits) |
| Conversational text | Fixed `https://in.api.openai.com/v1/responses`, explicitly configured model, candidate `gpt-6-luna` | Published regional processing matrix covers India text with eligible projects and models. Luna is a low-cost text candidate supporting streaming and structured output. Verify the account entitlement and select a reviewed release before evaluation. `store:false` requests stateless operation. Project retention and abuse monitoring require separate review. [Residency](https://developers.openai.com/api/docs/guides/data-residency), [model](https://developers.openai.com/api/docs/models/gpt-6-luna), [pricing](https://developers.openai.com/api/docs/pricing), [deprecations](https://developers.openai.com/api/docs/deprecations) |
| Assistant playback | `https://eu.api.openai.com/v1/audio/speech` or `https://us.api.openai.com/v1/audio/speech`, explicitly configured model, voice and separate key | Fixed Speech endpoint allowlist. The 24 kHz mono PCM output matches worker playback. Speech guide lists `gpt-4o-mini-tts` and Hindi. Confirm SKU availability with the account team given the naming difference in the residency matrix. Text regional entitlement does not extend to speech. [Speech API](https://developers.openai.com/api/docs/guides/text-to-speech), [residency](https://developers.openai.com/api/docs/guides/data-residency) |
| Document and query vectors | `text-embedding-3-small`, 1536 dimensions, `openai-small-1536-v1` | Preserve query/index compatibility and provenance. OpenAI does not list India regional processing for this model. Worker has explicit US, EU and reviewed global routes. Enabled configuration requires an exact region-bound approval version and matching API signature. Existing enabled deployments require a reviewed configuration update. [Embeddings](https://developers.openai.com/api/docs/guides/embeddings), [residency](https://developers.openai.com/api/docs/guides/data-residency) |

The API retains ownership of workspace membership, grants, audiences, context retrieval, persistence, retention and audit. The worker uses the existing bounded generation and speech interfaces and passes schema constraints from the agent orchestrator. The transport separates instructions and source evidence, rejects model tool-call events and normalizes failures without exposing provider bodies. Existing structured drafts and API approval workflows govern action proposals. Native provider function calling, live model selection per specialist, automatic spoken-question recognition and real proactive inference still require implementation and review.

### Budget, reliability and confidentiality

- Managed Deepgram reserves against reviewed deployment and workspace limits and records usage against capture leases. Admission, consent, roster changes and stop invalidate current work. The worker bounds meetings, streams, buffers and retries independently of billing. Audio gaps remain visible where supported and capture failures leave calls usable.
- Embedding jobs and query requests reserve spend under API-owned deployment and workspace policies. Claims and writes recheck exact approval, access and lease. Ambiguous provider failures retain the conservative allocation. Prior vectors remain versioned. A future model or dimensions change needs an additive configuration with an approved comparative retrieval and re-embedding plan.
- The new Responses path bounds input, output tokens, byte counts, events and inactivity. Speech bounds text and PCM duration. The text and speech endpoint cooldowns are process-local. A connect failure permits one short jittered retry. A possible billed request after dispatch is treated as ambiguous. Usage is validated at terminal success and API pricing, when configured, remains an estimate. Durable pre-dispatch LLM and TTS spending limits, reservations across replicas and reconciliation for failed or cancelled calls remain release blockers.
- The web receives approved status and scoped output. Provider credentials stay in the worker. Private replies and documents retain their existing access checks. The assistant has no unsolicited microphone subscription and output publication requires explicit playback consent and a matching audience. Barge-in uses approved transcription metadata. The model receives no connector authority. Retention, purpose approvals and user ownership of publish or connector actions stay with the API.

## Feature readiness

| Feature | Evidence and present status |
| --- | --- |
| Basic video meetings | Local browser and RTC verification. Target hosting, TURN, browsers and devices still need supervised deployment acceptance. |
| Live captions | Local synthetic browser, API, worker and RTC evidence for consent, state transitions, gaps and stop. Actual India account capability and quality await approved tests. |
| Transcription | Local finalized persistence, roster and lease checks. Durable history needs separate workspace policy and participant consent. |
| Text-based Vaartiva assistant | Existing public and private execution tested using synthetic providers. OpenAI regional transport tested with mock HTTP. Paid activation, policy and cost gates still pending. |
| Spoken Vaartiva assistant | Mocked OpenAI PCM reached local LiveKit and was cleaned up. Existing interruption and publication controls tested. India speech routing and real quality await review. Spoken-question recognition and private audio replies are unavailable. |
| Meeting summaries | Structured summary drafts and sources tested in synthetic workflows. Real model execution and quality pending. |
| Action items | Existing candidate suggestions and reviewed actions tested. Real extraction quality pending. |
| Knowledge uploads | Isolated private storage, authenticated scan/extraction, quarantine, authorization and deletion tests passed. Target R2 and scanner acceptance pending. |
| Embeddings | Signed region-bound settings and mocked vectors tested alongside budget and revocation. Live processing requires an eligible approved destination and account. |
| RAG | API keyword/vector retrieval and fallback, source permissions and revocation exercised in synthetic tests. Live vector queries and OpenAI synthesis pending. |
| Source citations | Scoped evidence and exact source references exercised in local tests. Real model grounding in the target corpus remains unmeasured. |
| Specialist agents | Registry, schema, mocked outputs, evidence and cancellation exercised. Real profile selection remains disabled. |
| Proactive assistance | Existing synthetic facilitation and keyword pathways covered in local tests. Real invocation and processing remain disabled. |
| Third-party connectors | OAuth code retained. Simulated connector and reviewed action tests passed in the selected suites. Real login and authorized sandbox account acceptance pending. |

## Verification

All tests here used synthetic fixtures or local infrastructure. No live provider call, production deployment, data transfer or production migration occurred.

| Command or gate | Result |
| --- | --- |
| Worker `uv run --locked ruff check .`, `uv run --locked ruff format --check .` and `uv run --locked pytest -q` | Passed, 311 tests. Includes HTTP stream framing, usage, structured schema and citation validation, throttling, cancellation, region selection and capability isolation. |
| Worker contract, agent manifest and evaluation exports with `--check`. Contract `generate:check`, `test` and `lint`. | Passed. Contract lint reported the existing Zoom-disabled and redirect-only OAuth response warnings. |
| `bun run --cwd apps/api test` and API lint, typecheck and build | Passed, 190 unit tests. |
| `node --test tests/database/{auth,workspace-ai,transcription-pipeline,managed-deepgram,local-deepgram,assistant-pipeline,private-assistant-http,agents,embedding,search,knowledge,productivity}.test.mjs` from the API on disposable PostgreSQL 17 with pgvector and Moto | Initial 36 of 38 passed. Both failures shared the stale provider array limit. Updated the OpenAPI bound and reran `workspace-ai.test.mjs`, all four passed. Database schema status and diff passed after 110 migrations applied to the empty database and a no-op second deploy. |
| `bun run --cwd apps/web test`, `test:experience`, lint, typecheck and build | Passed, 89 web tests and 54 browser experience checks. |
| `docker build --target production -f infra/docker/ai-worker.Dockerfile -t vaartiva-provider-worker-check:local .` and `docker run --network none` worker smoke | Passed. Production image ran as UID 10001 with a synthetic verification key, healthy endpoint, disabled docs and no provider credentials. |
| Worker `PYTHONPATH=. uv run --locked python tests/transcription_livekit_scenario.py` and same entry point for `assistant_livekit_scenario.py` | Both passed against an isolated official local SFU. The speech fixture streams synthetic PCM over mocked OpenAI HTTP and verifies publication and teardown. Fixed a duplicate track cleanup and released listener callbacks and RTC references before event-loop exit after one native shutdown abort. Three consecutive final speech runs exited successfully. |
| Worker `uv run --locked python -m app.evaluation.cli --baseline-manifest evaluation/baselines/source-echo-v1.json --require-security --output <fresh-path>` | 19 passed, zero failed, security gate passed. Complete coverage remains blocked for unavailable capabilities. |
| Worker `python -m app.evaluation.cli --mode integration --dataset evaluation/datasets/system-regression.json --require-security --require-complete` through locked uv with an isolated database and fresh report path | Four passed. Security and coverage passed for this dataset. |
| `node apps/api/scripts/evaluate-confidentiality.mjs --targets provider-policy` | Passed, 48 isolated assertions and zero external provider calls. |
| `bun run format:check`, `bun run architecture:check` and `git diff --check` | Passed. |

## Deployment decision

| Deployment | Decision | Evidence or remaining gate |
| --- | --- | --- |
| Basic meeting deployment | **CONDITIONAL GO** | Application builds and isolated meeting tests passed with optional AI independent. Complete normal staging and deployment checks for TLS, mail, auth, TURN, storage and recovery. |
| Deepgram live captions and transcription | **CONDITIONAL GO** | Architecture and enforcement tested locally. Verify the funded account's India entitlement and terms, approve deployment and workspace, and run supervised opt-in acceptance. |
| OpenAI text intelligence | **NO-GO** | Await India processing entitlement, review of retention and purpose, per-capability activation and budget implementation, then supervised synthetic acceptance. |
| OpenAI-powered knowledge retrieval | **NO-GO** | India-only policy has no supported embedding destination. Any alternate regional transfer needs explicit review, exact region-bound permissions, and an authorized smoke evaluation. |
| Real-time AI voice assistance | **NO-GO** | India synthesis not established for OpenAI Speech. Voice quality and spoken input are unverified or incomplete and speech requires separate processing and spend authorization. |
| Full AI-enabled production deployment | **NO-GO** | Outstanding regional decisions, durable conversation spending and live deployment acceptance. |

## Owner decisions and service inventory

1. Decide whether to authorize a narrowly bounded **synthetic India text** acceptance stage. Record the maximum request, token and dollar limits, project and model, eligible purposes, retention terms, reviewers and expiry. Keep activation separate from provisioning. For the first live review use fictional English, Hindi and Hinglish samples, including factual grounding, latency, interruption and failure tests. Production or real input would require further approvals.
2. For **voice**, choose to preserve India-only processing and validate an India-hosted synthesis option such as Deepgram Aura/Flux if its exact voice and Hindi terms qualify, or review an explicit EU/US Speech transfer with separate consent and key. Evaluate intelligibility, pronunciation, code-switching, time to first audio, cancellation, captions, echo and text preservation in supervised trials. [Deepgram regional synthesis](https://developers.deepgram.com/docs/text-to-speech-latency), [Flux Speech API](https://developers.deepgram.com/reference/text-to-speech/speak-flux)
3. For **embeddings**, under India-only processing keep keyword retrieval and evaluate a self-hosted India embedding model. Alternatively review an explicit EU/US project and transfer terms. Reapprove exact-version and query permissions. Both choices should preserve existing consent, evidence and spend requirements.
4. Confirm **Deepgram managed rollout** separately for a deployment and eligible workspaces with model, residency, quota, rate, notice, retention and revocation evidence. Start with ephemeral captions and opt-in synthetic content. Saved transcripts need separate authorization.

Deepgram and OpenAI credits are funded by the owner. Regional projects, scope, retention and quota are pending account verification and manual configuration. PostgreSQL, LiveKit, ClamAV and optional SMTP can be self-hosted. Hosted database, managed LiveKit or SMTP can introduce usage charges. Cloudflare R2 is an external storage account with a usage-based plan and published free allowance, subject to the deployment's location and access requirements. Google OAuth and connector app registrations remain necessary where enabled. Paid Google Cloud AI, a Vertex project, service accounts for assistant inference and ADC are obsolete for this runtime. [R2 pricing](https://developers.cloudflare.com/r2/pricing/)

See the [operator runbook](../setup/ai-provider-operations.md) for exact variables, dashboard steps, rollout, diagnostics and rollback. See the [external services guide](../setup/external-services-setup.md) for storage, Google OAuth and other connector registrations.
