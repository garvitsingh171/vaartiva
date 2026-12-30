# Production deployment and recovery

**Release is on hold.** This is a supervised procedure for an approved release. Follow the [release gates](../RELEASE_GATES.md), [operations policy](../operations/README.md), [external setup](../setup/external-services-setup.md) and [evidence report](../release/production-readiness-report.md). No deployment is triggered by CI or this document.

## Prepare immutable artifacts

1. Freeze and review the complete change set including generated contracts, migrations and any untracked implementation files. Run the [verification sequence](../testing/end-to-end-verification.md) on the exact candidate. Archive commit, lockfile hashes, CI results, SBOM, vulnerability review, image digests, prior working digests and rollback compatibility. The CI build job uses example origins. Never promote that web build to a real domain.
2. Build on the target architecture with secure origins reachable from the running containers. No production credentials belong in build arguments. From the repository root use the following for the single-host release layout, replacing both origins.

```sh
for target in api collaboration web
do
  docker build --target "$target" -f infra/docker/node.Dockerfile \
    --build-arg API_INTERNAL_URL=https://api.internal.example.org \
    --build-arg NEXT_PUBLIC_COLLABORATION_URL=wss://notes.example.org \
    -t "vaartiva-$target:release" . || exit 1
done
docker build --target production -f infra/docker/ai-worker.Dockerfile -t vaartiva-worker:release .
docker compose -f infra/compose.production.yaml --profile jobs config --quiet --no-env-resolution
```

3. The [single-host Compose definition](../../infra/compose.production.yaml) uses locally loaded release tags and refuses automatic pulls. Resolve them to the reviewed digests before use. Use a dedicated host, never the development Compose project. Provide external PostgreSQL, object storage, SMTP, LiveKit, scanner, scheduler, TLS and monitoring. This layout provides no automatic HA. Memory, CPU, PID and stop limits are initial guardrails. Measure under expected concurrency and adjust before admission.

## Configure and protect

