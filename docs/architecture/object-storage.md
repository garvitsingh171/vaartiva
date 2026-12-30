# Object storage setup and boundaries

## Current state

The Express API has a validated S3-compatible client. MotoServer is an optional local Compose service and CI integration target. Cloudflare R2 Standard is the selected production destination, but no R2 account or bucket is provisioned by this repository. The API manages workspace files, [knowledge](knowledge.md) versions and privacy artifacts. Restricted API jobs mediate scanner and extraction work. The worker receives authorized bytes and has no bucket credentials. The storage client is lazy, so builds, health checks, and ordinary unit tests need no cloud credentials. [ADR-0004](./adr/ADR-0004-object-storage-r2.md) records the decision.

## Configuration contract

Configure the trusted API and the specific API maintenance jobs needing object access. `OBJECT_STORAGE_PROVIDER` is `moto` or `r2`; if any `OBJECT_STORAGE_*` variable is set, provider, endpoint, region, bucket, and credentials are required. When storage is absent, storage-dependent operations remain unavailable. Other API routes can still run. No `AWS_*` variables or default S3 endpoint are used.

| Variable | MotoServer on host | Cloudflare R2 |
|---|---|---|
| `OBJECT_STORAGE_PROVIDER` | `moto` | `r2` |
| `OBJECT_STORAGE_ENDPOINT` | `http://127.0.0.1:9000` | `https://<32-character-account-id>.r2.cloudflarestorage.com` |
| `OBJECT_STORAGE_REGION` | `us-east-1` | `auto` |
| `OBJECT_STORAGE_BUCKET` | `vaartiva-local` | the private production bucket name |
| `OBJECT_STORAGE_ACCESS_KEY_ID` | `test` | R2 S3 access key ID |
| `OBJECT_STORAGE_SECRET_ACCESS_KEY` | `test` | R2 S3 secret access key |
| `OBJECT_STORAGE_FORCE_PATH_STYLE` | `true` (default) | `true` (default) |
| `OBJECT_STORAGE_SIGNED_URL_TTL_SECONDS` | `300` (default) | `300` (default; 1–900 accepted) |

R2 endpoints can also use the supported `.eu`, `.us`, or `.fedramp` jurisdiction suffix before `.r2.cloudflarestorage.com`. Use the exact endpoint shown for the selected bucket/account jurisdiction. The endpoint must be HTTPS and the account S3 API hostname. Production rejects MotoServer. Use secret management for production credentials; do not put them in web or `NEXT_PUBLIC_` variables, Git, logs, or API responses. A Cloudflare API bearer token is distinct from the S3 access key ID and secret access key pair used by the SDK. The account ID identifies the Cloudflare account, the bucket is the object namespace, and the endpoint is the account's S3 API origin.

