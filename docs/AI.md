# Assistant, evidence and approved actions

A room has one visible assistant. The public streaming path answers explicit questions with meeting-safe context. The private sidebar sends a separate job for the requesting user. Real provider calls are disabled by default. Capability indicators reflect configuration, not successful provider billing or model access.

```mermaid
flowchart TD
  Q[User request] --> A[Express checks identity, scope and rate limit]
  A -->|room| B[Check room policy, consent and budget]
  B --> C[Shared meeting documents]
  C --> T[Stream public text]
  T -->|optional authorized voice| V[Deepgram Flux to LiveKit]
  A -->|private| R[Authorized exact, lexical and optional vector search]
  R --> D[Store source hashes and leased job]
  D --> S[Sign job with API key pair]
  subgraph LangGraph
    S --> H[Validate source set]
    H -->|knowledge| K[Cited question]
    H -->|decision_analysis| L[Candidate decisions]
    H -->|summary| M[Discussion, questions and suggested actions]
    K --> I[One structured inference]
    L --> I
    M --> I
    I --> E[Check output schema and references]
  end
  E --> P[API rechecks access and stores private draft]
  P -->|explicit proposal| J[Save exact action and digest]
  J -->|owner approves| X[Check again, claim and execute]
  X --> Y[Private receipt or unresolved outcome]
```

## Trace the implementation

- [agent-context.ts](../apps/api/src/modules/meeting/agent-context.ts) resolves up to four evidence spans. A private lookup can include the user's own material. Public retrieval in [assistant-context.ts](../apps/api/src/modules/meeting/assistant-context.ts) requires the meeting audience. Both the Global text path and the private graph exclude transcript content today. Authorized transcript indexing and search are separate. Never describe a document summary as a summary of the whole call.
- [agent-execution.service.ts](../apps/api/src/modules/meeting/agent-execution.service.ts) deduplicates requests by scope, prompt, source and model configuration. It records a two-minute deadline, up to two attempts and a fenced lease. Signed dispatches expire sooner. The worker receives bounded input and no database credentials.
- [agent_orchestrator.py](../services/ai-worker/app/agent_orchestrator.py) runs a typed LangGraph StateGraph. The signed purpose selects the prompt and output schema. Draft state holds sources, instructions, output and usage. Sources cannot change the route. The worker rejects unknown references and malformed answers. Express rechecks authorization and source hashes around dispatch. The worker checks the signed snapshot, while Express can see a live revocation.
- The general room assistant streams independently. The private assistant hosts document questions and candidate decisions. The summary schema includes suggested tasks and open questions. Facilitation has separate controls and silent suggestions. These are capabilities of one product. There is no automatic cross-agent conversation, autonomous write, complete transcript recap or always-listening wake-word guarantee.
- [assistant_openai.py](../services/ai-worker/app/assistant_openai.py) uses Global Responses with `store: false`. A source lookup, where enabled, selects from supplied references only. [assistant_deepgram.py](../services/ai-worker/app/assistant_deepgram.py) is the speech synthesizer. Voice authorization, cancellation and publication are separate from text. Denied or unavailable audio must never trigger an undisclosed alternative provider.

## Demonstrate without paid calls

