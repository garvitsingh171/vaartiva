# Approve and activate workspace embeddings

`EMBEDDING_APPROVED_POLICY_VERSION` is an identifier issued by Vaartiva. It comes
from `ai:embedding-policy deploy --apply`, after a recorded operator review. The
OpenAI dashboard supplies the project ID, scoped API key and account terms.

For an India-only workspace, keep embeddings disabled and use keyword retrieval.
OpenAI lists storage and processing separately. The selected
`text-embedding-3-small` has no published India processing entitlement.
Vaartiva currently implements US, EU and Global embedding destinations. Global
does not specify a processing country. A US or EU plan needs an entitled project
for that destination. A Global trial may use the separate
[fictional evaluation profile](provider-account-acceptance.md) with its existing
one-shot approvals. [OpenAI data residency](https://developers.openai.com/api/docs/guides/data-residency)

## 1. Prepare an approved deployment

Use the [normal forward migration workflow](../deployment/production-runbook.md).
The commands in this guide start from the repository root except where noted.

```bash
bun run db:migrate:status
bun run db:migrate:deploy
bun run --cwd apps/api diff:check
```

Use the migration identity on the intended staging or production database.
Expected output after migration is an up-to-date schema and no diff. These
commands modify the database only when explicitly run by the operator.

Inspect the current policy. The development command reads the canonical local
operator connection from `infra/.env`. For production set
`EMBEDDING_OPERATOR_DATABASE_URL` from the secret manager. It must identify
the authorized owner of both embedding configuration and workspace policy tables
and use a non-loopback PostgreSQL endpoint with `sslmode=verify-full`. Keep this
connection outside the API and worker environments.

```bash
(cd apps/api && NODE_ENV=development node --env-file=../../infra/.env \
  scripts/configure-embedding-provider.mjs status --mode local)

NODE_ENV=production bun run --cwd apps/api ai:embedding-policy status --mode production
```

Status returns `AWAITING_DEPLOYMENT_AUTHORIZATION`, `INACTIVE`,
`AWAITING_WORKSPACE_AUTHORIZATION`, or `APPROVED`. It reports the provider model,
region, project ID, available policy version, deadline, spending limits and recent
review fingerprints. Provider access remains `UNVERIFIED` until the separately
approved live trial. A directory or environment file containing a key does not
establish the project's permissions.

For a proposed transfer, obtain an owner-approved record naming all of the following.

- Approved OpenAI project and confirmed endpoint. Record the processor, purpose, destination, allowed data classifications and the workspaces whose owners approved that processing.
- The data handling and retention terms, access, withdrawal and deletion arrangements, and a user-facing disclosure. Under Vaartiva the vector inherits the source lifecycle. Revocation stops processing and retrieval. Source deletion or decision withdrawal uses the existing deletion workflow. Provider deletion and retention follow the reviewed contract.
- An effective tariff and daily and monthly cost ceilings. Pricing and limits use integer micro-USD. Review provider spend notifications and hard-cap availability separately from the app's database reservations. [OpenAI spend limits](https://developers.openai.com/api/docs/guides/spend-limits)
- A future UTC expiry at most 366 days away. A material change requires a new record, version and scoped grant.

Use this exact deployment JSON shape. Substitute the reviewed strings and integers.
The values shown as `null` require recorded amounts. The model and dimension are
pinned by the command.

```json
{
  "region": "<us, eu or global>",
  "projectId": "<approved proj_ identifier>",
  "transferReview": "<recorded transfer reference>",
  "retentionReview": "<recorded retention reference>",
  "notice": "<approved disclosure of at least 40 characters>",
  "expiresAt": "<YYYY-MM-DDTHH:MM:SSZ>",
  "pricingVersion": "<tariff version>",
  "pricingReference": "<tariff evidence reference>",
  "pricingEffectiveAt": "<YYYY-MM-DDTHH:MM:SSZ>",
  "microUsdPerMillionTokens": null,
  "dailyMicroUsd": null,
  "monthlyMicroUsd": null
}
```

References use 3–100 characters from letters, digits, dot, underscore and hyphen.
Use an absolute `DEPLOYMENT_JSON` path with the reviewed values. Select the
correct command wrapper for your deployment. The example below uses production.

```bash
embedding_policy() { NODE_ENV=production bun run --cwd apps/api ai:embedding-policy "$@" --mode production; }
embedding_policy deploy --config "$DEPLOYMENT_JSON" --approval "$DEPLOYMENT_REVIEW"
```

Preview prints a plan hash and the exact provider, destination and limits. It
does writes only with `--apply`. After the deployment owner explicitly approves
the reviewed cross-border scope, apply with the exact preview hash.

```bash
embedding_policy deploy --config "$DEPLOYMENT_JSON" --approval "$DEPLOYMENT_REVIEW" \
  --confirm "$DEPLOYMENT_PLAN_HASH" --authorize-transfer --apply
```

Expected output includes `applied: true`, `policyVersion` and a `worker` object
with the exact three non-secret values. The command preserves the same active
version for a repeated unchanged approval. A new release of the same application
does not require recreating an active approval.

## 2. Grant the precise workspace and configure the runner

Obtain a distinct workspace-owner review of the deployment version, permitted
purposes and workspace budget. Use a separate JSON with this exact shape.

```json
{
  "queriesAllowed": false,
  "dailyMicroUsd": null,
  "monthlyMicroUsd": null
}
```

The value `false` authorizes document embedding only. A workspace that permits
its participants' search text to go to OpenAI sets `true` after reviewing that
separate purpose. Both ceilings must cover one bounded document batch and fit
under the deployment ceilings.

```bash
embedding_policy grant --workspace "$WORKSPACE_ID" --policy "$POLICY_VERSION" \
  --config "$WORKSPACE_JSON" --approval "$WORKSPACE_REVIEW"
embedding_policy grant --workspace "$WORKSPACE_ID" --policy "$POLICY_VERSION" \
  --config "$WORKSPACE_JSON" --approval "$WORKSPACE_REVIEW" \
  --confirm "$WORKSPACE_PLAN_HASH" --authorize-transfer --apply
embedding_policy status --workspace "$WORKSPACE_ID"
```

Set the worker variables from the apply output and the approved scoped key.
Start with the flags off. After authorizing the live scoped rollout, enable
`EMBEDDING_ENABLED=true` in the API, the worker and the full knowledge maintenance
job. The default development Compose `knowledge-ingestion` job intentionally runs
with `--ingestion-only` and embeddings off. Its extraction verification does
not run the embedding queue. Choose the full job explicitly for approved work.

```dotenv
# services/ai-worker/.env or /etc/vaartiva/worker.env
EMBEDDING_ENABLED=false
EMBEDDING_OPENAI_API_KEY=<scoped key for the reviewed project>
EMBEDDING_OPENAI_PROJECT_ID=<copy from worker in apply output>
EMBEDDING_OPENAI_REGION=<copy from worker in apply output>
EMBEDDING_APPROVED_POLICY_VERSION=<copy from worker in apply output>
EMBEDDING_TIMEOUT_SECONDS=20
```

The worker key is secret. Project ID, destination, version and timeout are
configuration. Timeout accepts integers 1–30. The API and knowledge job use
`AI_WORKER_INTERNAL_URL`, `SERVICE_AUTH_KEY_ID` and
`SERVICE_AUTH_PRIVATE_KEY_FILE`. The worker uses matching
`SERVICE_AUTH_PUBLIC_KEYS`. Use a private HTTPS origin in production. API jobs
sign the request body with Ed25519 and the `knowledge:embed` audience capability.
Work remains budgeted and subject to database permissions. [Environment profiles](ai-environment-profiles.md)

## 3. Verify access, processing decisions and closeout

Restart only the intended services to load reviewed configuration. Check the
signature, configuration presence and project/version/region match before
processing any data. Run from the API host/container environment with its
service signing identity.

```bash
bun run --cwd apps/api config:check
bun run --cwd apps/api ai:readiness --embedding-region "$EMBEDDING_REGION" \
  --embedding-project "$EMBEDDING_PROJECT" --embedding-policy "$POLICY_VERSION"
```

Expected output includes no API configuration issues, matching embedding flags,
and `embeddingPolicyBinding: MATCH`. `credentialsConfigured` tests presence.
It does not attest to the provider project's access. Full knowledge readiness
also requires an available scanner and authorized storage. No provider
inference is contacted by this diagnostic.

The current private source owner or organization manager explicitly approves the
exact ready version in **Knowledge → Document processing privacy choices**. Each
person authorizes their query text independently in **Search processing privacy
choices**. An active workspace grant enables the relevant choices. Meeting-only
documents and transcript chunks are outside this external document embedding
path. Guest access grants and keyword search have independent authority.

After separate paid acceptance authorization, use a fictional document and
question in a named test workspace. Run one approved maintenance batch with
`bun run --cwd apps/api knowledge:process --batch=1` under the configured restricted
job identity. Check its processing state and the admin usage page. Verify that a
second workspace, withdrawn approval, expired revision, exhausted budget and
unavailable provider cannot produce semantic results. Keyword results continue
under existing authorization.

For rollback, preview and then apply `revoke-workspace` with explicit
`--workspace`, `--policy` and a distinct `--approval` reference, or
`revoke-deployment` with `--policy` and a distinct `--approval` for the whole
deployment. Append `--confirm "$PREVIEW_HASH" --apply` after reviewing the
preview. Disable the runtime flags or pause jobs for the affected deployment.
Verify status and that no new requests start. A previously dispatched provider
request may finish and can still be billed. Its stale result cannot publish
vectors under the replaced approval. Preserve the migration, cost history and
the applicable source retention and deletion workflow.
