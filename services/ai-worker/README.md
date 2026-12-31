# Vaartiva AI Worker

The AI worker is an independent FastAPI service for future, explicitly authorized AI processing.
VRT-017 establishes its Python runtime, configuration, health endpoint, and development checks. It
does not implement models, transcription, retrieval, or meeting actions.

## Responsibilities and trust boundary

The Express business API remains authoritative for identity, tenant and resource authorization,
meeting permissions, consent, and approval of consequential actions. The worker must receive only
the minimum task-scoped context that the API has authorized. It cannot grant itself access, approve
actions, or mutate protected business state.

Service-to-service authentication is not implemented yet. This foundation binds Uvicorn to
`127.0.0.1` by default, has no processing routes, and is suitable for local development only. Do not
expose it to browsers or public networks. It has no database, Redis, LiveKit, or model-provider
connection, and it does not log meeting content.

These boundaries follow the [architecture trust-boundary rules](../../docs/architecture/trust-boundaries.md),
[data-classification policy](../../docs/policies/data-classification.md),
[AI access policy](../../docs/policies/knowledge-and-ai-access.md), and
[consent policy](../../docs/privacy/ai-consent-policy.md). Sensitive source permissions and consent
must be checked by the API before dispatch and preserved by any future derived output.

## Structure

```text
app/config.py          Typed environment settings
app/main.py            FastAPI application factory
app/schemas.py         Explicit response models
app/routes/health.py   Process-level liveness route
tests/                 HTTP and configuration tests
pyproject.toml         Python dependencies and tool configuration
uv.lock                Reproducible Python dependency lock
```

The service is an application, not a published Python package. It has its own `pyproject.toml`,
`uv.lock`, virtual environment, tests, and tool commands. It is not a Bun workspace. Root JavaScript
checks do not validate this service.

## Prerequisites and setup

- Python 3.12.
- uv, the Python project and dependency manager.

From this directory, create or synchronize the local environment from the committed lockfile:

```bash
uv sync --locked
```

uv creates the ignored `.venv` directory. `pyproject.toml` declares runtime dependencies and the
`dev` dependency group; `uv.lock` records the exact resolved dependency graph. Update dependencies
through uv, then commit the resulting lockfile. Do not use pip, Poetry, or a parallel requirements
file for this project.

## Configuration

Copy `.env.example` to `.env` if you want to set the application environment locally:

```bash
cp .env.example .env
```

| Setting         | Default       | Accepted values                     |
| --------------- | ------------- | ----------------------------------- |
| `AI_WORKER_ENV` | `development` | `development`, `test`, `production` |

Process environment variables override values from `.env`. Automated tests disable dotenv loading
and use explicit settings so they do not depend on a developer's environment.

Uvicorn host and port are **server command-line options**, not FastAPI application settings. Local
commands below explicitly use `127.0.0.1:8000`; no `0.0.0.0` public bind or implicit production
network configuration is introduced here.

## Development server

Run the application factory through Uvicorn's factory support with reload enabled:

```bash
uv run --locked uvicorn app.main:create_app \
  --factory \
  --reload \
  --host 127.0.0.1 \
  --port 8000
```

The development docs are available locally at:

- Swagger UI: <http://127.0.0.1:8000/docs>
- ReDoc: <http://127.0.0.1:8000/redoc>
- OpenAPI JSON: <http://127.0.0.1:8000/openapi.json>

Documentation endpoints are disabled in production configuration.

## OpenAPI contract export

`packages/contracts/openapi/ai-worker.json` is generated from the actual FastAPI application factory
and Pydantic response models. From this directory, refresh it or verify it is current without
starting Uvicorn:

```bash
uv run --locked python scripts/export_openapi.py
uv run --locked python scripts/export_openapi.py --check
```

The export uses isolated test settings and does not enable production documentation routes. The
shared contracts package generates its internal TypeScript types from this committed JSON artifact.
The health route declares the stable operation ID `getAiWorkerHealth`; this OpenAPI metadata does
not change its HTTP path, status, or response body.

