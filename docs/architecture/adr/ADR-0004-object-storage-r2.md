# ADR-0004: Object storage provider

- **Status:** Accepted for the storage foundation; production deployment is pending
- **Date:** 2026-12-02

## Context

The repository has no Amazon S3 client, bucket, file metadata table, upload route, or production object data in the checked-in application. Product documents describe future file and recording storage. A small team needs a low-cost private object store that can be exercised locally without cloud credentials.

## Decision

Use Cloudflare R2 Standard as the intended production object store and MotoServer as the local and CI S3 simulator. The Express API owns the S3-compatible client, explicit endpoint and credentials, validation, and eventual access checks. Keep `@aws-sdk/client-s3` and `@aws-sdk/s3-request-presigner`; R2 uses the S3 protocol. No automatic Amazon endpoint or credential-chain fallback is allowed. Do not provision a real bucket from application startup. Keep storage optional until an authorized file feature is implemented.

## Consequences

The same client configuration and operations can target MotoServer or R2. The API must add identity, resource authorization, file constraints, metadata, finalization, and cleanup before issuing user-facing upload or download URLs. The current foundation exposes no file route. Moto tests establish protocol behavior, while a gated smoke test is needed against a dedicated R2 test bucket before production release. LiveKit Egress and AI worker object retrieval are not implemented and require separate compatibility and consent review.

R2's free allowance and zero direct internet egress charges favor early use, but they are billing terms rather than a spending cap. A future provider change would require explicit data copy and verification; S3 API compatibility alone does not migrate objects or policies.
