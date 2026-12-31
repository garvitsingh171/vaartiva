# AI production activation audit

**Decision: hold full AI production activation.** Independent account and
workspace reviews can proceed. The checkout was clean at `881708e` before the
changes recorded here. Inspection used source, configuration templates, a
read-only canonical development database query and secret presence checks.
No credential values are recorded. No paid provider action or production
configuration change was part of the audit.

## Immediate finding

The canonical local `vaartiva` database contained **zero embedding
configuration rows**. This also means there was no local Global production
embedding policy to report. No production database was inspected. The API
environment requested embeddings, while the worker environment had
`EMBEDDING_ENABLED=false`, a configured Global key and region, and an empty
policy version and project ID. The safe configuration for that account remains
embeddings disabled in the API, worker and full job, with the independent
fictional Global trial profile available. The worker environment file mode was tightened from `0664` to `0600`.
The contents of the dotenv files were preserved.

The canonical local database has 109 applied migrations. It has zero active
managed transcription deployments and lacks the India assistant deployment
relation. The candidate applied 117 migrations on disposable PostgreSQL.
The running Compose stack includes a supplemental managed-runtime override.
An authenticated probe reached the worker. It reported the mock assistant,
managed transcription and extraction enabled, embeddings disabled and zero active
capture streams. These effective flags differ from the edited file. Host-run API
diagnostics could not use their configured worker signing settings. The mounted
Compose signing path verified successfully. Reconcile the intended environment
and review the pending local migrations before recreating services. No existing
database or running deployment was changed by the audit.

The missing administration path is now a database-owner CLI over
`embedding_configurations`, `embedding_workspace_policies` and `security_events`.
It checks an exact preview hash, requires explicit cross-border authorization,
issues a region-bound version and persists project, destination, expiry,
review references, disclosure and budgets. An unchanged approval is
idempotent while active. A new deployment version invalidates the old workspace
and user approvals. Document and query permissions still originate from their
existing separate routes. The privacy role owns ingestion/embedding work.
Service signatures bind the whole worker request to purpose, version, project
and expiry. Stale provider responses cannot publish under a new policy. The
command was exercised in a disposable database. [Embedding activation](../setup/embedding-activation.md)

## Capability matrix

“Verified locally” means application behavior was exercised using synthetic
fixtures and local services. Account readiness, processor terms, target network
and paid acceptance require separate evidence. A production-capable path can
still be disabled or lack a critical gate. Settings are grouped by the exact
names in the [environment profiles](../setup/ai-environment-profiles.md), the
[provider operator runbooks](../setup/ai-provider-operations.md) and
[connector environments](../architecture/productivity-connectors.md).

