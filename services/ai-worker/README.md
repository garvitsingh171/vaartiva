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
matching approved policy version. The worker owns provider HTTPS communication,
finite/dimension/order validation and bounded inputs. It owns no durable usage,
consent, authorization, queue or database credentials. Those remain API-owned.
The Python `httpx` dependency moved from development to runtime without upgrading
its locked version. Provider fakes exist only in controlled tests. See the
[knowledge operating contract](../../docs/architecture/knowledge.md) for setup and
privacy/budget gates; no real provider smoke is implied by test success.
