# Zoom RTMS feasibility — VRT-154

Reviewed official documentation on **2026-12-24**. No real Zoom app, account, meeting,
webhook subscription, socket, media bytes or paid provider request was used.

**Conclusion: feasible with identified architectural changes, subject to approvals and
operator eligibility/configuration.** Published provider interfaces support inbound media,
but Vaartiva lacks an approved external participant-consent mapping, external purpose,
regional/retention policy and implemented fenced inbound transport. Passing a metadata
fixture is not evidence of live RTMS interoperability.

## Verified provider capabilities and prerequisites

RTMS provides meeting/webinar media through provider streams without a participant bot.
WebSocket is the default transport; protocol V2 also supports SRT data transport. Credits
are required, and the provider pricing page supplies plan/entitlement information; this
implementation assumes no free allowance, account entitlement or fixed tariff.
[RTMS introduction](https://developers.zoom.us/docs/rtms/),
[developer pricing](https://zoom.us/pricing/developer).

A Zoom Marketplace General app adds RTMS event subscriptions and granular media scopes.
The documented audio grant is `meeting:read:meeting_audio`. Optional REST participant
start/stop control uses `meeting:update:participant_rtms_app_status`; adding that control
would require separate approval. No video/transcript/chat scopes are requested by Vaartiva.
[Application setup](https://developers.zoom.us/docs/rtms/meetings/add-features/).

Streams can start through supported app/REST/automatic modes. Available modes and account
limits must be confirmed for the actual approved operator account; this work selects none
and enables no automatic start. Distribution to users outside the developer's account
requires Zoom app review after working integration tests.
[Getting started](https://developers.zoom.us/docs/rtms/meetings/getting-started/),
[app review](https://developers.zoom.us/docs/rtms/meetings/submit-app-review/).

Audio can be individual participant or merged. Documented defaults are mono 48 kHz PCM
L16 with 20 ms packets; identity/timestamp metadata accompanies packets, and buffering can
precede connection setup. The future adapter must negotiate/validate format and bound
buffers before approved resampling/STT. Names never authorize processing; merged audio
cannot prove individual consent. Video/screen share/transcript availability is distinct
from Vaartiva's authorization. [Media formats](https://developers.zoom.us/docs/rtms/meetings/media/).

Recovery has provider-specific failover/reconnection behavior. A future implementation
must fence old connections, deduplicate metadata, represent gaps, stop on revoked grants,
bound queues and reconnect attempts and avoid claiming lossless recovery.
[Failover and reconnection](https://developers.zoom.us/docs/rtms/meetings/failover-reconnection/).

## Decisions not established by public protocol documentation

The reviewed pages do not prove an acceptable Vaartiva processing/data-residency region,
account-specific quotas/price, participant consent, administrator permission or policy
approval. An operator must verify actual account eligibility, credentials/authentication,
review requirements, host/admin controls and participant notices with Zoom's current
console, terms and approved organizational policy before activation. No contractual,
legal or data-residency assurance is inferred from media API availability.

## Vaartiva integration analysis

The API already owns connections, encrypted tokens, current authorization, immutable
approvals, consent, audit, leased execution and knowledge lifecycle. Python already has
scoped media/provider processing. These are reusable; Zoom IDs remain external and must
not become LiveKit/native participant identities. Future inbound audio belongs behind
API-issued session/purpose/participant grants in the existing worker boundary, with
approved regions and budgets. It must not automatically join rooms, publish audio,
create a native meeting or invoke agents from webhook instructions.

Missing work includes provider-authenticated subscription handling and validated signaling,
credential/signature rotation, trusted stream endpoint selection (never arbitrary webhook
URLs), individual-track consent mapping, leased frame eligibility, bytes/format validation,
backpressure/gap semantics, bounded reconnect/cancellation, regional routing evidence and
cost metering. Python's existing 16 kHz speech path cannot silently accept arbitrary PCM
formats. Real STT/LLM/TTS remains blocked by the existing activation decisions.

A proposed [ADR-0009](./adr/ADR-0009-external-meeting-activation-proposal.md) records the
independent policy/architecture review. It does not supersede accepted ADRs.

## Implemented gate and synthetic validation

`zoomProviderGate` evaluates missing provider, app/auth, region, purpose/consent, retention,
budget, owner approval and feature requirements. It always includes
`REAL_TRANSPORT_NOT_IMPLEMENTED`, returns `allowed=false`, and exposes no credentials.
The HTTP activation route rejects client approval fields and returns 409 for a valid
attempt, before any provider dispatch. Flags cannot create an RTMS connection.

The deterministic session accepts metadata only. Tests cover pinned occurrence/participant
identity, explicit synthetic consent references, duplicate suppression, 32 pending events,
20 tracks/1,000 IDs, overflow failure and cancellation. It has no media/socket API and
claims no protocol, latency, regional or production feasibility evidence.

## Future implementation phases

1. Approve external identity/consent/purpose/region/retention/budget contracts.
2. Verify operator account, app/scopes, review, host/admin controls, notices and tariff.
3. Implement authenticated signaling, API-issued fenced session grants and worker transport.
4. Prove synthetic format, lifecycle, replay, revocation, backpressure and recovery behavior.
5. Obtain explicit permission for tightly bounded real-account interoperability tests.
6. Independently review activation, security, costs and release evidence before deployment.