- Provision the [runtime variables](../setup/environment-variables.md) in access-controlled raw `KEY=value` files under `/etc/vaartiva/` on the designated host. Use `api.env` for business and auth, `collaboration.env` for API grant verification, `worker.env` for worker settings, `knowledge.env` for restricted privacy login, storage, processing limits and service signing, `media-cleanup.env` for the media worker login and LiveKit, and `activity.env` for the privacy login. No shell quoting in raw files. Prefer equivalent orchestrator secrets with audited access. Host Docker administrators can inspect runtime environments.
- Mount `api-private.pem` readable only by the API and authenticated job UID at `/run/secrets/api-signing-key`. Mount `api-public.pem` for the worker UID 10001 at `/run/secrets/api-verification-key`. Set `SERVICE_AUTH_PRIVATE_KEY_FILE` and `SERVICE_AUTH_PUBLIC_KEYS` accordingly. Verify actual mount permissions. Keep migration, deployment approval and privacy credentials separate. Validate the resolved deployment with `docker compose -f infra/compose.production.yaml --profile jobs config --quiet`.
- Bind the host TLS proxy to the approved public origin. Route web to loopback 3000. Preserve original Host, Origin, cookies, forwarded scheme and upgrade headers, remove spoofable proxy headers, disable buffering/caching/compression on event streams, allow at least 21 MiB of framed upload, and use idle limits longer than the stream heartbeat. Scrub authorization, cookies, query strings, tokens and payloads from logs. Enforce request and connection limits. Stream test responses through the actual proxy.
- Route public WSS upgrades for collaboration to 1234. Keep `/internal/notes-command` private. Route 5000 and 8000 through private TLS names reachable from service containers. Loopback inside a container refers to that container. Do not expose database, worker, scanner, control, operator or raw API paths publicly. Only separately approved webhook paths may bypass the web proxy. Give worker egress solely to required destinations. Verify API ↔ collaboration and API ↔ worker trust in both directions.
- Configure approved media signaling, RTC UDP ranges, TCP fallback and TURN/TLS using [LiveKit networking](https://docs.livekit.io/transport/self-hosting/ports-firewall/). Test corporate NAT, restricted UDP and cross-device audio. Use a single collaboration authority for each document and stable routing for in-memory subscriptions and media jobs. Prove cross-replica fan-out, lease recovery and capacity before scaling.

### Trusted auth ingress

When all users share a proxy the default peer-based Better Auth limits apply to everyone together. For a dedicated TLS reverse proxy serving the same public web origin, route `/api/auth/*` directly to the private API upstream. Require a network policy that makes the proxy the exclusive peer. Configure `AUTH_TRUSTED_PROXY_IP` on the API with that single stable peer IP as seen by Express. Do not use a wildcard, CIDR, shared container network gateway, untrusted intermediate or pass-through Next.js server.

On that proxy **replace** `X-Vaartiva-Client-IP` with the actual socket client IP on every auth request. Strip any client-supplied value. For a direct Nginx edge this is `proxy_set_header X-Vaartiva-Client-IP $remote_addr` in the auth location. If a CDN sits in front, first establish a separate validated client-address trust chain at the edge. Keep the setting absent unless the entire path is controlled. A mismatched peer, missing IP or list returns 403 when enabled. Test two distinct client networks, an injected header, repeated requests and expected 429 behavior before accepting traffic. The default direct-peer mode ignores supplied IP headers.

## Migrate and start

1. Approve maintenance window, backup and recovery point. Quiesce writes when required. Rehearse the exact pending migrations on a separate restored database. Check extension versions, available disk, long transactions, lock impact, role memberships and schema ownership. Preserve existing retention, consent, grant and audit data.
2. Provision the non-login groups before migrations. With approved owner credentials injected only into a one-off API image, inspect `bun run migrate:status`. Review any pending SQL. Only after explicit target approval run `bun run migrate:deploy` once, then `bun run migrate:status` and `bun run diff:check`. The root equivalents use `db:` prefixes. Never reset, edit migration history, use development migration tooling, or give the API an owner login.
3. Preflight with `docker compose -f infra/compose.production.yaml run --rm --no-deps api bun run config:check` and the equivalent `run --rm --no-deps ai-worker /app/.venv/bin/python -m app.check_config`. Check signing key identity, scanner definitions, quota, system clocks and certificate chains. Leave unapproved features disabled.
4. On an authorized host start `docker compose -f infra/compose.production.yaml up -d --wait`. Check API `/health` for liveness, `/ready` for both database connections, worker `/health`, collaboration TCP availability and web home. An HTTP readiness timeout returns 503. It cannot validate optional dependencies. Exercise signed read, scanner, collaboration update, storage and media checks independently.
5. Run an internal synthetic smoke journey, verify no stale browser bundle or unexpected provider egress, then canary with authorized participants. Confirm rollback thresholds and on-call coverage before increasing traffic.

## Schedule bounded work

Use an external scheduler with an execution deadline, no overlapping runs for a single job, jitter, alerting and restricted credentials. Record last start, completion, eligible work age, claims, retries, terminal outcomes and maintenance lag. Decide interval from the relevant retention and delivery obligations. Start with small batches and increase only after measuring database and worker capacity. Check scripts in [API package](../../apps/api/package.json).

| Job | Invocation and checks |
| --- | --- |
| Knowledge | `docker compose -f infra/compose.production.yaml run --rm --no-deps knowledge` runs full `knowledge:process --batch=10`. This also handles projections, reconciliation, publication, cleanup and approved embeddings. Alert on `knowledge.ingestion.paused` even if unrelated maintenance completes. `--ingestion-only --watch` is local development only. |
| Activity and media | Same command with `activity` or `media-cleanup`. Verify deliveries, completed room removal and no expired leases. Investigate failed room state before `bun run meetings:cleanup --retry-failed=<session-uuid>`. |
| Files and privacy | With separate restricted job credentials run `files:cleanup --batch=10`, and approved `privacy:exports:process`, `privacy:deletions:process` and `privacy:retention` according to the matching policy versions. Check holds, receipt lifetime, failed object cleanup and propagation to derived evidence. Never enable deletion merely for a health check. |
| Restricted capabilities | `agents:process`, `actions:process`, `connectors:process` and `connectors:cleanup` are independent API commands. Keep blocked production paths off. Reconcile unknown external effects before retry. |

Do not start the jobs profile as a group. One-off jobs can mutate data. A paused or unavailable scanner should prevent content claims. Investigate quarantined files by scope, version, lease, failure category, storage object, size limit and scan status. Never manually mark a version ready.

## Observe, roll back and recover

- Use [SLOs](../operations/service-level-objectives.md), [budget policy](../operations/cost-budgets.md) and [incident policy](../operations/error-budget-and-incident-policy.md). Alert on readiness failures, 5xx/429 spikes, authorization anomalies, callback denial, high pool wait, expired leases, quarantine age, signature staleness, RTC loss, provider rejection, capture gaps, missing heartbeats, spend anomalies and retention lag. Log event name, opaque correlation ID, timing, attempts and safe class. Keep content and credentials out of metrics. Verify logging under failure.
- On disclosure, cost or authorization risk, stop affected dispatch and ingress, terminate relevant sessions, revoke compromised access, preserve restricted audit evidence and escalate to the designated incident owner. Reconcile already transmitted bytes and external actions. A configuration change cannot retract delivered data.
- Drain new requests and jobs. Wait for approved work or cancellation, checkpoint collaboration, stop the worker and collaboration before the API where possible. Send SIGTERM and check process exit, remaining leases and queued retries. Use the previous signed images only if schema-compatible. Otherwise keep traffic closed and apply a reviewed forward fix. Never automatically reverse a migration or replay external creates.
- Encrypt point-in-time database backups, private object inventories and versions, and separately protected recovery keys. Maintain tested recovery objectives and jurisdictional retention. Restore to a **new isolated target** with egress disabled. Verify migrations, RLS, grants, object checksums, document versions, holds, deletion tombstones and audit continuity. Reconcile deletions since the snapshot before permitting reads. Invalidate stale sessions and replay-safe jobs, reconcile unknown effects and run smoke tests. Require owner sign-off before cutover. Record observed recovery time and data loss. No production restoration drill has been performed here.
