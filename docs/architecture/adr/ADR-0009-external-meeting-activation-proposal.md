# ADR-0009 proposal: External meeting purposes and future RTMS activation

- **Status:** Proposed; no production processing or consent policy approved by this document.
- **Date:** 2026-12-24
- **Owners:** API authorization/durable state; existing Python scoped processing.
- **Related:** accepted ADR-0001/0003/0008; VRT-152–154.

## Context

Provider artifact access and stream availability do not establish participant consent,
Vaartiva processing purpose, regional approval, external publication or snapshot retention.
Existing native-media attribution cannot be inferred from an external display name or
organizer. Google Calendar/Drive permissions are not Meet artifact processing authority.

## Proposal for independent owner review

Approve a versioned external-meeting purpose only after defining authoritative participant
identity/consent evidence, withdrawal latency, processing destinations/regions, import ACLs,
retention after provider removal, deletion propagation, audit and explicit resource budgets.
Map provider participant/session/track identifiers to external identity records; never infer
Vaartiva users by name. Persist approved policy references separately from client assertions.

A future Zoom inbound transport would use the existing external adapter contracts and
restricted Python worker. The API must issue short-lived fenced session grants, validate
current consent/purpose and regional eligibility, and cancel on revocation. Validate sender,
stream and session metadata before accepting any bytes. Use individual participant audio;
merged audio cannot prove per-track eligibility. No automatic LiveKit audio bridge or
outbound participant impersonation is authorized. Review any network/worker changes before
introducing additional infrastructure. No new media server is approved here.

## Current implementation boundary

Metadata discovery and deterministic synthetic transcript imports are implemented. Synthetic
fixtures bind `synthetic-external-import-v1` and never claim genuine participant consent.
Real Meet transcript download/import, recording processing, publishing derivatives and all
Zoom media dispatch remain unavailable. Server diagnostics always reject RTMS, even if flags
or apparent configuration are supplied. The fixture models metadata lifecycle/backpressure;
it implements no WebSocket/SRT protocol or audio processing.

## Required activation evidence

Project-owner approval; registered/reviewed provider app as applicable; exact grants and
account entitlement; authoritative consent/purpose mapping and notices; provider/data routing
region approval; retention/deletion policy; credential rotation; cost/concurrency limits;
security review; synthetic protocol/interruption tests; independently authorized real-account
verification; reviewed activation implementation. Existing assistant/STT/provider restrictions
and native deferral continue to apply. Merging this proposal accepts none of those decisions.
