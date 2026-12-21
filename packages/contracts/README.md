# Shared contracts

`@vaartiva/contracts` is the private workspace for transport contracts shared by Vaartiva services.
It holds implemented HTTP descriptions, draft event schemas, generated HTTP types, and synthetic
JSON fixtures. It has no application runtime, database, authentication, provider, or infrastructure
dependencies. It is not published to npm.

## Sources of truth

| Contract                  | Owner                                                       | Derived artifacts                                           |
| ------------------------- | ----------------------------------------------------------- | ----------------------------------------------------------- |
| Express business HTTP API | `openapi/business-api.yaml`, authored contract-first        | `src/generated/business-api.ts`                             |
| FastAPI worker HTTP API   | `services/ai-worker/app` FastAPI routes and Pydantic models | `openapi/ai-worker.json`, then `src/generated/ai-worker.ts` |
| Events                    | `events/*.schema.json`, JSON Schema Draft 2020-12           | No duplicate language-specific schemas                      |
| Examples                  | `fixtures/**/*.json` plus `fixtures/manifest.json`          | Consumed directly by JS and Python tests                    |

`GET /health`, verified-account `/me` and workspace operations, organization membership, and restricted guest operations are implemented in the authored OpenAPI document. Registered routes use `sessionCookie`; guest session/admission routes use the independent `guestCookie`. The
worker document is exported from the running application's `app.openapi()` method without starting
Uvicorn. Both health endpoints are intentionally public, process-only checks with no protected data;
their OpenAPI operations explicitly declare an empty security requirement. They do not report
database, queue, media, or AI readiness.

The Express API's generic parse, payload-size, unknown-route, and internal-error response components
are documented with their actual nested `{ "error": { "code", "message" } }` envelope. They are
not attached to `/health` and no placeholder route is documented. The worker's generated document
describes only its actual `/health` route; production still disables its interactive docs and
`/openapi.json` endpoint.

## Package exports

- `@vaartiva/contracts` exports business API types only.
- `@vaartiva/contracts/business-api` exports the generated Express API `paths`, `components`, and
  OpenAPI types.
- `@vaartiva/contracts/internal/ai-worker` exports the internal worker's generated HTTP types. Keep
  this import in service-side code; it is not included by the package root export.

HTTP package exports are type-only; import them with `import type`. The package
root cannot pull internal worker contracts into the browser. Explicit subpath
`@vaartiva/contracts/agent-configurations` exports frozen configuration metadata
and exact local-release pin validation for API dispatch; it contains no provider,
business persistence or prompt contents. Evaluation JSON schemas and synthetic
fixtures are tooling/test artifacts.

Evaluation contracts are generated from the worker's strict Pydantic definitions.
From `services/ai-worker`, run `uv run --locked python scripts/export_evaluation.py`
and then `uv run --locked python scripts/export_evaluation.py --check`. This writes
only `evaluation/{dataset,experiment}.v1.schema.json` and
`src/agent-configurations.json`; it never updates evaluation baselines. Format the
generated JSON with the existing Prettier tool. The check compares semantic JSON
to detect contract drift. See the [evaluation guide](../../docs/architecture/ai-evaluation.md)
for immutable versions and review-baseline policy.

## Generate and verify

From the repository root, regenerate FastAPI's OpenAPI document after changing a worker route or
Pydantic model:

```bash
cd services/ai-worker
uv run --locked python scripts/export_openapi.py
uv run --locked python scripts/export_openapi.py --check
```

The exporter constructs `create_app(Settings(_env_file=None, ai_worker_env="test"))`, calls
`app.openapi()`, and writes sorted, consistently indented JSON. `--check` compares exact bytes and
fails on drift. `openapi/ai-worker.json` is excluded from Prettier because its Python exporter owns
that deterministic representation. The exporter never calls the service over HTTP and does not
make production docs available.

From the repository root, generate or check TypeScript types from both OpenAPI artifacts:

```bash
bun run --cwd packages/contracts generate
bun run --cwd packages/contracts generate:check
```

Generation uses openapi-typescript and Prettier with fixed options. The drift check regenerates in
memory, formats the result, and compares it directly with committed files; it does not overwrite
them. The generated banner marks files as machine-owned. Do not edit those files by hand.

## Validation commands