## Health endpoint

`GET /health` is a public, deterministic process-level liveness check. It does not imply that a
model, database, queue, or other dependency is ready. It returns HTTP 200 and JSON:

```json
{
  "status": "ok",
  "service": "vaartiva-ai-worker"
}
```

The endpoint is listed in the development OpenAPI schema. Unknown routes use FastAPI's standard 404
behavior; unsupported methods use 405. Debug mode is disabled, so unexpected errors do not return
tracebacks or exception details to clients.

## Production-mode local smoke test

Run without development dependencies and without automatic reload:

```bash
AI_WORKER_ENV=production uv run --locked --no-dev \
  uvicorn app.main:create_app \
  --factory \
  --host 127.0.0.1 \
  --port 8000
```

This is a local configuration smoke test, not deployment guidance. The health endpoint remains
available while `/docs`, `/redoc`, and `/openapi.json` return 404.

## Tests and code quality

Run the Python checks from this directory:

```bash
uv run --locked ruff check .
uv run --locked ruff format --check .
uv run --locked pytest
```

Tests use FastAPI `TestClient` and HTTPX without starting Uvicorn or contacting external services.
They cover the response contract, standard HTTP errors, application isolation, settings validation,
development documentation, and production documentation visibility.

## Lifecycle and future integration

There are no startup resources to manage in this foundation, so the app does not define a fake
lifespan. When real model clients or connection pools are introduced, create them in FastAPI's
lifespan context and close them during shutdown. Uvicorn manages the process and termination signals.

Future API-to-worker calls must authenticate the service, bind each request to an authorized task,
validate structured results, apply deadlines and resource limits, and avoid logging raw prompts or
meeting content. Model output is untrusted and can only propose an action; the business API must
reauthorize any action and obtain the required human approval before execution.

## Troubleshooting

- If uv reports a Python version mismatch, install/select Python 3.12 and run `uv sync --locked`
  again.
- If the lockfile and manifest differ, update intentionally with `uv lock`, review `uv.lock`, then
  verify with `uv lock --check` and `uv sync --locked`.
- If port 8000 is occupied, choose another explicit `--port` value for both server and local HTTP
  checks.
- Root Bun/Turbo checks do not run Python linting or tests; run the Python commands above.

## Restricted knowledge ingestion

The authenticated knowledge endpoint runs scanning and deterministic PDF/DOCX/text/
Markdown processing in disposable Linux subprocesses. The worker receives bounded,
API-verified bytes and returns source-mapped results; it holds no storage or business
DB credentials. Enable it only with trusted API public keys and an operational
private ClamAV service. Configuration, resource ceilings, format limitations and
CI's safe EICAR scanner fixture are described in the [knowledge operating contract](../../docs/architecture/knowledge.md).

### Embedding provider boundary

