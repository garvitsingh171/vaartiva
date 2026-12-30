# End-to-end verification

Use synthetic identities, text, files and media. [CI](../../.github/workflows/ci.yml) contains the fixture image versions, ports, scoped variables and exact commands. [Release results](../release/production-readiness-report.md) distinguish observed checks from pending acceptance.

## Repeatable gates

1. Use a clean candidate with Bun 1.3.14, Node 22.13 or later, Python 3.12, uv, Chromium and Docker. Install locked dependencies with `bun install --frozen-lockfile`, `uv sync --directory services/ai-worker --locked` and `(cd apps/web && bunx playwright install chromium)`. Set `API_INTERNAL_URL` and `NEXT_PUBLIC_COLLABORATION_URL` to the test service origins before building. Exclude real dotenv files, provider credentials, non-test endpoints and activation flags.
2. Run `TURBO_FORCE=true bun run check`. Inspect Turbo task counts, cache hits, skipped cases and errors. Run `bun run --cwd packages/contracts generate:check`. After the web build run `bun run --cwd apps/web test:experience`. This checks the production client with intercepted responses, browser themes, small screens, keyboard flow, overflow, accessible controls and redirects.
3. Provision an **empty disposable** pgvector PostgreSQL 17 service. Limit `DATABASE_URL`, `MIGRATION_DATABASE_URL` and `TEST_DATABASE_URL` to that loopback database named with a `_test` suffix. Use the CI-only role administrator for setup. The database harness creates unique fixture databases and login roles. Start loopback Moto and CI ClamAV with the repository test signature, set the CI storage variables and `KNOWLEDGE_TEST_SCANNER_PORT`, then run the following from the root. Never aim these commands at shared development or production databases.

```sh
node apps/api/scripts/provision-test-roles.mjs
bun run db:generate
bun run db:validate
bun run db:migrate:deploy
bun run db:migrate:deploy
bun run db:migrate:status
bun run db:diff:check
bun run storage:bootstrap
bun run storage:test
bun run --cwd apps/api build
(cd apps/api && node --test --test-concurrency=4 tests/database/*.test.mjs)
```

4. From `services/ai-worker` with the same isolated test database and Moto variables, run the following in order. Use a private output directory for `RUNNER_TEMP`. Keep the DB-backed evaluations serial on a resource-constrained host. Inspect both security and completion gates. Never convert unavailable cases to passing cases.

```sh
uv run --locked ruff check .
uv run --locked ruff format --check .
uv run --locked pytest -q
uv run --locked python scripts/export_openapi.py --check
uv run --locked python scripts/export_agents.py --check
uv run --locked python scripts/export_evaluation.py --check
uv run --locked python -m app.evaluation.cli --baseline-manifest evaluation/baselines/source-echo-v1.json --require-security --output "$RUNNER_TEMP/baseline.json"
uv run --locked python -m app.evaluation.cli --experiment evaluation/experiments/clarity-v1.json --require-security --output "$RUNNER_TEMP/experiment.json"
uv run --locked python -m app.evaluation.cli --mode integration --dataset evaluation/datasets/system-regression.json --require-security --require-complete --output "$RUNNER_TEMP/system.json"
uv run --locked python -m app.evaluation.cli --mode integration --dataset evaluation/datasets/confidentiality.json --require-security --require-complete --output "$RUNNER_TEMP/confidentiality.json"
```

5. Start the isolated LiveKit server using [the CI fixture](../../services/ai-worker/tests/fixtures/livekit-transcription.yaml) with loopback 56380 and 56381 TCP, 56382 UDP. From the worker directory run the following. The SDK and local SFU transport are real. The input is synthetic and the assistant simulation publishes synthetic audio.

```sh
export LIVEKIT_TRANSCRIPTION_TEST_URL=ws://127.0.0.1:56380
export PYTHONPATH=.:tests
uv run --locked python tests/transcription_livekit_scenario.py
uv run --locked python tests/assistant_livekit_scenario.py
```

6. Start a dedicated local stack using [local setup](../../infra/README.md) only on an isolated installation. Use restricted API logins against its migrated database, a dedicated local Mailpit SMTP sink, local LiveKit, collaboration and a matching web build. Ensure `WEB_APP_URL` and `BETTER_AUTH_URL` match `http://localhost:3000`. The [opt-in meeting script](../../apps/web/tests/local-meeting.node.mjs) creates two accounts, a workspace, guest link, messages and meeting work. Run `VAARTIVA_LOCAL_MEETING=1 node apps/web/tests/local-meeting.node.mjs`. For spare ports, set `VAARTIVA_LOCAL_WEB_PORT` and `VAARTIVA_LOCAL_MAILPIT_PORT` to the loopback HTTP ports and change the public auth origin and internal routing to match. Never use a personal inbox or existing data. Exercise `meetings:cleanup` with the test worker role and verify no orphaned rooms or event timers after shutdown.
7. Run the [container preflight](../deployment/production-runbook.md) and [provider-specific smoke checks](../setup/external-services-setup.md) only within their permitted environments.

## Journey and failure coverage

Coverage spans separate harnesses. No single session proved every external dependency.

| Steps | Positive evidence | Negative checks and expected behavior |
| --- | --- | --- |
| 1–2 | Local browser verifies synthetic email, signs in and creates workspace | Expired sessions, wrong origin, cross-tenant reads and invalid credentials denied |
| 3–6 | Workspace AI, guest, admission, consent and managed deployment DB fixtures plus live local room | Disabled feature, stale consent, late entrant, revoked access and missing approval block processing |
| 7–8 | Transcription pipeline, injected provider, local media, caption reconciliation and browser controls | Unattributed tracks excluded, dropped or duplicate finals handled, caption-only content expires, scanner or speech outages reported separately |
| 9–12 | Public interaction and private conversation tests, worker streaming, synthetic publication and interruption | No response, duplicate dispatch, stale lease, cancellation and human interruption. Check speech ownership recovery independently |
| 13–14 | Upload, private scope, quarantine, extraction, citation, retrieval and deletion fixtures | Bad signature, scanner unavailable, malware, revoked evidence, replaced version, guest and foreign tenant rejected |
| 15–16 | Mock OAuth and encrypted credentials, exact action review, queue claim, provider fixture and receipt | Scope drift, replay, wrong owner, duplicate webhook, expired credentials, throttling and unknown effect. No blind external retry |
| 17–19 | Meeting end, cleanup, decisions, structured agent outputs, publication and retention suites | Private content excluded, unconfirmed actions stay proposals, holds and revocation respected, stale callbacks fail |

For supervised acceptance use a new non-sensitive fixture after each grant. Record release digest, environment, authority reference, observed outcome, errors, aggregate duration, cleanup and cost. Include a denied and successful case per enabled capability. Sample English, Hindi, Hinglish, technical vocabulary, overlapping voices, poor networks, silence, interruption and reconnection. Compare attributed words and timestamps with consented reference material and review speech with human listeners. Follow the [manual evaluation checklist](../operations/ai-evaluation-manual-checklist.md) and [release sampling plan](../operations/release-gates-and-validation.md). Do not retain raw test material beyond its approved purpose.