```bash
bun install --frozen-lockfile
bun run lint --filter=@vaartiva/contracts
bun run typecheck --filter=@vaartiva/contracts
bun run test --filter=@vaartiva/contracts
bun run --cwd packages/contracts generate:check
bun run lint --filter=@vaartiva/api
bun run typecheck --filter=@vaartiva/api
bun run test --filter=@vaartiva/api

cd services/ai-worker
uv sync --locked
uv run --locked python scripts/export_openapi.py --check
uv run --locked ruff check .
uv run --locked ruff format --check .
uv run --locked pytest
```

The Redocly check validates both OpenAPI 3.1 documents and local references without remote schema
fetches. The JavaScript suite uses Ajv's Draft 2020-12 implementation and `ajv-formats`; Python uses
`jsonschema.Draft202012Validator` and `FormatChecker`. Both disable mutation/coercion and read the
same explicit fixture map. The Express suite validates Supertest responses against the authored
schemas. The FastAPI suite validates the actual `TestClient` response against the exported schema
and asserts that the generated document is current.

The Redocly exceptions in `redocly.yaml` remain scoped to reusable generic response components.
`security: []` on each health
operation is intentional and means no authentication is required for that minimal liveness result.
The repository has not selected an API license, so the linter does not invent a license declaration.

## Adding or changing a contract

### Add an HTTP endpoint

Implement the route and its HTTP behavior first or in the same change. Add only that real route to
`openapi/business-api.yaml`, including its status codes, media types, literal/required fields, and
examples. Associate errors only when that operation can return them. Then lint, regenerate types,
typecheck, and add a response conformance test. For a FastAPI endpoint, define the route and Pydantic
response model in `services/ai-worker/app`, export with the script above, and test the generated
response shape with `TestClient`.

### Add an event

Add a new versioned schema with an event-specific payload, fixed event `type`, and accepted `source`.
Compose it with `envelope.schema.json`; keep payloads closed to unexpected properties. Add synthetic
fixtures and entries to `fixtures/manifest.json`, which maps each fixture to its schema and expected
validity. The JavaScript and Python suites then validate the same bytes. Treat the schema as a draft
until a producer and intended consumer are implemented and approved.

### Change an existing schema

Review the compatibility impact before editing. Renames, type changes, added required fields, removed
fields, and changed meaning are potentially breaking. Since these schemas reject unrecognized
properties, even adding an optional field may break a strict consumer. Use an explicit migration or
a new event type such as `.v2` for incompatible published changes. Update fixtures, both language
tests, and documentation in the same change.

## Versioning and drift

- OpenAPI format version: `3.1.0` in each OpenAPI document.
- HTTP contract version: `info.version` (currently `0.1.0`); there is not yet a version prefix in
  the route paths.
- CloudEvents context version: `specversion: "1.0"`.
- Event payload version: part of each event `type`, for example
  `com.vaartiva.meeting.ended.v1`.
- Shared package version: `package.json` version (`0.1.0` today); it versions the package release,
  not the CloudEvents specification or an individual API.

If generated types drift, first export FastAPI's OpenAPI document, then run `generate` and inspect
the resulting source diff. A `generate:check` failure without a source change may indicate a tool
version or formatter change; resolve that deliberately and commit the lockfile with the regenerated
artifacts. Never fix drift by editing generated files manually.

### Transcription v1 and business HTTP 0.2.0

`events/transcription.v1.schema.json` contains strict TrackAuthority/Lease/Event
payloads and shared synthetic fixtures. These are actual HTTP/persisted capture
contracts, not CloudEvents bus delivery. API tests assert exact agreement with the
authored business OpenAPI; Python tests validate and round-trip the same fixtures.
Generated TypeScript includes separate capture and indexing capabilities.

Business HTTP 0.2.0 requires `expectedRevision` on the existing knowledge-consent
command and adds revision/previous-decision receipts. Web/API/contracts deploy
together; old clients must hydrate and submit the observed own-purpose sequence.
Unversioned HTTP grants fail closed. See [the protocol and migration guide](../../docs/architecture/transcription-pipeline.md).

Final capture payloads optionally include bounded provider confidence. Stored
events explicitly expose worker-delivery/sample timing provenance and unknown
original capture-clock uncertainty. Authenticated worker capabilities add submitted
and confirmed audio milliseconds and nullable cost estimates; an unset contracted
rate never implies free processing. Deepgram-specific WebSocket payloads stay in
the concrete Python adapter rather than becoming a second domain event schema.