| Capability | Execution path, provider and boundary | Runtime checks, authority and records | Readiness, command and blocker |
| --- | --- | --- | --- |
| 1. Live captions | Meeting privacy/resolved captions → API transcription/capture → signed worker dispatch → attributed LiveKit microphone → Deepgram Nova-3 multilingual India → expiring live captions | API and worker managed flags, worker STT key, producer/grant secrets, service signing, matching LiveKit. `transcription_deployments`, workspace governance, meeting intent, verified members/track and versioned participant consents. Guests pause managed capture. | **Awaiting entitlement and approved live verification.** Use `ai:deepgram-managed` deploy/grant/status, then the workspace and meeting consent workflow. Confirm India routing, concurrency, opt-out and rates. |
| 2. Saved transcripts | Same capture → authorized durable transcript ledger and retrieval/export/deletion | Separate grant permitting saved text and freshly versioned workspace/host/participant decisions. Retention, deletion and hold apply. No implicit indexing or assistant transfer. | **Awaiting policy and approved live verification.** Run a separate managed trial with `allowSavedTranscripts:true`; verify reload, access denial, retention and delete. |
| 3. OpenAI text | Authorized assistant dispatch → worker Responses streaming → API-managed result. India-only `gpt-6-luna` candidate. Global fixture uses a distinct process and ledger. | Worker India key/project/model, API and worker deployment UUID, service auth and callback origins. `assistant_provider_deployments`, meeting grants and durable reservations. Separate context and speech decisions. No hosted tools on the ordinary text path. | **Awaiting India project entitlement and approved live verification.** Use `configure-assistant-provider.mjs` to register the entitled project and review exact meeting policy. Global keys are for the fictional operator runner under current policy. |
| 4. Private AI chat | Private conversation SSE/commands → API-owned scoped sources, persistence and queue → signed specialist worker; completed replies can use on-device read-aloud | Owner-scoped conversation, private evidence, stale access/cancellation checks. Synthetic specialist flags, no production model. Browser speech needs local voice, muted microphone and no screen share. | **Incomplete for production inference.** `agents:process` is a local/mock workflow. The on-device playback control was verified with a browser fixture. Production private inference and provider voice need a reviewed execution profile. |
| 5. Public meeting assistant | Explicit Ask → authenticated API interaction → scoped room worker Responses → canonical text segments | India deployment/meeting grant, host start, allowed participant/occurrence, freshness, budgets. Public transcript context and audible playback have separate consent. Approved source lookup requires step-specific reservations when used. | **Awaiting entitlement, scoped policy and live verification.** Follow India assistant operator workflow and supervised multi-user fixture. Live microphone keyword and continuous command capture remain incomplete. |
| 6. AI speech | Public text segments → India Deepgram Flux TTS `/v2/speak` → bounded PCM/LiveKit playback. Global OpenAI Realtime is a standalone fictional script. | Separate Flux key, reviewed voice and character price, speech grant and playback permits, cancellation, room turn and optional consented barge-in. OpenAI legacy Speech is staging only. | **Awaiting Flux entitlement and live voice verification.** Confirm voice and interruption on a bounded India grant. Global speech requires Realtime model/key access. Private provider speech is incomplete. |
| 7. Knowledge document upload | Knowledge browser → authenticated API initiation → private signed object upload → immutable version/ingestion run | Local Moto or reviewed production R2, scoped storage key, size/TTL limits, ownership and exact scope, upload completion. `knowledge_documents`, versions and scopes. Guests cannot use private upload paths. | **Production-capable, locally verified and awaiting production storage validation.** Validate production bucket credentials, CORS, location, private reads and deletion. |
| 8. Malware scanning and extraction | Restricted `knowledge:process` → local/object scanner → signed worker parser/chunker → atomic publication | Private ClamAV with current signatures, worker extraction flag and signed key. `knowledge_ingestion_runs`, clean version, published-run pointer, source limits, retry and quarantine. No LLM required. | **Production-capable, locally verified and awaiting infrastructure.** Exercise canonical Compose `knowledge` profile and production job with synthetic clean and quarantined artifacts. |
| 9. Knowledge embeddings | Clean approved immutable non-meeting version/chunks → restricted job → OpenAI `text-embedding-3-small` 1536 → versioned pgvector | Signed worker booking, exact regional project/approval, deployment and workspace budget, current source-manager authorization. `embedding_usage`, approvals, jobs and vectors. User data transfer requires scoped review. | **Awaiting policy and approved live verification.** Use `ai:embedding-policy`, then `ai:readiness` and authorized `knowledge:process`. Canonical local database currently has no embedding approval. |
| 10. Semantic and hybrid search | Search → API lexical retrieval and optional signed query embedding → exact cosine over authorized pgvector rows → fused ranking | Workspace query eligibility plus user decision, compatible current document vectors, query reservation and post-inference recheck. `embedding_query_approvals`, RLS and citations. | **Keyword locally verified. Semantic awaits policy and data.** India model inference was evaluated locally, but production model serving, versioned ingestion and index routing remain incomplete. |
| 11. Meeting-aware RAG | Meeting source/context assembly and evidence resolution filter before public or specialist inference → recheck at publication | `knowledge_publications`, governance, meeting role/occurrence, published or approved source provenance and applicable purpose consent. Private answers and private files do not automatically become room context. | **Partially implemented.** Deterministic/lexical and mocked checks pass. Public India inference needs entitlement and live review. Production specialist RAG is disabled. Meeting-only sources lack the contributor gate for external embeddings. |
| 12. Cross-meeting knowledge retrieval | Explicit workspace search and published shared resources → authorized scope/version/citation → user-facing source | RLS and publication ACL apply independently of meeting access. Meeting filters may narrow scope. No automatic export of raw discussion or cross-tenant memory. | **Scoped keyword retrieval verified locally.** Semantic and generated answers require their respective approval paths. Autonomous cross-meeting transcript memory is unsupported. |
| 13. AI-generated meeting summaries | Evidence-backed `meeting-summary` agent draft → API queue/worker → structured result and human review | Specialist configuration and validated evidence. Source revision, meeting ownership and draft/publication are separate. Existing transcript retention is independent. | **Incomplete for production.** `agents:process` exercises mock summaries; automatic live discussion summaries and a governed real provider profile are pending. |
| 14. Specialized agents | API authorized structured draft → durable execution and lease → signed worker orchestration | `agent_executions` and lifecycle/permission records, registry limits, input/output validation, evidence and cancellation. `AGENTS_ENABLED` production lock remains. API owns external actions. | **Incomplete for production.** Released execution uses one mock call. Bounded Responses tool planning exists independently; production specialist dispatch, durable tool permissions and accepted model routing remain pending. |
| 15. Proactive facilitation | API deterministic reminder selection → current meeting observations → optional India voice dispatch | India active public/speech revision, workspace selection, purpose-specific participant choice, cadence/floor/lease and independent spend. `FACILITATION_ENABLED` can now start in the API with a configured India revision. | **Awaiting entitlement, scope and approved live verification.** The production startup contradiction was resolved. Existing API and worker authority still governs each reminder. Hands-free keyword activation remains incomplete. |
| 16. Connectors and external actions | User connection/ref review → API OAuth/provider registry → immutable proposal and human approval → leased action worker and reconciliation | Per-connector keys, encrypted credential keyring, provider identity and destination grants. `integration_connections`, audited receipts and explicit approval. Live reads, writes, sync and webhooks are separate scopes. | **Unsupported in public production under current code.** Production refuses activation. Existing `actions:process` and `connectors:process` cover reviewed development/synthetic workflows; provider scopes, independent operating approval and release controls remain required. |