1. Start the local stack with the knowledge profile from the [README](../README.md). Use fictional data. Set `AGENTS_ENABLED=true` and `ASSISTANT_PROVIDER=mock` in both `apps/api/.env` and `services/ai-worker/.env`. Leave embeddings, public bot, voice and transcription off. Recreate API and worker containers to reload settings.
2. Upload a text file to a scope the member can read. For example, use “Atlas launch is on 14 March. Ship the tablet client first.” Wait for a clean, ready version. A disabled scanner blocks ingestion.
3. Run `docker compose exec api bun run agents:process --batch=10 --watch` in a second terminal. In a meeting, open the private assistant and ask “When is Atlas launch?” Open the returned evidence. The local provider echoes an excerpt with a simulation label. It exercises routing, queue and citations without demonstrating model reasoning.
4. Repeat with another account lacking access. A missing or revoked source should produce an unavailable or insufficient-context state. Cancel an in-flight request. Stop the batch watcher after the demo.
5. Optional public simulation on the **new local** database only. Set `ASSISTANT_PROVIDER=mock` and `AI_LOCAL_SYNTHETIC_AUTHORIZATION=local-synthetic-only` in the API, worker and `infra/.env`. Add `AI_LOCAL_SYNTHETIC_MAX_AGE_SECONDS=900` to `infra/.env` and `ASSISTANT_ENABLED=true` to the worker. Verify the target, then run `bun run --cwd apps/api ai:authorize-local` and recreate the services. The owner can now enable the room assistant in workspace settings. Host action and applicable consent are still required.

## One-time operator setup for a fresh demo workspace

Do this only with authorized processing, known prices and approved limits. Use a dedicated workspace without any AI policy. A deployment is one project and workspace for this shortcut. Use a fresh database for the first embedding configuration. The command refuses existing policies and rolls back conflicts. It stores limits and permissions without making provider requests or enabling the owner's public meeting preferences.

Set the following in the setup shell using a secret manager. Omit unused options. One US dollar is 1,000,000 micro-USD.

| Setup variable | Meaning |
|---|---|
| `MIGRATION_DATABASE_URL` | Direct operator connection, verified TLS for a remote database. Check the exact host and database first. Keep it outside runtime env files. |
| `ASSISTANT_OPENAI_PROJECT_ID`, `AI_BUDGET_MICRO_USD` | Project ID beginning with `proj_` and explicit public text plus speech ceiling. Minimum 2,727 for one maximum text reservation. |
| `AGENTS_ENABLED=true` | Include separate private draft permission during setup only if authorized. |
| `EMBEDDING_BUDGET_MICRO_USD` | Optional embedding limit applied as both daily and monthly ceiling. Members must still approve an exact document version and their own query processing. |
| `ASSISTANT_DEEPGRAM_SPEECH_MODEL`, `AI_SPEECH_RATE_PER_MILLION` | Optional `flux-rohan-en` or `flux-rajesh-hi` and confirmed micro-USD per million billable characters. |
| `TRANSCRIPTION_DAILY_MICRO_USD`, `TRANSCRIPTION_COST_PER_MINUTE_MICRO_USD`, `TRANSCRIPTION_MODE` | Optional daily cap, actual contracted minute price and `synthetic` for development or `production` for a hosted environment. Synthetic mode limits audio to 300 seconds but a real key still incurs charges. |

```sh
bun run --cwd apps/api ai:setup "$EXPECTED_HOST_AND_DATABASE" "$WORKSPACE_ID"
```

