# Environment variables and validation

The [existing variable reference](../../infra/ENVIRONMENT.md) remains the inventory for local files, precedence, defaults, units and bounds. Use the [external setup guide](external-services-setup.md) for account issuance, permissions, billing and smoke tests. The following deployment mapping supplements that inventory. Environment templates are development examples. Supply production settings from an access-controlled secret manager. Use separate credentials per environment, role and purpose. Keep raw environment files outside the repository and Docker context.

| Template and owner | Required | Conditional and validation |
| --- | --- | --- |
| [Web](../../apps/web/.env.example) | `API_INTERNAL_URL` for same-origin rewrites, `NEXT_PUBLIC_COLLABORATION_URL` for notes and canvas | The release image validates exact HTTPS and WSS origins at build. Rebuild on change. Only the latter belongs in browser code. |
| [Business API](../../apps/api/.env.example) | `NODE_ENV=production`, `HOST`, `PORT`, restricted `DATABASE_URL` and `AUTH_DATABASE_URL`, `WEB_APP_URL=BETTER_AUTH_URL` as identical HTTPS origins, `BETTER_AUTH_SECRET`, `COLLABORATION_GRANT_SECRET`, SMTP host, port, secure flag, sender and production user/password | Use independent random secrets of at least 32 bytes. Flags use lowercase true or false. Set `COLLABORATION_CONTROL_URL` to private HTTPS for recovery. Optional Google sign-in requires the pair. LiveKit, storage, transcript keys and pricing are complete groups. |
| [Collaboration](../../services/collaboration/.env.example) | `NODE_ENV=production`, `COLLABORATION_API_URL` private HTTPS origin and matching `COLLABORATION_GRANT_SECRET` | Host and port default to loopback and 1234 outside Docker. Never provision `COLLABORATION_DEV_TOKEN` in production. |
| [Python worker](../../services/ai-worker/.env.example) | `AI_WORKER_ENV=production`, `SERVICE_AUTH_PUBLIC_KEYS` as a JSON map of key IDs to mounted Ed25519 public PEM paths | No database or connector secrets. Processing requires corresponding switches, scanner or provider settings and authorized callback origins. Review [Settings](../../services/ai-worker/app/config.py) for timing, streams, meeting and output limits. |
| [Infrastructure](../../infra/.env.example) and API CLI | `MIGRATION_DATABASE_URL` for migration operator only. `TEST_DATABASE_URL` must be isolated loopback ending in `_test` | `PRIVACY_DATABASE_URL` only for restricted maintenance. `MEETING_WORKER_DATABASE_URL` only for media cleanup. `DEEPGRAM_OPERATOR_DATABASE_URL` only for a separately approved production operator. Avoid exposing these to HTTP services. |

`AUTH_TRUSTED_PROXY_IP` is an optional API-only setting for a dedicated, private, header-overwriting auth proxy. Omit by default. It accepts a single specific IP address. Follow the [trusted ingress procedure](../deployment/production-runbook.md#trusted-auth-ingress) before enabling it. No account or billing is required.

## Feature dependencies

- API calls into the worker require `AI_WORKER_INTERNAL_URL`, `SERVICE_AUTH_KEY_ID` (1–64 ASCII letters, digits, dot, underscore or dash) and `SERVICE_AUTH_PRIVATE_KEY_FILE` (Ed25519 PKCS#8). Use private HTTPS in production. Deploy verification keys first when rotating. Keep overlap through token expiry and drain.
- LiveKit requires `LIVEKIT_URL`, `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET`, `LIVEKIT_DEPLOYMENT_MODE`. Set `LIVEKIT_INTERNAL_URL` for a separate reachable media/control route. Use WSS for both in production. Token lifetime is 60–600 seconds. Match the worker's media origin. For transcription, follow the [exact operator guide](../architecture/managed-transcription.md). Pair `TRANSCRIPT_PRODUCER_KEY` and API-only `TRANSCRIPT_GRANT_SECRET`. Both must be distinct and at least 32 bytes.
- [API storage validation](../../apps/api/src/config/object-storage.ts) requires the complete provider, endpoint, region, bucket and access pair when configured. Production refuses Moto. Align `KNOWLEDGE_MAX_BYTES` across API, scanner and worker. The default is 10 MiB and the upper bound is 20 MiB. Preserve multipart overhead at the proxy.
- `EMBEDDING_ENABLED` on both sides requires worker `EMBEDDING_OPENAI_API_KEY`, `EMBEDDING_OPENAI_REGION` and an exact `EMBEDDING_APPROVED_POLICY_VERSION` with the [matching region prefix](ai-provider-operations.md#configuration-and-ownership), plus database grants and limits. Use `EMBEDDING_OPENAI_PROJECT_ID` and the exact policy version returned by the [embedding approval command](embedding-activation.md). See [AI environment profiles](ai-environment-profiles.md) for the file-by-file configuration. For assistant pricing set all four `ASSISTANT_PRICE_*` and input/output tariff fields as named in the API example or omit all. Unpriced usage is unknown.
- Keep local synthetic authorization, production connector flags, agents and conversational processing disabled in release environments. Never fabricate an approval version. See [provider matrix](../architecture/provider-integration-matrix.md). Redis has no required app variable.

## Offline preflight

Run from a clean checkout with the intended environment injected. Local commands can read service dotenv files. Use isolated release containers for staging checks.

```sh
bun run --cwd apps/api config:check
(cd services/ai-worker && uv run --locked python -m app.check_config)
docker compose -f infra/compose.production.yaml --profile jobs config --quiet --no-env-resolution
```

The first two commands emit a redacted event and return nonzero on invalid settings. The API checks the enabled processing groups and signing key where required. The worker loads public keys and constructs the configured runtime without starting the listener. Containers use `bun run config:check` and `/app/.venv/bin/python -m app.check_config`. The Compose shape check skips external env files. On the provisioned host repeat with `config --quiet`. Never print resolved config in CI.

Static checks do not prove provider access, account credit, current grants, worker reachability, database roles or scanner freshness. The API verifies both logins on startup. Probe `/ready` and run a restricted job before enabling traffic. Correct one parser group and rerun to reveal subsequent issues.
