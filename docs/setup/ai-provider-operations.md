# AI provider operations

Start in [basic meeting mode](external-services-setup.md). Keep the worker provider switches off and keys unset. Use the deployment secret manager for any future provider keys. Keep keys off the web service, out of artifacts and telemetry, and separate by deployment and capability. The [engineering follow-up](../audits/ai-engineering-follow-up.md) records current acceptance and approval requirements.

For the actual Vaartiva Global and Deepgram accounts, follow the [separate account acceptance workflow](provider-account-acceptance.md). Use [environment profiles](ai-environment-profiles.md) and the [embedding operator workflow](embedding-activation.md) for workspace processing.

## Configuration and ownership

| Service | Exact setting | Default and requirement |
| --- | --- | --- |
| API and worker | `TRANSCRIPTION_MANAGED_ENABLED` | `false`. Set on both services after deployment approval. |
| Worker | `TRANSCRIPTION_ENABLED`, `TRANSCRIPTION_DEEPGRAM_API_KEY`, `TRANSCRIPTION_DEEPGRAM_ENDPOINT` | Off by default. Use a scoped Deepgram project key and the fixed `wss://api.in.deepgram.com/v1/listen` endpoint. |
| Worker | `TRANSCRIPTION_API_URL`, `TRANSCRIPTION_LIVEKIT_URL`, `TRANSCRIPT_PRODUCER_KEY`, `TRANSCRIPTION_COST_PER_MINUTE_MICRO_USD` | Explicit API and LiveKit origins with TLS in production, the shared producer credential and the reviewed rate if configured. Deployment policy records its own approved rate and limits. |
| API | `AI_WORKER_INTERNAL_URL`, `SERVICE_AUTH_KEY_ID`, `SERVICE_AUTH_PRIVATE_KEY_FILE`, `TRANSCRIPT_PRODUCER_KEY`, `TRANSCRIPT_GRANT_SECRET` | Private worker endpoint, Ed25519 signing identity and independent secrets for the indicated workflows. Workers use `SERVICE_AUTH_PUBLIC_KEYS` with the matching read-only public key. |
| API and worker | `EMBEDDING_ENABLED` | `false`. Enable both only after transfer, pricing and budgets are approved. |
| Worker | `EMBEDDING_OPENAI_API_KEY`, `EMBEDDING_OPENAI_PROJECT_ID`, `EMBEDDING_OPENAI_REGION`, `EMBEDDING_APPROVED_POLICY_VERSION` | Required together when embeddings are enabled. Set `eu`, `us` or `global` only for the explicitly approved endpoint. The signed policy version must exactly match the worker setting and start with `APPROVED-EU-`, `APPROVED-US-` or `APPROVED-GLOBAL-` respectively. |
| Worker | `EMBEDDING_TIMEOUT_SECONDS` | Optional, defaults to 20. Processing has bounded concurrency and request size. |
| Worker | `ASSISTANT_PROVIDER`, `ASSISTANT_ENABLED`, `ASSISTANT_VOICE_ENABLED` | `disabled`, `false`, `false`. Use `openai` with the assistant disabled for staging. Enable only under an approved India deployment revision. Use `mock` only on isolated development fixtures. |
| Worker | `ASSISTANT_OPENAI_API_KEY`, `ASSISTANT_OPENAI_MODEL`, `ASSISTANT_MAX_OUTPUT_TOKENS` | Optional staging settings for India Responses. Model candidate `gpt-6-luna`. Token cap defaults to 2048, with 16–8192 accepted for OpenAI. |
| Worker | `ASSISTANT_OPENAI_SPEECH_API_KEY`, `ASSISTANT_OPENAI_SPEECH_MODEL`, `ASSISTANT_OPENAI_SPEECH_REGION`, `ASSISTANT_OPENAI_VOICE` | Legacy speech staging accepts only `eu` and `us`. OpenAI lists January 6, 2027 as the legacy model shutdown. The separate synthetic speech trial uses Realtime. Leave these runtime speech settings blank during India-only review. |
| API and worker | `ASSISTANT_BARGE_IN_ENABLED` | Off by default. Synthetic acceptance uses consented transcription track metadata. |
| Worker | `ASSISTANT_API_URL`, `ASSISTANT_LIVEKIT_URL`, `AGENTS_ENABLED`, `FACILITATION_ENABLED` | Explicit local origins for the documented synthetic workflow. Keep specialist agents off outside isolated local evaluation. India proactive speech requires the approved controls below. |
| API | `ASSISTANT_PRICE_PROVIDER_ID`, `ASSISTANT_PRICE_VERSION`, `ASSISTANT_INPUT_MICRO_USD_PER_MILLION`, `ASSISTANT_OUTPUT_MICRO_USD_PER_MILLION` | Optional all-or-none versioned tariff for token estimates. Use actual contracted rates only. |
| Worker | `KNOWLEDGE_PROCESSING_ENABLED`, `KNOWLEDGE_SCANNER_HOST`, `KNOWLEDGE_SCANNER_PORT` | Off by default. Enable for the approved storage and scan workflow with a reachable ClamAV instance. |
| API | `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | Optional pair for Better Auth. See the [separate OAuth clients and redirect setup](external-services-setup.md). |

The [API template](../../apps/api/.env.example), [worker template](../../services/ai-worker/.env.example) and [environment reference](../../infra/ENVIRONMENT.md) include the remaining bounds, storage and service settings.

## Deepgram live captions and transcripts

1. After owner authorization, open the funded [Deepgram console](https://console.deepgram.com/). Select the project for the intended deployment, verify credits and quota in Billing, then use API Keys to create a project usage key. Confirm India endpoint entitlement, Nova-3 multilingual, improvement opt-out, retention, concurrency and rate with Deepgram. Record the commercial and processing terms in the deployment review. [Deepgram data handling](https://developers.deepgram.com/trust-security/your-data)
2. Render the runtime settings above. Use the [managed-transcription deployment and workspace previews](../architecture/managed-transcription.md#operator-workflow) with reviewed notices, exact policy and costs, workspace limits and the separate operator database identity. Apply only the independently authorized deployment and workspace changes. Check status against the same deployment revision. Begin with ephemeral captions.
3. The workspace owner enables live transcription. The eligible meeting host starts the capture and each current participant grants consent. Confirm partial and final captions, reconnect gaps and stop after consent withdrawal. Evaluate saved mode as a separate approval and verify its retention, export and deletion behavior.
4. If availability fails, check worker reachability and signed capability before checking key scope, project billing, India entitlement, deployment/workspace revision, feature flags, roster, consent and budget. A timeout can also be network or capacity related. Rotate keys in the secret manager and redeploy the worker for a reviewed key change.
5. To stop capture immediately, use the host stop and withdraw the affected workspace or deployment approval using the documented revoke preview and approved apply. Keep both managed flags and the worker transcription switch off on a rollback. Monitor lease cleanup. Previously saved data follows its existing retention and deletion workflow.

## OpenAI conversation and speech

1. After permission to provision, open [OpenAI Platform settings](https://platform.openai.com/settings/organization/projects). Verify the funded API organization under Billing. Request India processing and the required retention agreement through the account team. Create a new India **processing** project and confirm the model entitlement in that project. Check data controls and monitoring exceptions with the account team. [OpenAI residency](https://developers.openai.com/api/docs/guides/data-residency)
2. In project settings, use project limits to allow the reviewed model and configure rate limits and spend notifications. Create a restricted project/service-account key scoped to Responses. Record the exact model, endpoint, retention terms, approved purposes and tariff. Store the key in the worker secret manager. Keep `ASSISTANT_ENABLED=false`. [OpenAI project controls](https://help.openai.com/en/articles/9186755-managing-projects-in-the-api-platform)
3. For any approved EU/US speech review, use a separate project and restricted speech key in that region. Obtain explicit SKU and API support confirmation before testing. If speech must stay in India, review Deepgram's India synthesis models and Hindi/Hinglish support with the provider. Keep speech disabled pending the decision.
4. Workspace status can distinguish staged configuration and required activation. It may show worker unavailable if signed status cannot reach the worker. For later approved staging evaluate [synthetic response and voice fixtures](../operations/ai-evaluation-manual-checklist.md). Include Indian English, Hindi, code-switching, names, dates, interruptions, slow/failed responses and text preservation.
5. The API checks deployment and workspace grants and reserves spend before each approved turn or speech segment. To shut off, disable the assistant and voice flags and retire the affected key. Use the existing stop action to release any active session in an authorized synthetic deployment. Inspect reason codes and correlation IDs.

## Knowledge, embeddings and retrieval

1. Provision the private R2 bucket and ClamAV using the [external setup](external-services-setup.md). Confirm storage location, object permissions, scanner readiness and current signatures. Enable extraction separately. Test quarantine, download denial and source deletion with synthetic fixtures. Keyword search operates with embeddings disabled.
2. For an approved transfer, create a dedicated OpenAI project for the approved endpoint, verify Embeddings access for `text-embedding-3-small` and the contracted rate, then create a restricted embeddings key. There is no documented India processing endpoint for these embeddings. Leave embeddings off for an India-only policy. Use `global` only under an explicit global processing approval.
3. Review the database configuration, processing notice, policy version, budgets and user choices through [the embedding workflow](../architecture/knowledge.md). Changing the endpoint requires a newly approved notice and region-bound policy version. Keep `openai-small-1536-v1` and 1536 dimensions. The existing model and stored vectors do not require a schema migration. Obtain exact-version and query permission under the reviewed policy before starting jobs.
4. Run the existing `bun run --cwd apps/api knowledge:process` entry point against the authorized isolated environment. Verify queue status, scope, citations, revocation, model/dimensions, provider usage and spend reconciliation. On policy or dimension mismatch, disable embedding jobs and queries on both services and diagnose before retrying. Preserve vectors in accordance with existing deletion and retention policies.
5. For a future model or dimension change, plan a separate configuration and additive index, compare scoped retrieval and citations with a fixed synthetic corpus, cap the re-embedding job and leave it disabled until approved. Cut over reads only after acceptance. Roll back read routing while the previous index is still retained.

## Specialized agents and proactive assistance

Use the explicit local mock configuration and [agent evaluation](../architecture/ai-evaluation.md) for structured suggestions. Only eligible reviewers can approve a change or connector action through the API. Keep real profiles and proactive processing disabled. A connector action needs its own source, destination, scope, audience and execution approval. If a draft appears in the wrong scope or lacks a source, stop the workflow and inspect the agent configuration and execution audit. Published artifacts and external actions follow the existing [recovery rules](../architecture/action-execution.md).

## Deployment and rollback

Verify the [release checklist](../release/production-readiness-report.md), build immutable images and test the basic profile first in isolated staging with provider keys omitted. Run the usual migration status and schema diff checks with the deployment migration identity. When approved, enable one capability at a time and verify its gates, health, failure isolation, revocation and billing evidence before proceeding.

For rollback, turn off the affected runtime flags and pause its jobs, cancel active sessions and revoke the affected grants as appropriate. Confirm that the API reports the new state and the worker stopped transfers. Roll back the application images if necessary and keep the capability off while restoring compatible configuration. Do not reset production data or rerun already applied migrations. Preserve ordinary meeting, authentication, private file and retention workflows during the rollback.

## India assistant activation and bounded acceptance

The [engineering follow-up](../audits/ai-engineering-follow-up.md) records current
activation status. The worker requires a matching active operator revision.
The default flags still start in basic meeting mode.

| Service | Setting | Approved India execution |
| --- | --- | --- |
| API and worker | `ASSISTANT_OPENAI_DEPLOYMENT_ID` | UUID returned by the operator's approved deployment registration. Set the same value on both services. Unset on the API to stop new authorized turns. |
| Worker | `AI_WORKER_ENV=production`, `ASSISTANT_PROVIDER=openai`, `ASSISTANT_ENABLED` | Keep `ASSISTANT_ENABLED=false` while staging. An approved run also requires the existing producer credential, trusted verification keys, HTTPS `ASSISTANT_API_URL` and WSS `ASSISTANT_LIVEKIT_URL`. Test-enabled OpenAI requires an injected provider. |
| Worker | `ASSISTANT_OPENAI_PROJECT_ID`, `ASSISTANT_OPENAI_API_KEY`, `ASSISTANT_OPENAI_MODEL`, `ASSISTANT_OPENAI_MAX_INPUT_BYTES`, `ASSISTANT_MAX_OUTPUT_TOKENS` | Restricted Responses key for the exact reviewed India processing project. Project, model and caps must match the deployment JSON. |
| Worker | `ASSISTANT_VOICE_ENABLED`, `ASSISTANT_DEEPGRAM_SPEECH_API_KEY`, `ASSISTANT_DEEPGRAM_SPEECH_MODEL` | Separately scoped India Flux key and the reviewed model, such as `flux-rajesh-hi`. Leave the OpenAI Speech region blank for India voice. |
| API and worker | `FACILITATION_ENABLED` | Optional, separately approved deterministic spoken reminders. Requires a workspace proactive policy, active approved voice with a host request, participant facilitation and playback consents and verified transcription turn observations. Keyword fixtures stay local-only. |
| Operator only | `ASSISTANT_OPERATOR_DATABASE_URL` | Privileged database identity, loopback disposable `_test` only for test operation, or reviewed non-loopback connection with `sslmode=verify-full` and `NODE_ENV=production`. Keep this out of runtime services. |

1. Confirm project entitlement for the exact India Responses model and any India Flux voice, review the processing and retention terms, and record the tariff per million input tokens, output tokens and speech characters in integer micro-USD.
2. Prepare reviewed deployment JSON with `projectId`, `model`, `entitlementReference`, `pricingVersion`, `inputRate`, `outputRate`, `maxInputBytes`, `maxOutputTokens`, `maxRequests`, `budgetMicroUsd`, and UTC `expiresAt`. Set `speechModel` and `speechRate` to the reviewed pair or JSON `null` for both. Caps apply to the complete short-lived revision and all provider attempts, including speech segments.
3. For a dedicated trial workspace without previous policy, prepare policy JSON with `workspaceId`, `meetingId`, `policyVersion` beginning with `APPROVED-IN-`, `notice`, `retentionSeconds`, `speechAllowed`, and `proactiveAllowed`. Use the preview below, then apply the reviewed policy. Existing workspaces need a reviewed policy revision that preserves other purposes. Set approved scope for public questions and, if reviewed, spoken output or proactive events. The workspace owner sets effective preferences separately. Keep other governance purposes intact and review any consent revision changes. Prepare grant JSON with `workspaceId`, `meetingId`, `policyVersion`, `maxRequests`, `budgetMicroUsd`, `meetingMicroUsd`, `userMicroUsd` and boolean `speechAllowed`.
4. Run deployment and grant previews. After permission for each database write, repeat the matching command with `--apply`. Provision the restricted keys and configure the matching UUID and limits. Start the worker for the controlled trial only after the trial's approval.
5. The workspace owner enables the scoped preference, the host adds the assistant and reviewers submit fictional questions in the dedicated meeting. For voice, enable meeting speech and collect current participant playback choices. Stop after the reviewed cap or earlier on a scope, latency, cost or quality mismatch. Gather usage status and independently verify invoices. Revoke the trial revision after the session.

```bash
node apps/api/scripts/configure-assistant-provider.mjs deploy --approval "$DEPLOY_REVIEW" --config "$DEPLOY_JSON"
node apps/api/scripts/configure-assistant-provider.mjs prepare-policy --deployment "$DEPLOYMENT_ID" --approval "$POLICY_REVIEW" --config "$POLICY_JSON"
node apps/api/scripts/configure-assistant-provider.mjs grant --deployment "$DEPLOYMENT_ID" --approval "$GRANT_REVIEW" --config "$GRANT_JSON"
node apps/api/scripts/configure-assistant-provider.mjs status --deployment "$DEPLOYMENT_ID"
node apps/api/scripts/configure-assistant-provider.mjs recover --deployment "$DEPLOYMENT_ID" --approval "$RECOVERY_REVIEW"
node apps/api/scripts/configure-assistant-provider.mjs revoke-grant --deployment "$DEPLOYMENT_ID" --approval "$REVOKE_REVIEW" --config "$WORKSPACE_JSON"
node apps/api/scripts/configure-assistant-provider.mjs revoke --deployment "$DEPLOYMENT_ID" --approval "$REVOKE_REVIEW"
```

The revoke-grant JSON contains only `workspaceId`. Recovery settles expired
reservations at the amount already held. Before a real session, execute the
existing local verification flows against a disposable PostgreSQL/LiveKit deployment.

```bash
# From apps/api, after applying migrations and provisioning disposable test roles.
node --test tests/database/{assistant-provider-spending,assistant-pipeline,assistant-voice,facilitation-controls,managed-deepgram,transcription-pipeline,agents,search}.test.mjs

# From services/ai-worker, with the official local RTC fixture.
export LIVEKIT_TRANSCRIPTION_TEST_URL=ws://127.0.0.1:56380 PYTHONPATH=.
uv run --locked python tests/transcription_livekit_scenario.py
uv run --locked python tests/assistant_livekit_scenario.py
uv run --locked python tests/assistant_livekit_scenario.py --flux
uv run --locked pytest -q tests/test_assistant_openai.py tests/test_agents.py tests/test_local_embeddings.py

# Run separately per candidate against the loopback-only, pinned and cached TEI model.
uv run --locked python -m app.evaluation.local_embeddings --model e5-base --revision "$E5_COMMIT" --port 8080
uv run --locked python -m app.evaluation.local_embeddings --model bge-m3 --revision "$BGE_COMMIT" --port 8080
```

Use the [managed Deepgram procedure](../architecture/managed-transcription.md#operator-workflow)
for separate temporary and saved transcription previews, synthetic audio limits,
and scoped approval. Real specialist tool execution, private playback,
hands-free keyword invocation and a production local vector index still need work.