For local Compose the first argument is `127.0.0.1:5433/vaartiva`. The [setup script](../apps/api/scripts/setup-workspace-ai.mjs) records a 30-day deployment, a 100-request public limit, 16,000 input bytes, 2,048 output tokens, and a 900-second public retention setting. A null meeting restriction applies only inside that workspace. The optional voice and capture settings have distinct purposes. Managed capture allows one meeting with up to six tracks, 15-second reservations and a 3,600 aggregate audio-second ceiling. Price snapshots in the script use [GPT-6 Luna standard rates](https://developers.openai.com/api/docs/models/gpt-6-luna) of $0.10 input and $0.50 output per million tokens and [small embeddings](https://developers.openai.com/api/docs/models/text-embedding-3-small) at $0.02 per million. Recheck prices and account entitlement before use.

### Runtime settings

- Copy the returned `ASSISTANT_OPENAI_DEPLOYMENT_ID` to the API and worker. Use `ASSISTANT_PROVIDER=openai` on both. Put `ASSISTANT_OPENAI_MODEL=gpt-6-luna`, the same project ID and `ASSISTANT_OPENAI_API_KEY` only on the worker. The public adapter accepts a configured model matching its deployment. The private profile is pinned to Luna. Changing it requires regenerating contracts and evaluating the new model.
- For private drafts set `AGENTS_ENABLED=true` on both and run the job processor. The specialized and private-message endpoints each rate-limit to 20 requests per user per workspace per day. These are separate counters. Private inference does **not** draw down the public meeting budget. Use a separately limited test project and monitor costs before enabling real private inference.
- For a visible bot also set `ASSISTANT_ENABLED=true` on the worker and its API and LiveKit origins. For speech add `ASSISTANT_VOICE_ENABLED=true`, `ASSISTANT_DEEPGRAM_SPEECH_API_KEY` and the same speech model. The [Flux voice list](https://developers.deepgram.com/docs/flux-tts/voices) documents candidates. No voice has been selected by listening tests.
- Set `TRANSCRIPTION_MANAGED_ENABLED=true` on both for managed capture. On the worker set `TRANSCRIPTION_ENABLED=true`, `TRANSCRIPTION_DEEPGRAM_API_KEY`, the matching minute rate and the transcription API and LiveKit origins. The [Nova-3 multilingual](https://developers.deepgram.com/docs/models-languages-overview/) adapter sends individual microphones with language `multi` and model improvement opt-out. The speech adapters use Deepgram's India host. Confirm both endpoints and account support before enabling them. No geographic or retention guarantees are implied.
- For semantic retrieval set `EMBEDDING_ENABLED=true` in the API, worker and embedding processor. Copy the generated `EMBEDDING_APPROVED_POLICY_VERSION`, `EMBEDDING_OPENAI_PROJECT_ID`, `EMBEDDING_OPENAI_REGION=global` and a scoped `EMBEDDING_OPENAI_API_KEY` into the worker. Run `docker compose exec api bun run knowledge:process --batch=10` after explicit approval. The local ingestion watcher intentionally excludes paid embedding work.
- Keep all provider keys on servers. Run `bun run --cwd apps/api config:check` and `uv run --directory services/ai-worker --locked python -m app.check_config` after setting the correct host paths. These are offline checks. Restart affected services. Owner settings, host requests and participant choices remain separate. Disable processing by turning off the appropriate runtime switches and restarting processors. Retain the scoped setup scripts for revocation and recovery.

## Retrieval and evaluation

The storage path supports plain UTF-8 text, Markdown, text PDFs and DOCX. CSV uploads use the UTF-8 text path with their original filename. There is no spreadsheet calculation or cell-level addressing. Named scopes organize private, meeting and team documents. The default file limit is 10 MiB. Files move from staging through verification and scanning to extraction, overlapping chunks and an active run. Approved embedding jobs add 1,536-dimensional vectors. The specialist path combines authorized exact, lexical and optional semantic candidates. An empty lexical intersection tries individual content words. Clicking a citation resolves the original version and span under current access. Deletion blocks access before physical cleanup.

From the root, set `TEST_DATABASE_URL` to a disposable loopback database ending in `_test`, with the four grant groups provisioned and permission to create temporary databases and roles. See [CI](../.github/workflows/ci.yml) for isolated services. No paid keys are needed.

```sh
bun run --cwd apps/api build
cd apps/api
node --test tests/database/rag-evaluation.test.mjs tests/database/retrieval.test.mjs
```

[The fixture](../apps/api/tests/database/rag-evaluation.test.mjs) seeds five fictional shared documents and two inaccessible decoys. Ten English, Hindi and Hinglish questions run through the actual API resolver against PostgreSQL with external embedding calls off.

| Measure | Observed locally | What it measures |
|---|---|---|
| Recall@3 | 8/10 = 0.80 | At least one correct source in the first three |
| MRR@3 | 0.80 | Mean of reciprocal rank, counting misses as zero |
| Citation resolution | 10/10 | Each returned span reopened to the identical text. This does not score relevance. |
| Answer support | 8/10 | Expected phrase present in the retrieved target evidence. Generated answer groundedness remains unmeasured. |
| Isolation and abstention | 2/2 hidden-source checks and 1/1 nonsense query | No private or foreign decoy exposed, no result for the nonsense term |

The two difficult paraphrases ask for a go-live date without naming Atlas and a Hindi equivalent of the Hinglish rollout requirement. Keep them in the benchmark. The [separate pgvector regression](../apps/api/tests/database/retrieval.test.mjs) used supplied vectors to ensure 513 closer inaccessible candidates could not crowd out one authorized result. It says nothing about paid embedding quality.

The two offline worker runs passed 19 cases each, with explicit coverage gaps for provider testing and live discussion summaries. Separate integration runs passed 14 confidentiality cases and four system regressions. Commands live in CI. Preserve the pinned baseline when updating prompts. Compare new runs separately. A paid smoke test should record the project, approved fictional inputs, model, call/token/minute limits and stop condition. Test an English technical phrase, Hindi, Hinglish, denial during streaming and an unsupported question. Score factual claims manually against cited text before reporting grounding.

## Integrations and MCP

[Composio Hobby](https://composio.dev/pricing/platform) advertises a free tier with 100,000 monthly tool calls including up to 20,000 managed calls and no credit card. Check rollout, account eligibility, scopes and quotas in the dashboard. No Composio account, subscription or credential routing was added. Existing direct adapters already keep ownership, exact approvals and recovery in the application.

The [GitHub MCP client](../apps/api/src/modules/integration/github-mcp.ts) uses [Streamable HTTP](https://modelcontextprotocol.io/specification/2025-06-18/basic/transports) against GitHub's fixed server. The API checks the logged-in user's installation and selected repository, initializes the session, discovers tools, requires `list_issues`, then calls only that read tool. It validates JSON or SSE, bounds bytes and cursors, and verifies issue URLs. See [server configuration](https://github.com/github/github-mcp-server/blob/main/docs/server-configuration.md) and [tool implementation](https://github.com/github/github-mcp-server/blob/main/pkg/github/issues.go). Hosted acceptance of the GitHub App user token remains unverified. If the server rejects it, leave MCP off and use direct reads. Never substitute someone else's token.

Set `CONNECTORS_ENABLED=true`, `CONNECTOR_PROVIDER_MODE=live` and `CONNECTOR_REAL_READS_ENABLED=true` only after authorization. Production requires `CONNECTOR_CREDENTIAL_ACTIVE_KEY_ID` and `CONNECTOR_CREDENTIAL_KEYS`, a private JSON object mapping IDs to independent 64-hex-character encryption keys. The single `CONNECTOR_CREDENTIAL_KEY` shortcut is development-only. Use the relevant credential group in [the API example](../apps/api/.env.example). Use the exact web callback `/api/business/workspaces/<workspace-uuid>/integrations/providers/<connector-id>/callback` on the public origin.

- `github` requires the GitHub App ID, OAuth client ID, secret, protected App signing key file, installation and selected repositories. Set `GITHUB_MCP_ENABLED=true` only to test MCP reads. Issue creation and reconciliation use REST.
- `google-calendar` lists owned calendars and [checks event overlaps](https://developers.google.com/workspace/calendar/api/v3/reference/events/list) for the proposed window. Only status and transparency are requested. Partial results cannot establish availability. Attendees' schedules are unknown. Approval creates one event with the reviewed notification preference.
- `gmail` and `google-drive` also require `PRODUCTIVITY_CONNECTORS_ENABLED=true`. Gmail creates a reviewed draft only. Drive imports one selected, authorized snapshot into private quarantine. Production excludes the experimental connectors.

For approved changes set `ACTION_EXECUTION_ENABLED=true`. External writes also need `CONNECTOR_REAL_ACTIONS_ENABLED=true` in the relevant server processes. Run `bun run --cwd apps/api actions:process --batch=10`. The owner reviews the exact target, content and effect. An execution row has a unique operation key. Unknown outcomes require reconciliation. An approval is never presented as proof of delivery.
