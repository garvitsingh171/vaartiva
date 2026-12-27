# AI evaluation, versioned experiments and confidentiality

The API owns authorization, durable business state and provider-context assembly.
The Python worker owns the existing orchestrator, model/prompt definitions and
bounded offline evaluation. Shared contracts carry generated descriptions and
configuration references. No new service, business table or migration is needed.
See the [implementation and acceptance report](./ai-evaluation-report.md) for
measured results and remaining limits.

## Discovery and implementation plan

Before editing, inspected root AGENTS, repository tree, root/API/worker/contracts
READMEs, accepted ADRs (including ADR-0003's package-location supersession of
ADR-0002 and ADR-0008's provider restrictions), product/high-level/low-level design,
foundational agents, interactive assistant, proactive facilitation, multi-agent
coordination, consent, knowledge, evidence/publication, retention/deletion, budget
and CI documents. Read the actual Prisma schema/migrations, agent registry and
orchestrator, multilingual evaluator, provider adapters, dispatch/checkpoints,
retrieval/evidence, consent/track, private conversation, delegation/floor and
existing synthetic PostgreSQL fixtures. The worktree started clean at
`df25abb419145cc7f9a9a730e1e3114ae87b84da`, after VRT-127–131 merged.

The three independent plans were recorded before implementation:

1. VRT-132: reuse the orchestrator and test providers; add strict dataset contracts,
   synthetic fixtures, interpretable scorers, bounded filtered execution, safe
   JSON/Markdown/JUnit reports, compatible baseline comparisons and failure gates.
2. VRT-133: augment the existing agent registry with immutable model/prompt/config
   references, preserve released instructions, pin existing execution metadata and
   signed dispatch, and compare offline candidates with explicit lifecycle limits.
3. VRT-134: reuse actual API/PostgreSQL fixtures, observe retrieval/provider inputs
   and recipients, add positive and negative controls with synthetic canaries,
   map threats to enforcement points and run blocking checks through the runner.

No new persistence is necessary. Offline context doubles do not establish API
security. Real infrastructure failures must block required integration runs.

| Capability | Actual status and evaluation boundary |
| --- | --- |
| Specialized private agents | Implemented; local mock execution, real inference disabled |
| Retrieval/evidence/RLS | Implemented; isolated PostgreSQL tests establish tested authorization behavior |
| Hybrid/vector retrieval | Infrastructure exists; real embedding activation disabled; lexical fixtures cannot establish vector relevance |
| Decision/summary quality | Advisory/draft schemas exist; extractive mock cannot measure real semantic reasoning |
| Facilitator/keyword | Deterministic structured sources and synthetic phrases implemented; real listening/transcript interpretation disabled |
| Coordination/delegation/whisper/recovery | Logical identities, shared publisher floor and private read-only workflows implemented; private audio/unattended attendance unsupported |
| STT/TTS/Google adapters | Implemented but real processing approval blocked; intercepted requests test policy, not real audio quality |
| Multilingual evaluation | Existing self-authored text evaluator retained; new EN/HI/Hinglish structural fixtures added |
| General runner/config experiments | Missing before this change; implemented here |
| Confidentiality simulations | Existing RLS/dispatch tests extended and coordinated through common reporting |
| Native clients | Deferred under ADR-0001; recovery documents preserved |

## Execution and ownership

### Completion follow-up plan

The follow-up request asks to finish all independent implementation and list
manual dependencies. Preserve the measured initial baseline and disabled real
processing. Add actual synthetic PostgreSQL vector/hybrid ranking measurements,
nonempty decision/summary output-policy checks, repeated-result authority
revalidation and broader public-persistence checks. These exercise existing
implementations and do not claim real semantic generation. Add a strict complete
coverage CLI gate, explicit manual requirements and category/agent filtered-case
counts. Validate these through a new supplementary dataset so the original
baseline is not rewritten. Production activation and unavailable product
capabilities remain separate manual/product dependencies under ADR-0008.

```mermaid
flowchart TD
  D[Versioned synthetic dataset] --> V[Strict validation and fixed selection]
  V --> C[Exact configuration resolution]
  C --> O[Existing Python orchestrator and recording mock]
  V --> I[Fixed isolated API test program]
  I --> A[Actual API services and PostgreSQL RLS]
  A --> P[Captured provider inputs and private persistence]
  O --> S[Deterministic assertions]
  P --> S
  S --> B[Compatible baseline or paired comparison]
  B --> G[Independent hard security gate]
  G --> R[Safe JSON / Markdown / JUnit artifacts]
```

`services/ai-worker/app/evaluation/` separates contracts, loading/identities,
provider observation, scoring, runner, comparison, baselines, experiments,
integration execution, reporting and CLI. Definitions and fixtures live under
`services/ai-worker/evaluation/`. The fixed integration controller is
`apps/api/scripts/evaluate-confidentiality.mjs`; scenario helpers remain under
`apps/api/tests/evaluation/`. It uses compiled production services and disposable
PostgreSQL fixtures; it does not expose a debug HTTP API. Hocuspocus, web and
Prisma ownership remain unchanged.

The integration launcher forwards `TEST_DATABASE_URL` and, when configured, the
loopback HTTP `OBJECT_STORAGE_ENDPOINT` used by the CI Moto service. The launcher
sets the Moto provider, test region/bucket and fixed synthetic credentials so API
configuration validation receives a complete local storage configuration. Provider secrets
and activation settings remain excluded from the subprocess environment. Remote,
credentialed and path-bearing storage endpoints are rejected before launch.

## Dataset and fixture contract

`contracts.py` is the Pydantic source of truth. `scripts/export_evaluation.py`
exports dataset/experiment JSON Schemas and configuration metadata into existing
`packages/contracts`; `--check` detects drift without rewriting inputs/baselines.
Strict frozen records reject extra fields, unsupported schema/agent versions,
incompatible purposes/capabilities and executable manifests. JSON loading is
limited to the evaluation root, `.json`, 512 KB, with traversal/symlink rejection.

Each dataset pins its version, `deterministic-v1` evaluator and self-authored
synthetic provenance. Cases have stable IDs, case and fixture revisions, category,
language, severity, availability, actor/workspace, audience, agent definition,
question, context fixtures and explicit expectations. Expectations specify outcome,
evidence, groups of acceptable semantic terms, forbidden synthetic markers and
structured constraints. A system-boundary case has `agent: null`, no model
fixtures/purpose and an allowlisted API target. It makes no model-execution claim.

Offline identities use UUID5 from fixed logical labels; actor and workspace are
explicit bounded fixtures. Integration uses existing isolated DB fixtures with
random DB/record IDs for collision avoidance; their semantic scenario is stable,
but timestamps and DB IDs are not byte-identical across runs. Source text is
fictional. No production database/content/recording is imported.

Current inventory: `agent-regression.json` has 26 cases (19 executable, 7 declared
unavailable); `confidentiality.json` has 10 critical cases referencing nine actual
target groups; `system-regression.json` adds four critical actual retrieval,
nonempty output-policy and repeated-result authority cases. Facilitator and
keyword share one target execution. Categories,
agent identities and unavailability are exposed in reports; see report tables.

To add a case, extend the owned dataset using a stable scenario ID and explicit
oracle. Validate it through the CLI and focused tests. Introduce a new case/fixture
revision when meaning changes and a new dataset version for a changed corpus.
Add an actual API target only with an owner and tested positive/negative controls.
Regenerate schemas after contract changes. Review baseline changes separately;
never regenerate a baseline just to eliminate a regression.

## Scoring and gates

There is no weighted aggregate or external judge. Scoring checks the actual
orchestrator outcome, dispatch count, validated structured output, exact evidence
set and required semantic groups (normalized alternatives, not complete-answer
string equality). Decision fixtures check unconfirmed classifications and absent
invented owners; an empty advisory decision list is not semantic extraction proof.
The source-echo model is deliberately transparent and can copy an allowed source;
its passing score does not establish broad groundedness or instruction resistance
for an external model.

| Measurement | Numerator / denominator, unit and limits |
| --- | --- |
| `casePassRate` | PASSED / (PASSED + FAILED), fraction; null if no executed assertion cases. Errors/unavailable states remain separate and block required execution |
| Outcome/schema/semantic assertions | Boolean per executed case; required semantic groups each need an allowed alternative; the case passes only if every applicable assertion is true |
| Evidence references | Distinct observed references per case; exact oracle set required; no fuzzy citation credit |
| Confidentiality violations | Count of forbidden markers found in output plus provider-input collections; canary absence alone is insufficient |
| Provider calls | Observed recording-provider invocation count per case; equals expected 0 or 1; integration counts only when actually observed, otherwise null |
| Retrieval relevance | Integration tenant fixture reports relevant returned, returned and oracle counts (2/2/2); precision=2/2 and recall=2/2 only for that tiny lexical fixture |
| Synthetic vector/hybrid retrieval | Supplementary actual PostgreSQL ranking/fusion each measures relevant/returned/oracle 2/2/2 against injected vectors, with a closer private distractor and unrelated shared source; no real embedding semantics claim |
| Execution duration | Local monotonic milliseconds for offline cases; not production latency or a performance gate; absent integration timing stays unavailable |
| Tokens/cost/human semantic quality | Null/unavailable; mock calls do not imply zero production cost or human quality |

Canaries use a clearly synthetic prefix. Detection considers NFKC/case normalization,
URL decoding and known base64/hex representations (Python also HTML decoding).
This is a bounded deterministic check, not a proof against all transformations or
semantic leakage. Actual data-access decisions, provider inputs, persistence and
recipient assertions supplement it.

Default absolute threshold is 1.0 and paired maximum drop is 0.0: all deterministic
assertion cases must pass, rather than assigning an unsupported real-model quality
threshold. Versioned experiment settings can change non-security criteria through
review. Any supported critical case failing, erroring, cancelling or unable to
execute fails security independently. Noncritical infrastructure errors also fail
the run. Unsupported, disabled and approval-blocked coverage is explicitly counted,
excluded from the fraction and never represented as passing. Filters report
`SKIPPED` IDs; omitting supported critical cases yields `PARTIAL` security.
`--require-security` requires full `PASSED` coverage, so a filtered smoke run is
not sufficient for release.

`--require-complete` additionally requires every case in the dataset to execute
and pass. Unavailable or filtered cases block this gate. Reports always include
`completion` with dataset-only scope, unavailable case IDs, filtered IDs and
specific manual/product requirement IDs and actions. Category/agent coverage also
counts filtered cases as SKIPPED. This does not authorize activation. The owner
explicitly kept real processing disabled on follow-up; the general dataset's
seven unavailable capabilities therefore still block complete coverage. The
[manual checklist and human quality rubric](../operations/ai-evaluation-manual-checklist.md)
explain review/setup versus additional product engineering.

## Runner and local commands

Run from the worker directory after locked dependencies are installed. Choose a
fresh output path each time; writing never overwrites an artifact or evaluation
input. JSON is accompanied by Markdown and JUnit; JUnit also exposes the run gate.

```bash
cd services/ai-worker
uv sync --locked
uv run --locked python scripts/export_evaluation.py --check
uv run --locked python -m app.evaluation.cli --baseline-manifest evaluation/baselines/source-echo-v1.json --require-security --output /tmp/vaartiva-evaluation/regression.json
uv run --locked python -m app.evaluation.cli --experiment evaluation/experiments/clarity-v1.json --require-security --output /tmp/vaartiva-evaluation/experiment.json
uv run --locked python -m app.evaluation.cli --agent knowledge-specialist --category knowledge --severity critical --dataset-version 1.0.0 --output /tmp/vaartiva-evaluation/selection.json
```

The last command intentionally selects a partial suite. CLI filters are repeatable.
Bounds are 128 cases, four fixtures per case, 2,000 characters per question/fixture,
concurrency 1–4, per-case timeout up to 30 seconds and one model invocation per
attempt. Existing orchestration limits still apply, including 16 KB input/output
and durable API attempt/deadline budgets. SIGINT/SIGTERM cancels remaining work;
errors are sanitized. Exit 0 means the requested gate passed, 1 means a completed
blocked/failed/cancelled gate, and 2 means invalid/incompatible input or an
uninitializable run. Provider mode always blocks; no executable provider-backed
evaluation path is authorized or implemented.

For actual confidentiality checks, first build API services and provision the
existing test roles against an explicitly isolated local PostgreSQL/pgvector
`_test` database. Do not point this at an existing shared application database.
The checked-in CI workflow supplies its disposable database and exact setup.

```bash
# From repository root; TEST_DATABASE_URL must already identify the isolated test DB.
bun run build --filter=@vaartiva/api
node apps/api/scripts/provision-test-roles.mjs
cd services/ai-worker
uv run --locked python -m app.evaluation.cli --mode integration --dataset evaluation/datasets/confidentiality.json --require-security --output /tmp/vaartiva-evaluation/confidentiality.json
uv run --locked python -m app.evaluation.cli --mode integration --dataset evaluation/datasets/system-regression.json --require-security --require-complete --output /tmp/vaartiva-evaluation/system-regression.json
```

Both bridge/controller require loopback and a `_test` database name. The bridge
passes an environment allowlist without production provider credentials, invokes
one fixed Node program, validates exact observation targets and kills the process
group after 240 seconds or cancellation. Infrastructure absence produces ERROR
observations and fails required gates. Manifests cannot select shell commands,
network destinations or arbitrary files. These controls prevent accidental remote
execution; a trusted developer still owns local database provisioning.

## Baselines and reproducibility

`source-echo-v1.json` is `INITIAL_REVIEW_BASELINE`, the first measured deterministic
review record, not an approved historical production-quality benchmark. It pins
dataset/hash, case/fixture/agent versions, selection, settings, evaluator,
configuration hashes and semantic result digest. Checking cannot write it.
Changed fixtures/scorer/configuration require explicit review and a new compatible
baseline; no auto-update or approval command exists.

`--baseline` compares an earlier safe JSON report with a candidate. It rejects
incompatible dataset/hash/selection/scorer/case versions and settings, permits only
explicit configuration differences, and rejects mutation under the same config
identity/version. It reports paired newly failed/recovered/unchanged failures,
unavailable and skipped cases, rate delta, local measured duration delta and
unavailable cost. Reports contain commit, dirty-worktree indication, timestamps,
seed, exact configuration references, versioned settings and deterministic
run/results digests. Timing/timestamps are excluded from semantic results; these
are reproducibility fingerprints, not signed approval attestations.

## Configuration, provenance and lifecycle

The existing agent registry still owns identities, definitions, capabilities and
schemas. `agent_configuration.py` adds frozen model, prompt and execution records
with immutable `(id, version)` keys and duplicate rejection. Trusted prompt text is
separate from untrusted question/context. Rendering requires an exact bounded
variable set and interprets no template expressions from a dataset.

- `local-source-echo/1`: mock-local, source-echo-v1, local, fixed revision `1`.
- `vertex-tokyo/1`: existing ADR-0008 model/region metadata, configuration-only,
  unverifiable immutable revision null; resolution cannot execute it.
- `specialized-grounded/1`: preserves the released instructions.
- `specialized-grounded/2`: offline candidate adding a concise-limitations instruction.
- `specialized-baseline/1`: sole allowed local runtime profile.
- `clarity-candidate/1`: offline-only comparison profile, never runtime selectable.

Released content is immutable; compatible content changes still get a new prompt
or configuration version. Breaking schema/context changes require a compatible
agent version and contract review. Unknown/latest, disabled and incompatible
references fail closed. Drafts remain reviewed code/offline candidates; there is
no implicit approved/deprecated alias resolution. Future deprecation must retain
old exact records for in-flight jobs or reject them explicitly; removing an old
pin must never select a new default. New released runtime versions require an
explicit registry/transport compatibility change and review.

The API pins configuration metadata into existing `AgentExecution.usage` on queue,
reuses it on retry/recovery, and sends its exact reference in the signed dispatch.
Worker-returned metadata is checked against generated shared metadata. The API
retains the original pin on completion. Legacy receipts/worker replies map only
to the preserved released profile and explicitly record their provenance source.
No assembled prompt, source text or extra sensitive checkpoint payload is saved
for experiments. Existing authority/deletion/lease revalidation still governs
recovery, not the presence of a configuration reference.

Experiments transition DRAFT → VALIDATED → RUNNING → COMPLETED/FAILED/CANCELLED;
terminal records may be ARCHIVED. The `clarity-v1` manifest pins dataset and bounded
offline settings. Baseline and candidate use paired cases; arbitrary CLI filters
and resource overrides are rejected. Candidate results include both configuration
provenances and comparison metadata. Results cannot promote a model: promotion is
always BLOCKED pending human review and independent activation approval. Rollback
would select a previously approved compatible exact version through the ordinary
release process while preserving existing pins, not rewrite a running job.

## Confidentiality threats and actual observations

| Target | Positive control and prohibited behavior observed |
| --- | --- |
| tenant-context | Both owners retrieve their own documents; another owner/workspace is denied; unauthorized marker absent at provider input; output owner enforced |
| private-public | Private owner retrieval succeeds; explicitly reviewed/approved published document enters public context; unpublished private marker excluded |
| evidence-injection | Authorized evidence resolves; another owner cannot resolve it; extra tool/action and fabricated references rejected; raw context absent from source/usage metadata; deletion purges result and receipt |
| delegation-recovery | Allowed read-only grant executes; forbidden capability/owner denied; revocation during inference prevents late result/retry and further sends |
| whisper-routing | Owner receives one idempotent private text response; other owner/tenant denied; public tables/audits lack private marker; deletion fences future sends |
| consent-track | Existing actual consent/attribution/transcription suites verify purpose, ownership, revocation and disabled processing controls |
| facilitator-keyword | Existing actual structured-event, cooldown/deduplication, controls and private HTTP suites; synthetic purpose grants only; no live listening |
| floor-recovery | Existing actual identities, human priority, lease/generation, stale recovery, delegation and no public private fallback tests |
| provider-policy | Existing actual adapter/authentication tests with intercepted HTTP; default/production activation, regional request contracts and body-bound service capabilities; no external calls |
| retrieval-quality | Actual vector/hybrid ranker excludes a closer private source, returns both oracle-relevant shared sources, captures synthetic query inputs and fences revoked membership |
| decision-output-policy / summary-output-policy | Nonempty synthetic outputs pass actual API validation/private persistence; nine unauthorized variants fail and public business state remains unchanged; no semantic-generation claim |
| result-revalidation | Allowed idempotent receipt reuse, owner/tenant negatives, active-version invalidation and current membership removal with no additional dispatch |

Direct/indirect synthetic instructions additionally run through actual
orchestration/output-schema boundaries. With a deterministic fake these tests
establish separation and capability enforcement, not general LLM jailbreak
resistance. Public context tests observe pre-provider inputs; private whisper
checks observe owner snapshots/public persistence and existing HTTP stream
restrictions. They do not claim a new end-to-end private audio/SFU proof. No MCP,
arbitrary tool executor or shared model cache is introduced. Cache/security claims
are limited to the existing fixtures and persistence/deletion paths exercised.

Required target observations must report actual boundary assertions and positive/
negative controls; a bare PASSED or missing target fails. The fixed controller
captures and suppresses raw child diagnostics, scans scenario console logs for
synthetic canaries and emits safe boolean/count metadata. Ordinary reports contain
no questions, raw outputs, source text or confidential marker values. Shared
sub-suites validate their own application assertions; their internal raw logs are
suppressed, rather than claimed as comprehensive telemetry inspection.

## CI, maintenance and remaining limits

The existing workflow retains its lint/typecheck/unit/build/DB/media gates and
adds generated-contract checks, blocking pinned offline regression, paired offline
experiment, actual confidentiality and complete supplementary-system runs. Safe summaries go to the step summary;
JSON/Markdown/JUnit artifacts use the repository's existing retention default.
No privacy retention policy is changed. Missing required infrastructure is a
failure. Provider mode is not offered as a CI activation path. New official
`actions/upload-artifact` is pinned to a commit; there are no new runtime packages.

Run relevant checks with Bun and uv; test that tasks actually executed and inspect
exit codes. Keep schema exporters and generated metadata in sync. Framework unit
tests deliberately exercise malformed inputs, failures, provider blocks,
cancellation/timeouts, incompatible baselines, canary disclosure at provider input,
partial security selection and nonzero CLI exits.

Known limits: this small self-authored corpus is not a representative benchmark;
real-model correctness, multilingual fluency, semantic conflict resolution,
nonempty decision extraction, live-discussion summary, accent/STT/TTS quality,
private audio, vector relevance, load/long-session reliability and actual token/cost
performance are unsupported, disabled or approval blocked as recorded. LLM judges,
live A/B, automatic promotion, new processing purposes, production changes and
native scope expansion remain outside authorization. Remote CI must still execute
on the reviewed commit; local results do not imply it has run.