The SDK uses explicit credentials, path-style addressing, bounded retries and connection/request timeouts. Its optional automatic full-object CRC32 calculation is disabled via `WHEN_REQUIRED` because R2 does not support that upload checksum variant; required checksums and explicit `Content-MD5` remain available. The integration test sends `Content-MD5` for its direct upload. [R2 S3 API compatibility](https://developers.cloudflare.com/r2/api/s3/api/), [AWS SDK checksum controls](https://docs.aws.amazon.com/sdkref/latest/guide/feature-dataintegrity.html).

## Local and CI

1. Start MotoServer with `docker compose up -d object-storage storage-init`. It publishes `127.0.0.1:9000`; the API continues to use port 5000. PostgreSQL has its own existing volume and service.
2. Run `bun run infra:setup` to synchronize ignored local environment files while preserving existing credentials, or supply the same variables to the process. The example contains only Moto dummy credentials.
3. Run `bun run storage:bootstrap` to create the local bucket if absent. Re-running it is safe.
4. Run `bun run storage:test`. This creates unique temporary object keys, verifies PUT/GET/HEAD, signed PUT/GET, deletion, and missing-object behavior, then cleans them up.

For an API running in a container on the same Compose network, use `http://moto:5000` for data operations and `OBJECT_STORAGE_PUBLIC_ENDPOINT=http://localhost:9000` for browser signing. The signing client signs that origin directly; no signed URL is rewritten. The optional public endpoint is loopback-only for Moto and must equal the original S3 API endpoint for R2. Bucket bootstrap configures exact-origin CORS for the web app and blocks public access. The [local guide](../../infra/README.md) owns the complete setup commands. MotoServer is an ephemeral simulator, not durable file storage. CI uses the same image and dummy credentials and does not require Cloudflare secrets.

## Manual Cloudflare setup and verification

1. Sign in to the Cloudflare dashboard, open **R2 Object Storage**, and enable it if the account requires activation.
2. Create a **Standard** storage bucket. Leave public development URLs and anonymous access disabled. Record its exact name and jurisdiction.
3. Create an R2 S3 API token with **Object Read & Write** permission scoped to this bucket. Store the generated S3 access key ID and secret access key in the API deployment's secret manager. Do not use an account-wide administration token.
4. Copy the 32-character account ID and account S3 API endpoint. Set the production variables above, using region `auto`. Keep the bucket name distinct from the account ID and endpoint.
5. If a future browser-direct feature requires it, set a narrow CORS policy on the bucket for the actual deployed web origin and methods/headers it uses. The current API has no such feature, so no CORS rule is required now. For a signed PUT with `Content-Type`, allow `PUT` and `Content-Type`; for browser downloads allow `GET` and, if used, `HEAD`. Add only the exact checksum/metadata headers sent by the client. CORS does not grant access. [R2 CORS documentation](https://developers.cloudflare.com/r2/buckets/cors/).
6. Against a **dedicated test bucket**, set the R2 variables and `OBJECT_STORAGE_ALLOW_R2_SMOKE=1`, then run `bun run storage:smoke:r2`. This intentionally uploads and deletes two small `smoke/` objects and verifies metadata, downloaded bytes, and signed PUT/GET. Never point it at customer data or run it by default in CI. Review bucket usage, Class A/B operations, and billing afterward.

Presigned URLs are temporary bearer credentials for the account S3 API domain; they must be generated after authorization and never logged with query parameters. R2 does not support replacing the signed host with `r2.dev` or a custom domain. A signed PUT does not by itself impose a reliable object-size limit. Before adding file routes, validate identity, workspace/meeting membership and file ownership, issue collision-resistant keys, bound type and size, verify uploaded metadata and actual content, finalize only after verification, and clean rejected or abandoned objects. Persist stable keys, not signed URLs. The proposed policy limits and retention rules are in the product/privacy documents; no arbitrary limit is enforced by this foundation. [R2 presigned URLs](https://developers.cloudflare.com/r2/api/s3/presigned-urls/).

## Migration and rollback

No checked-in configuration or code establishes that a real Amazon S3 bucket or production files exist. Before any real migration, inventory the old bucket and database references from the actual deployment. If objects exist, pause or dual-write new file changes under a reviewed plan, copy keys and metadata to R2, compare counts/sizes/checksums and sample reads, then switch the API configuration after authorization checks and smoke tests. Keep the old bucket read-only until verification and rollback window finish. Rollback changes the endpoint/credentials only if the old bucket still has every key written since cutover; otherwise reconcile new writes first. Account for source transfer charges. Do not delete any external data or credentials as part of this repository change.

## Cost and operational checks

R2 Standard currently lists 10 GB-month storage, 1 million Class A operations, and 10 million Class B operations in its monthly free allowance, with no direct R2 internet egress charge; these are not hard caps. Check current prices before enabling production. Track bytes, operation classes, large downloads, failed/retried writes, and abandoned objects. Alert on forecast over the storage allocation in the [cost budget](../operations/cost-budgets.md). Avoid automatic recording, object polling, and unbounded files. [R2 pricing](https://developers.cloudflare.com/r2/pricing/).

## Private collaboration files

Workspace files reuse this R2/Moto foundation and the existing restricted privacy maintenance
identity. They use authenticated API multipart uploads, conditional immutable object writes, stored-byte
verification, reauthorized attachment downloads, durable cleanup leases and retention holds. There
are no browser presigned file-write grants or permanent download links. Files are not malware-scanned.
See [the lifecycle, configuration and limits](./collaborative-workspace.md#workspace-files-comments-and-mentions-vrt-084).

## Knowledge objects

Knowledge ingestion reuses this client and private bucket. Staging PUT capabilities
are separate from immutable, conditionally written verified snapshots. Only clean,
ready, currently authorized source versions receive short-lived signed GETs.
Existing workspace attachments can be explicitly promoted into this pipeline;
their original attachment permissions and APIs remain separate. The existing smoke
now checks conditional-write support and, for R2, exact-key/signed-length rejection.
See [knowledge storage, revocation limits and cleanup](./knowledge.md).