## Controls and runtime defects

- **Provider keys are necessary and insufficient.** Worker settings validate permitted region and exact identifiers. API operator authority, workspace grants and each eligible user decision determine egress. Credentials configured, transport/auth connectivity and external entitlement are distinct statuses.
- **Read-only readiness.** `bun run --cwd apps/api ai:readiness` probes only a signed local/private worker endpoint. It compares API/worker flags and can match the expected policy fingerprint. It reports provider key presence, enablement and known process/model scope. It does not probe cloud inference. Database status and workspace availability still come from their scoped authorities.
- **Worker envelope.** The current policy revision and signed expiry survive the bounded call path. Existing handcrafted legacy policies keep their version/region behavior. Only explicitly re-reviewed plans use the new project and deadline fields. Pending results are charged or retained conservatively even if publication is withdrawn.
- **Startup contradiction.** Production API previously rejected all `FACILITATION_ENABLED=true` configurations, including the independently gated India path. Startup now requires a configured India OpenAI deployment UUID for that mode. It also checks signing readiness when a deployment UUID is configured. Per-meeting and participant authorization remain in the service and database.
- **Deployment layout.** The local Compose extractor is ingestion-only. The full scheduled knowledge job needs its own restricted DB role and matching settings. Production Compose deliberately expects external PostgreSQL, scanner, object storage, scheduler and private TLS. A public origin, reverse proxy, TURN/NAT and scale tests remain release gates. No migration jobs run implicitly.
- **Supported alternatives.** India-only deployments can use scoped keyword retrieval; E5 Base and BGE-M3 have local fictional inference results and need production India serving and a reviewed versioned index/backfill. Use a separately approved US/EU workspace transfer for the existing OpenAI vector path if the project and data policy permit it. Global has broader processing scope and requires its own explicitly approved transfer terms. The operator CLI does not convert an India-only policy on its own. [Model results](ai-engineering-follow-up.md), [conversational boundary ADR](../architecture/adr/ADR-0008-conversational-providers.md), [knowledge processing](../architecture/knowledge.md)