`app/embeddings.py` implements the single disabled-by-default OpenAI adapter.
`/internal/knowledge/embed` requires a body-bound `knowledge:embed` API token and
matching region-bound approved policy version. Configure the endpoint and approval
together using the [provider runbook](../../docs/setup/ai-provider-operations.md#knowledge-embeddings-and-retrieval).
The worker owns provider HTTPS communication,
finite/dimension/order validation and bounded inputs. It owns no durable usage,
consent, authorization, queue or database credentials. Those remain API-owned.
The Python `httpx` dependency moved from development to runtime without upgrading
its locked version. Provider fakes exist only in controlled tests. See the
[knowledge operating contract](../../docs/architecture/knowledge.md) for setup and
privacy/budget gates; no real provider smoke is implied by test success.

## Consent-driven transcription foundation

`app/transcription.py` supervises independent bounded PCM streams behind an
approved-provider protocol. The API grants short leases, resolves speakers and
persists finalized results/gaps; Python has no business database credential.
`TRANSCRIPTION_ENABLED=false` remains the required current deployment state.
Deepgram Nova-3 is the approved initial adapter, restricted to
`wss://api.in.deepgram.com/v1/listen` with multilingual mode and mandatory
`mip_opt_out=true`; diarization is disabled. No redirects, proxy-based regional
fallback or alternate endpoint are allowed. Participant identity comes only from
the API's verified track lease. No production credentials are supplied or needed
for tests. Missing credentials or invalid endpoint configuration fails closed.

The official LiveKit Python SDK and WebSocket client are installed and locked.
Local SFU acceptance exercises selective microphone subscription, PCM format,
final handling and cleanup with synthetic audio. The SDK exposes delivery frames,
not the remote capture wall clock; retrieval exposes the delivery/sample timing
basis and unknown capture uncertainty. SDK diagnostics are sanitized before logging.
Keep production disabled until explicit activation approval and account/region,
retention, native-buffer/load, cancellation and live-provider validation gates pass.

Provider WebSocket reads/writes are bounded. Interim results stay transient;
finalized timestamps/confidence use the existing authenticated capture ingress.
Revocation aborts the socket transport and discards unsent PCM. Controlled recovery
creates a new authorized stream and records gaps, without replay. Authenticated
capabilities expose submitted/confirmed audio milliseconds and estimated cost from
an optional approved contracted micro-USD/minute rate. An unset rate returns unknown,
not zero. Estimates cover submitted audio, not an authoritative provider invoice;
metrics are process-local and existing durable stream intervals retain provenance.

Run deterministic provider/media, callback, service-auth and lifecycle checks from
this directory with `uv run --locked pytest tests/test_transcription*.py`. The
complete API/PostgreSQL/Python scenario, including the concrete adapter's mocked
multilingual/duplicate/confidence results, is part of the API's `db:test` suite and
requires the existing disposable test database. It uses synthetic media/providers,
not a paid account. See [the operating contract](../../docs/architecture/transcription-pipeline.md).

The official SDK acceptance scenario is also in CI. To run it locally, start the
same localhost-only LiveKit fixture from `tests/fixtures/livekit-transcription.yaml`
as the CI workflow, then use:

```sh
PYTHONPATH=.:tests LIVEKIT_TRANSCRIPTION_TEST_URL=ws://127.0.0.1:56380 uv run --locked python tests/transcription_livekit_scenario.py
```

## Explicit public meeting assistant

See [the operating contract](../../docs/architecture/interactive-assistant.md) and
[ADR-0008](../../docs/architecture/adr/ADR-0008-conversational-providers.md).
`assistant:manage` authenticates body-bound dispatch; producer plus an independent
host grant authenticates callbacks. RTC joins without subscriptions/publication.
Per-response API permits authorize microphone publication after separate playback
consent and current audience checks. Text streams through ordered checked snapshots;
TTS failure preserves the approved completed text. AI never subscribes to human audio.

`ASSISTANT_ENABLED=false`, `ASSISTANT_PROVIDER=disabled` and
`ASSISTANT_VOICE_ENABLED=false` are defaults. OpenAI Responses uses the fixed India
origin. Enabled execution requires the same approved deployment revision, configured
project, model and caps on the worker and API. The API reserves budget before dispatch.
Public speech uses India Deepgram Flux under separate synthesis and playback authority.
The OpenAI Speech adapter remains available for staging configuration only. See the
[operator runbook](../../docs/setup/ai-provider-operations.md#india-assistant-activation-and-bounded-acceptance).

Optional barge-in uses speaker metadata from the existing consented transcription
subscriber; the public AI retains no subscription permission. Both API and worker
require `ASSISTANT_BARGE_IN_ENABLED=true`, which defaults to false. An active
capture lease, current consent, exact verified track and requester-owned speaking
turn are required. See the [operating contract](../../docs/architecture/interactive-assistant.md#optional-voice-interruption).

For synthetic local development choose `AI_WORKER_ENV=development`,
`ASSISTANT_PROVIDER=mock`, explicit local API/LiveKit origins and existing service
credentials. Then opt into `ASSISTANT_ENABLED=true` only for that local deployment.
The API still requires a versioned local workspace policy with provider ID
`mock-local` and a host's dispatch. `ASSISTANT_VOICE_ENABLED=true` enables silent
mock audio only; it does not simulate meaningful synthesized speech. Real user
content must not be used in implementation tests. Do not switch production to
`test`/`development` to bypass activation gates.

Run `uv run --locked pytest tests/test_assistant.py tests/test_assistant_openai.py
 tests/test_assistant_service.py` from this directory (on one shell line). API
`db:test` includes the real API/PostgreSQL/Python synthetic text scenario. CI runs
`tests/assistant_livekit_scenario.py` after the existing transcription SFU scenario;
it verifies official-SDK visible presence, microphone audio delivery and cleanup.
Both SFU scenarios passed locally against a checksum-verified LiveKit 1.13.10
release with synthetic PCM. No real meeting content or paid provider was used.

## Foundational specialized agents

Versioned knowledge, advisory decision and summary agents use the existing provider
interface. The API owns authenticated requests, scoped retrieval, durable jobs,
lease fencing, cancellation and private draft persistence. Python verifies body-bound
service tokens, enforces execution limits and validates structured output. No new
queue infrastructure or agent framework is required.

`AGENTS_ENABLED=false` is the default in both runtimes. Local simulations require
`ASSISTANT_PROVIDER=mock`; production and real-provider activation remain blocked.
Results explicitly identify simulations. Transcripts and public agent output remain
disabled. See the [operating contract and implementation report](../../docs/architecture/foundational-agents.md)
for API routes, the bounded job command, source policy, tests and acceptance evidence.

Specialized dispatch optionally binds a versioned recovery checkpoint, ownership
generation, scoped instance and private text destination. This conveys no new
worker authority or provider activation. Recovery remains API-owned and preserves
the original attempt/deadline budget. See the [coordination/recovery contract](../../docs/architecture/multi-agent-coordination.md).

## Synthetic evaluation and offline experiments

The existing orchestrator supports exact model/prompt configuration references.
Only the preserved local runtime release is dispatchable; candidate prompts run
through the offline evaluator. Real providers and LLM judges remain blocked.

```bash
uv run --locked python scripts/export_evaluation.py --check
uv run --locked python -m app.evaluation.cli --baseline-manifest evaluation/baselines/source-echo-v1.json --require-security --output /tmp/vaartiva-evaluation/regression.json
uv run --locked python -m app.evaluation.cli --experiment evaluation/experiments/clarity-v1.json --require-security --output /tmp/vaartiva-evaluation/experiment.json
```

Use fresh output paths; reports never overwrite inputs or previous artifacts.
Integration mode additionally requires the built API and explicitly provisioned
isolated loopback `_test` PostgreSQL database. It executes actual authorization,
provider-context and private recipient assertions rather than the offline context
double. See the [operating guide](../../docs/architecture/ai-evaluation.md) for setup,
metrics, case additions, CI and version rules, and the
[acceptance report](../../docs/architecture/ai-evaluation-report.md) for measured
results and unsupported/disabled/approval-blocked capabilities.

Use `--require-complete` when every case in a dataset must execute and pass. The
general dataset intentionally blocks that stricter gate while seven capabilities
remain unavailable. Reports identify their manual/product requirements. The
supplementary `evaluation/datasets/system-regression.json` runs actual synthetic
vector/hybrid ranking, nonempty output policy and result authority revalidation
in integration mode and requires complete coverage in CI. See the
[manual checklist](../../docs/operations/ai-evaluation-manual-checklist.md) for
owner review, operator setup and human quality criteria. Real processing remains
disabled by the owner's explicit follow-up decision.

## Workspace AI availability

Authenticated assistant/transcription capabilities distinguish configured adapters,
runtime enablement and explicit local synthetic authorization. See the
[workspace governance operating contract](../../docs/architecture/workspace-ai-governance.md).
The local marker requires development and mock; it neither grants participant consent
nor supplies an India assistant approval or Deepgram processing authority.
