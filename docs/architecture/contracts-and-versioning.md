# Contracts, commands, events, and versioning

Vaartiva has separate processes, so their HTTP and event payloads need a reviewed shared contract.
The source of truth is service-owned where appropriate: the Express HTTP contract is authored in
OpenAPI, the FastAPI contract is exported from its actual routes and Pydantic models, and event
payloads are schema-first JSON Schema Draft 2020-12. Generated TypeScript types and shared examples
are checked artifacts, not independent definitions. See the
[contracts workspace guide](../../packages/contracts/README.md) for commands and maintenance steps.

## Implemented HTTP contracts

Today the Express API and FastAPI worker each implement only `GET /health`. Their OpenAPI documents
describe those actual routes and no planned meeting, user, or authentication endpoints. The public
health operations return only fixed service/status literals. They are intentionally unauthenticated
for process liveness monitoring and reveal no protected data; liveness does not imply dependency
readiness.

Express also has shared middleware responses for malformed JSON (`400`), too-large JSON (`413`),
unmatched routes (`404`), and sanitized unexpected errors (`500`). They retain the existing nested
error envelope. These reusable schemas are verified against the middleware with test-local requests
but are not falsely attached to `/health` or represented by a fictional `/unknown` path. FastAPI's
generated OpenAPI stays separate from production docs: `/docs`, `/redoc`, and `/openapi.json` remain
disabled in production.

In HTTP semantics, a query asks for information and should not change business state; a command
requests a state transition and must be authorized and validated by the Express business API. The
current health operations are neither a business query nor a command. There are no implemented
business HTTP queries or commands yet.

## Draft event contracts

The event schemas below are draft definitions only. No code publishes, consumes, queues, retries, or
persists these events today.

| Event type | Expected producer | Minimal payload | Future intended consumer |
| --- | --- | --- | --- |
| `com.vaartiva.meeting.ended.v1` | `urn:vaartiva:business-api` | `meetingId`, `endedAt` | Worker or lifecycle integrations that need a meeting-ended notification, after the API authorizes their scope |
| `com.vaartiva.ai.summary.completed.v1` | `urn:vaartiva:ai-worker` | `meetingId`, `jobId`, `summaryId` | Express, to reconcile a completion against its authorized task and persist/reconcile the result |

The summary event carries identifiers only. It contains no transcript, summary text, private document,
embedding, credential, media token, or approval authority. A completion notification does not grant
access to the summary. Express remains authoritative for identity, resource authorization, tenant
isolation, consent, business transitions, and protected content access.

The envelope is a small CloudEvents 1.0 JSON profile. `id` is a UUID event identity; `type` carries
the event payload version; `source` states the claimed producer; `time` is RFC 3339; and
`datacontenttype` is `application/json`. `subject` and `correlationid` are optional. Correlation IDs
help trace work but are neither unique event identities nor authorization evidence. All event objects
are strict, so consumers cannot silently accept unknown fields.

When transport and processing are implemented, the sender must be authenticated independently of
schema validation. A syntactically valid `source` or resource identifier does not prove producer
identity or ownership. The authorized task/transport context must carry authoritative tenant and
resource scope, and the consumer must verify that scope against business state before acting. No
organization identifier is required in these draft payloads because the ownership model has not been
finalized.

For state changes that must result in reliable event publication, persist the authoritative transition
and an outbox record atomically before a publisher sends the event. The outbox and broker are future
work and are not part of VRT-018. Delivery may be duplicated; future consumers should deduplicate by
stable event `id` and make processing idempotent. These schemas provide no delivery guarantees and
do not claim exactly-once processing.

## Versioning model

These versions describe separate things:

| Version | Meaning | Current value |
| --- | --- | --- |
| OpenAPI version | OpenAPI document format | `3.1.0` |
| HTTP API contract version | The service contract revision in OpenAPI `info.version` | `0.1.0`; paths are not version-prefixed yet |
| CloudEvents `specversion` | CloudEvents context format | `1.0` |
| Event payload version | Version of one event's meaning and data, encoded in `type` | `v1` for both draft types |
| Shared package version | Release version of the private contracts workspace | `0.1.0` |

Renames, type changes, newly required fields, removed fields, and semantic changes can break
consumers. With closed objects, adding even an optional field can break strict consumers, so it is
not automatically backward compatible. For incompatible published changes, provide an explicit
migration or add a new event type/schema version and coordinate producers and consumers before
cutover. Keep `specversion` independent from payload version. Changing OpenAPI formatting version
does not by itself version a route or event.

HTTP ownership and auth rules are documented in the
[trust-boundary architecture](./trust-boundaries.md),
[data-classification policy](../policies/data-classification.md), and
[consent policy](../privacy/ai-consent-policy.md). Schema validation is an input-shape check, never
authentication or authorization.

## Transcription contract revision (VRT-101–105)

The health-only implementation notes above describe the original VRT-018 baseline.
Current service-owned OpenAPI artifacts include implemented business operations.
Business API `info.version` is now **0.2.0**: the existing knowledge consent command
requires an observed `expectedRevision` string, and consent receipts expose
`revision`/`previousDecision`. Deploy the updated web/API/contracts together. Older
HTTP consent clients must first hydrate the latest own-purpose receipt and submit
its revision (`"0"` for no decision); unversioned HTTP decisions return 400. Do not
restore a server-side "read latest and grant" fallback for untrusted requests.
Trusted in-process integrations retain their explicitly reconciled helper. Native
consent UI remains deferred and consumes these platform-independent contracts later.

The transcription v1 JSON Schema describes actual strict HTTP control payloads and
private persisted FINAL/GAP events. It is not a CloudEvents bus integration. The
ledger/current projection are one transactional source; workers poll authoritative
leases and fail closed at expiry, so revocation does not depend on an unimplemented
outbox publisher. API tests assert schema/OpenAPI agreement, and Python fixtures
exercise the same leased authority/final/gap shapes. The two older draft event
schemas remain unchanged. See [the operating contract](./transcription-pipeline.md).