## External account checklist and decisions

1. **Data boundary and workspace scope.** Keep real workspace data India-only as the default. Continue keyword search and scope the India-hosted retrieval release. If considering US, EU or Global real embeddings, record the exact workspace and owner, allowed document classifications, separate query purpose, account, destination, transfer terms, disclosure, retention and retention limits, deletion and pricing. The sanctioned scope unlocks the existing hosted vector workflow.
2. **OpenAI.** In Platform project settings confirm Standard and exact model availability. Request India processing and compatible controls from the account team for the separate text project. Verify region and project association before issuing endpoint-scoped Responses and Embeddings keys. Review the project's spend controls. Realtime speech for the fictional trial needs exact Realtime permission and `gpt-realtime-2.1-mini` access. Keep each key in its service or operator credential file. [OpenAI project administration](https://help.openai.com/en/articles/9186755-managing-projects-in-the-api-platform), [OpenAI data residency](https://developers.openai.com/api/docs/guides/data-residency)
3. **Deepgram.** Select the Vaartiva project in Console. Verify `usage:write`, India Nova-3 multilingual entitlement and exact concurrency, improvement opt-out, retention terms and rates. Confirm the same separately for India Flux TTS and the exact selected voice. Issue a separately labeled expiring usage key for Flux if approved. Start with the isolated two-person caption pilot and authorize saved mode independently. [Deepgram project models](https://developers.deepgram.com/reference/manage/projects/models/list), [limits](https://developers.deepgram.com/reference/api-rate-limits), [Flux voices](https://developers.deepgram.com/docs/flux-tts/voices)
4. **Infrastructure.** Select approved India PostgreSQL, worker and media destinations where the policy requires them. Self-hosted LiveKit in the approved region is the natural fit for that policy. Confirm public WSS, private media/admin reachability, trusted TLS, firewall, UDP, TCP/TURN and SDK cancellation on the actual host. Approve private R2 location and lifecycle before using it for real documents. Configure scope-limited storage tokens, scanner freshness and minimal scheduling identities. [LiveKit deployment](https://docs.livekit.io/transport/self-hosting/deployment/), [external service setup](../setup/external-services-setup.md)
5. **Activation and spending.** Approve the exact workspace, purpose, rates, limits, expiry and supplemental voice/saved-transcript roles before each live trial. A key or credit balance alone supplies none of those records. Use the five [separate acceptance procedures](../setup/provider-account-acceptance.md). Delay production specialists, real connectors and live keyword capture until their code and release controls are independently verified.

## Evidence and operator entry points

Reviewed repository instructions, ownership and provider ADRs, workspace AI
governance, managed transcription, knowledge and publication, action execution,
the production runbook, and Compose/environment templates. Traced worker
settings, readiness and authorization, the API embedding processor and search,
database grants/leases/usage, workspace and meeting routes, operator commands,
and the corresponding Web controls. See the linked architecture documents for
complete repository-level validation references.

- [Copy-ready environment profiles](../setup/ai-environment-profiles.md)
- [Embedding approval, status, expiry, grant and rollback commands](../setup/embedding-activation.md)
- [India assistant, Deepgram and fictional evaluation scope](../setup/ai-provider-operations.md)
- [Production migrations, startup, smoke and recovery](../deployment/production-runbook.md)

## Verification executed

| Check | Result |
| --- | --- |
| API unit suite and web suite | 191 API tests and 90 web tests passed. Included local browser workflow fixtures. |
| Worker tests and contracts | 325 passed. Signed readiness, no secret output, revision/project/expiry denial and mocked provider egress were exercised. Both OpenAPI generation checks passed. |
| Disposable database and policy regression | 117 migrations applied with zero Prisma diff. Fourteen focused database tests passed. The final embedding/search suite also passed six tests. |
| Build and format | API build and type checking, Next.js production build and type checking, production worker image, Compose syntax, touched-code lint, and architecture boundaries passed. |
| Existing local environment | Read-only metadata and signed diagnostics detected the pending migrations, flags and host signing mismatch. No provider inference, real data transfer or rollout was part of this verification. |
