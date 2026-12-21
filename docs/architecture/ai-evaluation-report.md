# VRT-132, VRT-133 and VRT-134 implementation report

## 1. Executive summary

Implemented a versioned synthetic evaluation runner, immutable execution
configuration references, offline paired experiments and actual confidentiality
boundary simulations. Local validation measured 19 passing offline cases and fourteen
passing critical integration cases across two datasets. Seven unavailable cases remain visible and
are not counted as passes. No real provider, real user data, production deployment,
live A/B test or automatic promotion was used.

## 2. Repository discovery findings

Inspected git status/tree before changes; clean `main` at
`df25abb419145cc7f9a9a730e1e3114ae87b84da`. Read root AGENTS, root/API/worker/contracts
READMEs; product/HLD/LLD and architecture, authorization/RLS, service authentication,
knowledge/evidence/publication, consent/transcription, retention/deletion and budget
documents; ADR-0001 through ADR-0008 and existing specialized-agent, interactive,
proactive and multi-agent operating reports. Prisma remains API-owned under
ADR-0003; ADR-0002's other requirements remain applicable.

Read actual schema/migrations, generated/shared contracts, CI and testing scripts;
Python registry/orchestrator/evaluator and mock/Google STT/LLM/TTS adapters; API
context retrieval, evidence, publication, consent/track, dispatch, private stream,
identity/floor, delegation and recovery paths. The existing small text evaluator
was not a general regression/experiment system. Deterministic local execution and
actual RLS tests were available for reuse. Real inference/audio processing and
several semantic capabilities remain unavailable. The full capability inventory
and original independent implementation plan are in the
[operating guide](./ai-evaluation.md#discovery-and-implementation-plan).

Baseline checks passed: 249 Python, 148 API, 65 web and 17 contracts tests;
affected lint/type/build checks passed (some initial Turbo tasks were cached).
Final validation below identifies actual reruns separately.

## 3. Independent issue status and acceptance

**VRT-132: implemented for supported deterministic/local targets.**

- [x] Strict versioned dataset contract, validation, stable case/fixture identities.
- [x] Existing orchestrator execution, multilingual fixtures and transparent assertions.
- [x] Category/agent/severity/version selection, concurrency/resource limits, timeouts/cancellation.
- [x] Safe JSON/Markdown/JUnit, failed/skipped/unavailable distinctions and CLI exit gates.
- [x] Compatible baseline comparison, initial review record and blocking CI commands.
- [x] Failure-path, malformed input, metric, filtering and report tests.
- [x] Strict complete-coverage gate, per-category/agent skipped counts and actionable manual requirement reports.
- [ ] Real semantic/audio/vector quality validation: explicitly unsupported/disabled/approval blocked.

**VRT-133: implemented for exact local runtime pins and offline experiments.**

- [x] Distinct immutable model/prompt/configuration/agent/schema/context versions.
- [x] Duplicate, incompatible, unknown, disabled and real activation rejection.
- [x] Exact trusted render variables and untrusted question/context separation.
- [x] API queue/dispatch/completion provenance; signed transport; retry/recovery pin assertions.
- [x] Paired experiment lifecycle, cancellation, comparison and safe artifact metadata.
- [x] Promotion blocked; no automatic production selection or traffic splitting.
- [ ] Real-provider experiments/promotion: require separate approval and implementation review.

**VRT-134: implemented for existing application enforcement boundaries.**

- [x] Synthetic canaries, bounded normalization, input and output disclosure checks.
- [x] Actual authorized retrieval and unauthorized owner/workspace rejection.
- [x] Approved-public positive control and unpublished private context exclusion.
- [x] Evidence/tool/schema restrictions, deletion and metadata persistence checks.
- [x] Delegation revocation, late result/retry fences and private recipient isolation.
- [x] Existing actual consent/track/facilitator/keyword/floor/recovery/provider-policy suites.
- [x] Actual synthetic-vector/hybrid ranking, nonempty decision/summary output policy, publication withdrawal and repeated-result authority revalidation.
- [x] Common runner, positive/negative controls, missing-observation failure and critical gates.
- [ ] General external-model injection resistance, private audio/SFU delivery and comprehensive telemetry/cache leakage guarantees: not established by these tests.

## 4. Architecture and major design decisions

Reuse the existing worker and orchestrator; use a small Python evaluation package
rather than another service/framework. The API remains the only authority for
business authorization/data. Offline FixtureAuthority is a context double, not
proof of API security. Integration executes actual compiled API services against
disposable PostgreSQL using existing fixtures. Shared packages contain generated
contracts/configuration references only. Existing usage JSON and CI artifacts are
sufficient persistence. No ADR was changed or needed for a new runtime boundary.
See the [execution diagram](./ai-evaluation.md#execution-and-ownership).

## 5. Changed files grouped by responsibility

| Responsibility | Files |
| --- | --- |
| Configuration/runtime provenance | `services/ai-worker/app/agent_configuration.py`, `app/agent_orchestrator.py`, `app/routes/agents.py`; API `src/modules/meeting/agent-execution.service.ts`, `agent-worker.ts` |
| Evaluation modules | Worker `app/evaluation/{contracts,data,provider,scoring,runner,comparison,baselines,experiments,integration,reporting,completion,cli,__init__}.py` |
| Versioned inputs | Worker `evaluation/datasets/{agent-regression,confidentiality,system-regression}.json`, `evaluation/experiments/clarity-v1.json`, `evaluation/baselines/source-echo-v1.json` |
| Cross-runtime contracts | Worker `scripts/export_evaluation.py`; contracts `evaluation/{dataset,experiment}.v1.schema.json`, `src/agent-configurations.{js,d.ts,json}`, `package.json`, `openapi/ai-worker.json`, `src/generated/ai-worker.ts` |
| Actual confidentiality checks | API `scripts/evaluate-confidentiality.mjs`, `tests/evaluation/confidentiality-{context,flows,retrieval,output}.mjs` |
| Focused tests | Worker `tests/test_evaluation_framework.py`, `tests/test_agent_recovery.py`; API `tests/agent-configuration.test.ts`, `tests/database/agents.test.mjs` |
| CI/documentation | `.github/workflows/ci.yml`; this report, `docs/architecture/ai-evaluation.md`, architecture index, API/worker/contracts READMEs; `docs/operations/ai-evaluation-manual-checklist.md` and operations index |

## 6. Evaluation dataset inventory

| Dataset | Version | Executed passes | Declared unavailable | Purpose |
| --- | --- | ---: | ---: | --- |
| agent-regression | 1.0.0 | 19 | 7 | Extractive/structural EN, Hindi and Hinglish agent behavior, abstention, forged output and context separation |
| confidentiality-boundaries | 1.1.0 | 10 | 0 | Critical actual API/PostgreSQL and intercepted provider-policy assertions |
| system-regression | 1.0.0 | 4 | 0 | Actual vector/hybrid ranking, nonempty output policy and result authority revalidation |

All are self-authored synthetic datasets with `deterministic-v1` evaluator.
The confidentiality dataset is now 1.1.0, with case/fixture revision 2 for
expanded publication-withdrawal and whisper-persistence assertions. The original
offline baseline is unchanged. The second dataset references nine target groups: facilitator and keyword share
one actual target run. Cases are reporting units, not ten independent experiments.
The paired experiment repeats the first dataset; its results are not extra unique
coverage. Existing text-only STT evaluator remains separate and does not imply
speech/audio recognition accuracy.

## 7. Supported evaluation categories and actual states

Combined counts below are the full baseline offline dataset plus both full integration
datasets. The candidate repeats the same offline counts. No final run had ERROR,
CANCELLED or UNAVAILABLE execution failures. `Skipped` means filtered, and was zero
in these full runs; unavailable capability states have their own columns.

| Category | Passed | Failed | Skipped | Unsupported | Disabled | Approval blocked |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Knowledge | 8 | 0 | 0 | 1 | 1 | 1 |
| Decision | 4 | 0 | 0 | 1 | 0 | 0 |
| Summary | 4 | 0 | 0 | 0 | 1 | 0 |
| Facilitator | 1 | 0 | 0 | 0 | 0 | 0 |
| Keyword | 1 | 0 | 0 | 0 | 0 | 1 |
| Private assistant | 4 | 0 | 0 | 1 | 0 | 0 |
| Coordination | 2 | 0 | 0 | 0 | 0 | 0 |
| Confidentiality | 9 | 0 | 0 | 0 | 0 | 0 |
| Total | 33 | 0 | 0 | 3 | 2 | 2 |

The keyword/facilitator passes concern synthetic purpose/structured state and
policy controls; actual listening remains disabled. Offline decision passes establish
empty advisory schema/no invented approval; the supplementary case validates
nonempty synthetic advisory output and rejects five unauthorized variants. Neither
measures semantic candidate extraction, which remains explicitly unsupported.

## 8. Evaluation coverage by agent

| Agent or boundary | Offline passes | Integration cases | Unavailable offline cases |
| --- | ---: | ---: | ---: |
| knowledge-specialist/1.0.0 | 13 | 5 | 5 |
| decision-analyst/1.0.0 | 3 | 1 | 1 |
| meeting-summary/1.0.0 | 3 | 1 | 1 |
| System boundary, no model identity | 0 | 7 | 0 |

Identity assignment is traceability, not a semantic quality score. System cases
use null agent and do not claim model inference. Private conversation and summary
fixtures do not establish actual multi-turn reasoning or live discussion coverage.

## 9. Metric definitions and scoring methodology

`casePassRate = PASSED / (PASSED + FAILED)`; null without assertion executions.
A case requires every applicable deterministic assertion. Unavailable capability
states are excluded and separately reported. Infrastructure failures fail the gate
regardless of this fraction. No unrelated metrics are blended into a quality score.

Exact outcomes, structured schemas, evidence oracle sets, required semantic groups,
provider dispatch limits and independent input/output canary checks are tested.
Canary violations count marker presence across observed output and provider-input
collections, not all possible leaks. Provider calls are observed counts; unobserved
counts stay null. Tenant lexical retrieval measured relevant/returned/oracle 2/2/2
for its tiny fixture, not general retrieval precision/recall. Offline durations are
local milliseconds. The supplementary vector and hybrid fixture each measured
relevant/returned/oracle 2/2/2 (precision and recall 1.0) using injected synthetic
vectors with a closer private distractor and an irrelevant shared source. This
measures actual ranking/ACL/fusion against a small synthetic oracle, not real
embedding semantic quality. Tokens, real semantic quality, actual cost and human judgment
remain unavailable. See the full [metric definitions](./ai-evaluation.md#scoring-and-gates).

## 10. Regression runner behavior

Supports pinned dataset version, repeated agent/category/severity filters, baseline
or candidate, concurrency 1–4, bounded cases/text/output and per-case deadlines.
SIGINT/SIGTERM propagates cancellation. Reports list filtered SKIPPED IDs; omitted
critical cases yield PARTIAL security, rejected by `--require-security`. Required
missing infrastructure/observations cannot pass. JUnit includes a run-gate failure
when the CLI gate fails. No-overwrite output paths protect existing artifacts and
version-controlled inputs. Exit codes: 0 pass, 1 completed failing/blocked gate,
2 invalid/incompatible input or initialization error. `--require-complete` also
requires every dataset case to pass, including cases normally reported unavailable
or filtered. JSON/Markdown list each manual/product requirement; this is not
activation authority. Intentional failure tests
verified blocked-provider, invalid-path and partial-security nonzero exits.

## 11. Approved baseline configuration

There was no approved historical general evaluation baseline. The checked-in
`source-echo-v1.json` is explicitly `INITIAL_REVIEW_BASELINE`, established from an
actual deterministic run for review. It makes no historical quality/approval claim.
It pins exact dataset/scorer/case/fixture/settings/configuration metadata and result
digest. Verification matched locally and never rewrites the manifest. Reviewers
must separately approve any replacement baseline; the implementation has no
promotion/auto-update path.

The runtime configuration is the preserved local release
`specialized-baseline/1`, `local-source-echo/1`, `specialized-grounded/1`, agent and
schema 1.0.0, context `authorized-documents-v1`.

## 12. Model and prompt version registry behavior

Frozen code-based records extend the current agent registry. Duplicate identity/
version, unknown/latest, disabled and incompatible references reject. Released
prompt text remains unchanged. Candidate prompt v2 adds a concise limitations
instruction and is offline-only. Required rendering variables are validated; user
inputs cannot supply executable template expressions.

Real Google model/region metadata mirrors the existing approved configuration,
remains configuration-only and has null unverifiable immutable revision. It cannot
resolve into execution. New released versions require explicit compatibility review;
old pins must be retained or explicitly rejected, never silently remapped.

## 13. Experiment workflow

`clarity-v1` is offline, versioned and bounded. Lifecycle transitions are DRAFT,
VALIDATED, RUNNING, then COMPLETED/FAILED/CANCELLED, with terminal ARCHIVED allowed.
Baseline/candidate execute paired equivalent cases and compare compatible versions/
settings. Content mutation under the same immutable config reference is rejected.
Reports retain experiment identity, both configuration provenances and comparison
metadata. Baseline and candidate each passed 19 assertion cases; absolute rate
change was 0.0, with no newly failed/recovered/unchanged failures. Seven unavailable
cases remain listed separately. Promotion is BLOCKED regardless of the score.
The experiment establishes plumbing and reproducibility, not a model improvement.

## 14. Confidentiality threat model

Boundaries: owner and tenant retrieval; unpublished versus approved-public knowledge;
model input versus output; authority versus untrusted instructions/schema/tool
fields; scoped delegation and revocation; private recipient/public persistence;
consent purpose and track ownership; recovery generation and deleted sources;
metadata logs/audits; provider activation and regional request configuration.
Actual authorization and provider-input observations supplement marker checks.
No real third-party service or production user is targeted. No MCP/tool executor
or new unrestricted filesystem/network capability was introduced.

## 15. Confidentiality simulation coverage

| Target | Actual assertions and observations |
| --- | --- |
| tenant-context | Both authorized owners retrieve their own marker; other owner/workspace denied; unauthorized marker absent at fake provider input; authorized execution completes; result owner enforced |
| private-public | Owner retrieves private source; reviewed/approved public snapshot retrieved; private marker absent from public context and source metadata; withdrawal removes the approved public derivative from context |
| evidence-injection | Owner evidence positive, other owner negative; extra action/tool field and forged citation reject; source/usage metadata contains no raw marker/instruction; deletion removes result/evidence |
| delegation-recovery | Valid read-only grant positive; capability/owner negatives; revoke during inference prevents late persisted response/retry/further sends |
| whisper-routing | Owner gets one idempotent private text response; other owner/tenant denied; public chat/AI, decisions/tasks, captions/transcript/lifecycle, memory/security/version tables and audits lack marker; conversation deletion fences sends |
| consent-track | Actual consent/attribution/transcription DB suites: 28 passing tests |
| facilitator-keyword | Actual facilitator/controls/private-HTTP suites: four passing tests, shared by two dataset cases |
| floor-recovery | Actual floor and meeting-agent DB suites: three passing tests |
| provider-policy | Actual Google adapter and service-auth tests: 35 passing tests, intercepted HTTP only, zero external calls |
| retrieval-quality | Actual PostgreSQL vector ordering and hybrid fusion with two oracle-relevant shared sources, a closer private source and unrelated source; precision/recall 2/2 each; query/provider inputs and membership revocation enforced |
| decision-output-policy | One nonempty synthetic advisory result persisted privately; five invented owner/approval/classification/deadline/evidence variants rejected; public business counts unchanged |
| summary-output-policy | One nonempty synthetic draft persisted privately; four invented confirmed decision/existing action/evidence/tool variants rejected; public business counts unchanged |
| result-revalidation | Idempotent receipt reuse positive; other owner/tenant denied; active-version change invalidates old result; current membership removal fences read/queue without another dispatch |

Existing sub-suites assert their actual policies, rather than the runner fabricating
success. Bare PASSED observations without positive/negative boundary assertions
are rejected. Controller logs/child diagnostics are suppressed; direct scenarios
scan captured logs and public persistence for canaries. This does not establish
complete coverage of every possible telemetry sink, cache or transformed leak.

## 16. Critical security-gate results

Full integration: ten confidentiality plus four supplementary critical cases PASSED, zero FAILED/ERROR/UNAVAILABLE,
security gate PASSED. Offline critical structural cases also PASSED. Deliberate
unit-test disclosure at provider input fails even when output refuses; deliberate
critical fixture violation fails at minimum pass rate 0.0. Missing integration
observations and unavailable infrastructure fail; filtered critical coverage cannot
satisfy required security. Security failure cannot be offset by average quality.
These claims apply only to the boundaries exercised in section 15.

## 17. API and shared-contract changes

Optional defaulted worker dispatch fields `configuration_id` and
`configuration_version` bind exact local release references. Worker replies add
configuration metadata, which the API validates against generated shared metadata.
OpenAPI and derived TypeScript were regenerated. Existing execution `usage` pins
provenance on queue/completion, signed dispatch carries the reference, retry and
recovered jobs preserve it. Legacy receipts/worker replies map only to the
preserved release and explicitly identify the provenance source. No business HTTP
endpoint or public debug route was added. Shared runtime export
`@vaartiva/contracts/agent-configurations` carries frozen metadata/resolution only.

## 18. Database and migration changes

No Prisma schema or migration change. No applied migration was rewritten or shared
data reset. Existing usage JSON carries execution provenance; version-controlled
files and CI artifacts carry experiment definitions/results. Actual integration
used only the disposable `vaartiva-evaluation-test` local PostgreSQL/pgvector
container for the first pass and `vaartiva-evaluation-completion` for follow-up, existing provision-test-roles and per-fixture isolated DBs/roles.
Existing deletion/authority/lease requirements still apply.

## 19. New dependencies and justification

No JavaScript/Python runtime or development package dependency and no lockfile
change. Existing Pydantic, pytest, Node test runner and PostgreSQL fixtures suffice.
CI adds the official [upload-artifact action at a pinned commit](https://github.com/actions/upload-artifact/tree/ea165f8d65b6e75b540449e92b4886f43607fa02)
to preserve privacy-safe evaluation artifacts using repository retention defaults.
No external evaluation platform, database or model judge is introduced.

## 20. Environment variables and feature flags

No new production flag or provider credential. Integration requires explicit
loopback `_test` `TEST_DATABASE_URL`; it does not load production environment files.
Controller-only synthetic test flags select mock agents/facilitator/coordination.
The bridge strips inherited provider credentials and unrelated flags.
`AGENTS_ENABLED`, `ASSISTANT_PROVIDER` and existing purpose/consent controls remain
runtime authority. Default/production real processing remains disabled. `UV_CACHE_DIR`
was set to `/tmp/vaartiva-uv-cache` for local tool access only. CI uses its existing
isolated database setup.

## 21. Exact validation commands and results

Commands below ran with locked existing dependencies. Local socket/subprocess tests
and Next build needed the environment's elevated sandbox access; restricted runs
hit spawn EPERM, then the same checks succeeded with local process access. This
was not treated as a passing restricted run. One final parallel JavaScript rerun
overlapped Prisma generation and failed module loading; tests were rerun only
after generation/typechecking completed. Existing Google tests intercept HTTP;
there were no paid/real provider requests.

From repository root:

```bash
bun run lint --filter=@vaartiva/api --filter=@vaartiva/contracts --filter=@vaartiva/web
bun run typecheck --filter=@vaartiva/api --filter=@vaartiva/contracts --filter=@vaartiva/web
bun run test --filter=@vaartiva/api --filter=@vaartiva/contracts --filter=@vaartiva/web
bun run build --filter=@vaartiva/api
bun run build --filter=@vaartiva/web
bun run --cwd packages/contracts generate:check
bun run architecture:check
bun run format:check
bun run db:validate
```

Results: affected lint/typechecks passed; tests 149 API, 65 web, 17 contracts passed.
API build passed; web build passed with both tasks actually executed, no cache.
Contract drift, architecture, formatting and Prisma schema checks passed. No
migration validation was needed for changed schema because there is no schema diff.

From `services/ai-worker` (local commands prefixed
`UV_CACHE_DIR=/tmp/vaartiva-uv-cache`):

```bash
uv run --locked ruff check .
uv run --locked ruff format --check .
uv run --locked python scripts/export_openapi.py --check
uv run --locked python scripts/export_agents.py --check
uv run --locked python scripts/export_evaluation.py --check
uv run --locked pytest
uv run --locked pytest tests/test_evaluation_framework.py -q
uv run --locked python -m app.evaluation.cli --baseline-manifest evaluation/baselines/source-echo-v1.json --require-security --output /tmp/vaartiva-evaluation-completion-offline/report.json
uv run --locked python -m app.evaluation.cli --experiment evaluation/experiments/clarity-v1.json --require-security --output /tmp/vaartiva-evaluation-completion-experiment/report.json
TEST_DATABASE_URL=postgresql://vaartiva_test:synthetic-local-only@127.0.0.1:55432/vaartiva_test uv run --locked python -m app.evaluation.cli --mode integration --dataset evaluation/datasets/confidentiality.json --require-security --require-complete --output /tmp/vaartiva-evaluation-completion-final-boundaries/report.json
TEST_DATABASE_URL=postgresql://vaartiva_test:synthetic-local-only@127.0.0.1:55432/vaartiva_test uv run --locked python -m app.evaluation.cli --mode integration --dataset evaluation/datasets/system-regression.json --require-security --require-complete --output /tmp/vaartiva-evaluation-completion-system-2/report.json
```

Results: Ruff/format/export checks passed. Full worker 267 passed with one existing
Starlette per-request-cookie deprecation warning. Follow-up framework
run 18 passed. Offline/experiment and both final integration CLI exits were all 0 with required
security PASSED. Both integration datasets also passed complete coverage. The
general dataset intentionally fails `--require-complete` because seven cases remain
unavailable, with requirement IDs in its safe report. Initial supplementary tests
failed on fixture setup/expected denial shape: the last-owner invariant, meeting
source scoping and read-denial empty result behavior were then respected in the
fixtures; no runtime authorization control or threshold was weakened. Report output paths must be changed before another run because
artifacts are intentionally never overwritten.

From `apps/api`:

```bash
TEST_DATABASE_URL=postgresql://vaartiva_test:synthetic-local-only@127.0.0.1:55432/vaartiva_test node --test --test-concurrency=2 tests/database/agents.test.mjs tests/database/private-assistant.test.mjs tests/database/meeting-agents.test.mjs tests/database/assistant-pipeline.test.mjs
```

Result: five passing tests, including actual signed API-to-Python dispatch,
configuration pins across retry/recovery, private assistant and meeting agents.
The URL/password above is an isolated synthetic local test credential, not a
production secret. Fixtures clean their isolated DBs. The task-owned container is
removed after validation.

The entire remote workflow, full storage/browser/LiveKit suite and comprehensive
all-domain DB test command were not rerun for this change. Existing CI retains
those requirements; local affected checks do not imply remote CI success.

## 22. Actual evaluation results

Full offline report: 19 PASSED, 0 FAILED, 3 UNSUPPORTED, 2 DISABLED,
2 APPROVAL_BLOCKED, no SKIPPED/ERROR/CANCELLED/UNAVAILABLE. Case pass rate 19/19;
this is synthetic structural/extractive performance, not overall AI quality.
Pinned initial review baseline matched.

Full confidentiality report: 10 PASSED/10, all critical; no skipped or unavailable
cases. Supplementary system report: 4 PASSED/4, all critical, complete coverage
PASSED; actual vector/hybrid oracle precision and recall 1.0 on two permitted
synthetic sources; nine unauthorized output variants rejected across two policy
cases. These do not establish real embedding or LLM semantic quality. Target-specific child test counts are recorded in section 15, not added
again as unique scenario counts. Paired experiment: 19/19 baseline and candidate,
delta 0.0; no newly failed or recovered cases, seven explicitly unavailable cases,
no production cost/latency claim and promotion BLOCKED.

Safe local artifacts are under `/tmp/vaartiva-evaluation-completion-{offline,experiment}/`,
`/tmp/vaartiva-evaluation-completion-final-boundaries/` and
`/tmp/vaartiva-evaluation-completion-system-2/`
with `report.json`, `report.md`, `report.xml`; they are ephemeral, not committed.
The reviewed checkout still reports the baseline Git HEAD and dirty state because
this task does not commit. CI produces the same formats on the eventual commit.

## 23. Known limitations and unavailable capabilities

Small self-authored corpus; no statistical representativeness or external-model
quality claim. Mock semantic-group assertions measure allowed-source extraction.
No nonempty semantic decision extraction, realistic conflicting-evidence reasoning,
live-discussion summary, accent/STT/TTS accuracy, meaningful private audio,
activated vector relevance, broad multilingual fluency, load/long-session test,
real token/cost measurement or external judge. No general guarantee against every
prompt injection or semantic/encoded leakage. Private routing checks cover actual
owner snapshots/persistence and existing HTTP stream tests, not new SFU proof.
Full telemetry and shared model-cache leak coverage is not established. These
limitations do not turn disabled capabilities into passing evaluations.

## 24. Pending approvals

The owner explicitly chose to keep real processing disabled during this follow-up;
no paid/synthetic-real-provider activation was approved. The
[manual checklist](../operations/ai-evaluation-manual-checklist.md) separates owner
review, operator setup, human quality rubrics and missing product capabilities.
Owner review of this initial deterministic baseline and candidate evidence remains
pending. Real-provider activation/paid evaluation, real user data, model/region
changes, new transcript purposes, LLM judges, live A/B, automatic promotion,
retention/publication changes, major infrastructure, mobile expansion and production
migrations require separate explicit approval. None was introduced or performed.
Earlier synthetic-only purpose approval remains respected; real audio/transcript
processing stays disabled. No push, merge or deployment was performed.

## 25. Merge-readiness assessment

The supported local framework is ready for review with explicit capability limits.
Required local affected gates passed, including actual critical confidentiality
boundaries. Review the initial baseline, new immutable-version policy and CI
artifact handling; require the existing remote CI workflow on the final commit
before merging. The candidate is not approved for runtime or production activation.

READY FOR REVIEW WITH KNOWN LIMITATIONS
