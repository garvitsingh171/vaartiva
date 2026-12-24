# Secure connector SDK and action approvals — VRT-135–139

The following describes the original foundation. [VRT-140–144 action execution](./action-execution.md) extends it with approval-gated registered handlers, GitHub App and Calendar adapters; synthetic notes remain proposal-only.

## Ownership and discovery

The Express API owns connector registration, authorization, encrypted persistence,
OAuth lifecycle, immutable actions and decisions. Web uses shared HTTP/SDK types;
the Python worker continues its existing bounded advisory processing and receives
no connector credentials. No package, service, database or queue was introduced.

Discovery covered root/web AGENTS, runtime READMEs and manifests, architecture
index, ADR-0003, proposed ADR-0005, foundational agents, coordination report,
authorization/RLS, service authentication, dependency rules, product scope,
retention/deletion and web-first guidance. Actual Better Auth, Google sign-in,
policy/context/audit, agent registry/orchestrator/execution, private assistant,
Prisma schema/migrations, export processor, workspace settings and existing test
fixtures were inspected. Installed Next.js client-boundary guidance was read.
README/worker README still contain older foundation-only descriptions; actual
fenced processing was reused. ADRs were not rewritten. ADR-0003 changes only
ADR-0002's package location. Native UI remains deferred under ADR-0001; ADR-0005
remains proposed.

## Registry and agent boundary

```mermaid
flowchart LR
  User --> Auth[Better Auth / API policy / RLS]
  Auth --> Connections[Private workspace-scoped connection]
  Connections --> Vault[API-only encrypted credential]
  Agent[Existing advisory agent] --> Result[Validated private result]
  Result --> Selection[Human selects registered action candidate]
  Selection --> Registry[Connector capability and purpose checks]
  Connections --> Registry
  Registry --> Snapshot[Immutable action and digest]
  Snapshot --> Review[Universal owner review]
  Review --> Decision[Authoritative decision and audit]
  Decision --> Boundary[Fresh readiness check for future executor]
```

`ConnectorDefinition` and `ConnectorCapability` are versioned, protocol-independent
contracts in the types-only `@vaartiva/contracts/connectors` export. Definitions
contain metadata, supported ownership/authentication, closed input/output schemas,
required scopes, purpose, agent capability, side effect, risk, approval and execution
mode. They contain no credentials or user-controlled executable code.

The API code registry accepts synchronous schemas only and rejects duplicates, unknown IDs, unsupported versions,
disabled definitions and invalid schemas. Ajv validates without coercion and
returns no provider-supplied error details. Definitions are defensively copied.
Non-read capabilities must require owner approval and be proposal-only. Read
capabilities have a separate read-only invocation boundary. Input is limited to
16,384 UTF-8 bytes; unknown fields fail closed.

The reference `synthetic-notes@1.0.0` exposes `notes.read` and `notes.draft`.
The latter represents proposed creation of a synthetic note and is classified
consequential. There is no external executor. `notes.read` intersects the existing
`knowledge_retrieval`/`knowledge` permission; note proposals intersect existing
`structured_analysis`/`decision_analysis`. These mappings apply to the synthetic
fixture and do not authorize real provider writes.

The private assistant exposes a completed execution reference. The user selects
an existing validated decision candidate and an owned connection. The API resolves
identity, definition version, purpose and source authorization from that execution,
then constructs `{title, body}` from the stored candidate. The browser cannot
replace its payload, agent, scopes or approval policy. Delegated/read-only
representatives cannot propose connector actions. No new Python orchestrator or
unrestricted worker credential endpoint exists.

MCP is not required for this implementation. Future REST, official-SDK or approved
MCP adapters must register pinned schemas and capabilities through these same
boundaries. Dynamic imports, server discovery, arbitrary URLs and automatic tool
installation are unsupported. Discovery of a tool never grants authority.

## Synthetic authorization-code flow

```mermaid
sequenceDiagram
  participant U as User / web
  participant A as Trusted API
  participant P as Synthetic provider adapter
  participant D as PostgreSQL
  U->>A: Initiate owned connection
  A->>D: Persist state hash, session/provider binding, encrypted verifier and S256 challenge
  A-->>U: Synthetic permission confirmation
  U->>A: Allow fixture authorization
  A->>D: Bind one random authorization code hash to this attempt
  A-->>U: One-use synthetic code
  U->>A: Callback code and state
  A->>D: Atomically consume unexpired session-bound attempt and erase secrets
  A->>P: Server-side code + verifier exchange under deadline
  P-->>A: Synthetic credentials and actual granted scopes
  A->>D: Persist encrypted credential and connected metadata with audit
  A-->>U: Safe connection view
```

This is a deterministic synthetic provider. Its registered redirect identifier is
`https://synthetic.invalid/vaartiva/callback`; no request is sent there. There is no
real external account, OAuth application, provider endpoint or redirect navigation.
The browser uses same-origin POSTs for grant and callback; tokens and the PKCE
verifier remain server-only. Codes/state are transient, never logged or persisted
in browser storage. State and codes have 256 random bits and are hashed in storage.
An attempt expires in five minutes and binds user, session, workspace, connector,
version and exact redirect identifier. Codes cannot be granted twice or exchanged
for a different attempt. Consuming an attempt clears its encrypted verifier and
code hash, including on denial. Exchange failures cannot replay the consumed code.

The reference adapter validates code identity, S256 challenge, redirect and granted
scopes. Partial or escalated scopes and invalid credentials fail closed. Provider
operations have a five-second deadline and cancellation signal, sanitized errors
and no automatic retry loop. Token exchange and refresh run outside database
locks. A connection is inserted only after exchange, validation, encryption and a
fresh authorized transaction succeed. A callback failure never marks it connected.

Google sign-in is unchanged and conveys no integration scopes. A future real
provider needs approved registration/configuration, a pinned adapter, allowlisted
HTTPS endpoints, exact redirect URI and actual provider interoperability tests.
No arbitrary endpoint supplied by a user/model is accepted. The PKCE and OAuth
security references used are [RFC 7636](https://www.rfc-editor.org/rfc/rfc7636) and
[RFC 9700](https://www.rfc-editor.org/rfc/rfc9700).

## Connection and credential lifecycle

Connections are user-owned within a workspace. An organization workspace does not
make a connection organization-shared. Active membership, verified active session,
API policy and owner-scoped RLS are independently required. Granted provider scopes
never replace agent permission or human approval. Metadata views explicitly omit
sealed credential data and expose available capabilities/expiry separately.

Connection state transitions are connected → reauthorization required/revoked;
reauthorization required → revoked. Revoked connections cannot reactivate. A fresh
connection is required for reconnect. Access-token expiry is independent of local
revocation; expired access can refresh when eligible. Workspace locks coordinate
mutations with local revocation and conditional updates fence stale provider work.
Connector transactions explicitly pin UTC because Prisma timestamp parameters
otherwise inherit the database session timezone; this was exercised against a
non-UTC local PostgreSQL configuration.

`CredentialStore` uses Node's AES-256-GCM with a 32-byte key, random 12-byte nonce,
16-byte tag, format version and key ID. AAD binds workspace, owner, connection,
connector, credential version and purpose. Master keys stay outside PostgreSQL.
Decryption failures have a single sanitized error and do not erase ciphertext.
No credentials enter model context, checkpoints, public APIs, logs or proposal bodies.

Refresh uses a 30-second persisted lease. A concurrent caller receives a bounded
conflict. Provider work runs outside the transaction, then CAS checks status,
lease deadline/token, credential version and authorization revision before storing
new encrypted material. A stale result cannot overwrite revoked/replaced data.
Omitted refresh tokens preserve the old token; rotated refresh tokens replace it.
Scope changes require reauthorization. Transient failures clear the matching lease;
permanent authorization failure moves the connection to reauthorization required.
There are no unbounded retries. A later request can recover an expired lease.

Local revocation commits before attempting provider revocation: it erases sealed
credentials, increments authorization revision, clears refresh ownership and
invalidates/audits pending proposals. Synthetic provider confirmation/failure is
reported separately. Provider failure cannot restore local access. Account closure
and membership loss also erase credentials. Physical user/workspace deletion
cascades the rows; source/execution deletion cascades proposal content through a
scope-bound execution foreign key. Existing private-conversation deletion removes
its execution and therefore its proposals. Minimal existing access audits remain.

### Local key management and rotation

Required opt-in is `CONNECTORS_ENABLED=true`, non-production `NODE_ENV`, and either:

- `CONNECTOR_CREDENTIAL_KEY`: separate random 32-byte key as 64 lowercase hex characters;
- `CONNECTOR_CREDENTIAL_ACTIVE_KEY_ID` plus `CONNECTOR_CREDENTIAL_KEYS`: a JSON object
  mapping up to eight key IDs to 64-character lowercase hex keys.

The key ring takes precedence when configured; incomplete or invalid configuration
fails closed. `rotateConnectionCredential` authorizes the owner, rejects active
refresh leases, decrypts using the recorded key ID and reseals using the active key
with a new credential version and audit. Tests rotate records, read retained old
keys, and verify missing-key failure. Do not remove old keys while credentials or
approved backup recovery still need them. Rotation has no plaintext files or logs.
No production key generation/rotation occurred. Production connector activation is
refused: production key sourcing/KMS and real-provider activation need explicit
owner approval and their own operational validation.

Consumed/expired authorization attempts are operational secrets, not durable user
content. `bun run --cwd apps/api connectors:cleanup` uses the existing restricted
privacy identity and deletes at most 1,000 eligible attempts. The account export
processor invokes a leased privacy function and adds `integration-connections.json`
containing own current connection metadata only; it excludes sealed credentials,
authorization transactions and source-derived proposal bodies. No retention
schedule for business content was invented or changed.

## Immutable proposal and digest

The version-1 envelope binds proposal/schema identity, workspace/requester,
connection/provider account/authorization revision, connector/capability/agent
versions, exact source execution, purpose, approval, side effect, risk, scopes,
private audience, payload, creation time and deadline. The canonical envelope is
bounded to 20,000 UTF-8 bytes. Default eligibility is ten minutes; trusted callers
may shorten it, never extend beyond that bound. This is an authorization deadline,
not a retention duration.

Canonical JSON supports plain objects sorted by UTF-16 keys, arrays in original
order, well-formed Unicode strings with JSON escaping and no normalization, null,
booleans and finite safe integers. Negative zero becomes zero. Absent fields differ
from null. Dates are server-generated ISO UTC strings. Fractions, non-finite or
unsafe numbers, undefined, non-JSON objects, sparse arrays and depth above 32 fail.
This deliberately bounded subset does not claim arbitrary RFC 8785 number support.
Only the API hashes/verifies actions; Python does not need a parallel canonicalizer.

Digest format is `sha256:v1:<lowercase hex>` over UTF-8 bytes of
`vaartiva.action-proposal.v1`, one zero byte, then canonical envelope bytes. This
uses Node's SHA-256 and does not implement cryptographic primitives. Hashing does
not replace authorization or trusted persistence.

Column grants and database triggers prevent snapshot changes and terminal-decision
rewrites; inserts must start pending. Workspace/owner/connection/execution foreign
keys and envelope-scope checks bind persisted identity. A material edit requires a
new proposal and approval; reusing an idempotency ID with different content fails.
Database administrators retain their normal administrative powers.

## Owner review and future execution boundary

Pending → approved, rejected, expired or invalidated. Approval attempts, decisions,
digest mismatches, expiry, invalidation, connection lifecycle and rotation use the
existing append-only access audit. Denied HTTP operations add generic own-account
`authorization.denied` security events without exposing inaccessible IDs or content.

The decision binds the exact digest and revalidates owner, agent/version/purpose,
capability/approval/risk/scopes, connection revision/account, source permissions,
meeting authority, keyword consent and conversation lifecycle. The final conditional
SQL update rechecks current execution/connection predicates in its statement
snapshot. Concurrent approval/rejection yields one terminal decision. Protected
status/time plus immutable digest and append-only actor audit form the authoritative
approval record. No separate parallel approval mechanism is introduced.

`validateApprovedProposal` checks current eligibility and approval audit evidence
for a future trusted executor. Its result is never a durable execution grant.
Every proposal response says `executed: false`; no executor, external mutation,
public activity publication or automatic consequential action exists here. A future
executor must revalidate at actual execution and provide its own lease/idempotency
and outcome receipt. PostgreSQL statement-snapshot semantics remain the defined
concurrency boundary.

## API and client contracts

All routes are under authenticated `/workspaces/:workspaceId` with existing origin
checks, error responses and `private, no-store`. OpenAPI owns HTTP request/response
schemas; SDK/UI declarations are exported separately from contracts.

| Suffix | Method | Operation |
| --- | --- | --- |
| `integrations` | GET | Registry metadata and own safe connection views |
| `integrations/authorize` | POST | Start synthetic authorization |
| `integrations/grant` | POST | Issue one-use synthetic provider code |
| `integrations/callback` | POST | Allow/code exchange or denial |
| `integrations/:connectionId/refresh` | POST | Refresh under exclusive lease |
| `integrations/:connectionId/revoke` | POST | Local revoke plus separate provider outcome |
| `action-proposals` | GET | Current authorized private history |
| `action-proposals` | POST | Construct from execution and candidate index |
| `action-proposals/:proposalId/decision` | POST | Exact-digest approve/reject |

Create requests contain only connection ID, execution ID, candidate index and
idempotency UUID. They contain no action override, trusted identity or approval
policy. Initiation, creation and refresh use existing rate limiting.

Workspace settings offers available integrations, permissions, state/expiry,
synthetic connect, allow/deny, refresh and confirmed disconnection. Private-assistant
candidates use `AgentActionProposal`, which shares `ActionApproval` with settings.
The universal card shows account/agent/capability, exact full payload, risk/effect,
permissions, deadline and authoritative state. Unknown/disabled capabilities cannot
be approved through settings. React renders payload as text, not HTML.

Private polling runs every ten seconds while visible and rechecks access. Settings
uses generation fencing to drop out-of-order responses. Decisions refetch server
state; errors remove stale private data. No public proposal event stream exists.
Browser tests exercise allow, code callback, candidate proposal, exact approval,
revocation, denial, responsive overflow and axe accessibility. Existing private
snapshot schemas accept the optional validated execution reference. Native UX stays
deferred; future clients must reuse server-only exchange and approved redirect/
deep-link allowlists and must never embed confidential client secrets.

## Adding a connector and operating requirements

Add a pinned definition and closed schemas in API-owned code, register supported
lifecycle/read methods and explicitly map approved agent capability/purpose. Keep
provider configuration server-owned. Unsupported methods must be absent, not fake
success. Test permissions, scopes, input/output, replay, refresh/revoke races,
private disclosure and exact approval against restricted database roles. New
real-provider support additionally needs owner approval, provider documentation,
allowlisted endpoints and interoperability evidence; no dynamic provider is enabled
by this PR. New connectors use the same proposal/approval boundary without changing
the core Python orchestrator.

Apply the four forward migrations only after review against the intended target;
no production/shared migration or reset was performed. Protected runtime startup
checks now require 72 RLS tables. Operator approval gates remain real external
applications/accounts/scopes, production key infrastructure/activation,
organization-wide sharing, native expansion and automatic external execution.
See the implementation report for actual validation commands and results.
