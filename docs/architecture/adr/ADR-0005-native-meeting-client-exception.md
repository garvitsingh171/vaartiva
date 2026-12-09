# ADR-0005 — Limited native meeting client before web MVP acceptance

- **Status:** Proposed; requires project-owner acceptance before VRT-053 is merged
- **Decision owner:** Vaartiva project owner
- **Scope:** VRT-053 only
- **Supersedes on acceptance:** ADR-0001's native development timing and removal from the active checkout; its web-first default and recovery requirements remain

## Context

[ADR-0001](./ADR-0001-web-first-native-deferral.md) defers native development until web MVP
acceptance and removes Expo from the active checkout. VRT-053 explicitly requests a core native
meeting room in the same change as shared contracts and the web room. Both instructions cannot
govern the merged checkout simultaneously. The earlier LiveKit spike remains in the archive and
does not provide current API authentication or admission.

## Proposed decision

Approve a narrow, opt-in Expo workspace for VRT-053's registered-account meeting flow before the
web MVP acceptance milestone. Keep the root `dev` command web and API only. Keep native device
builds explicit and do not restore the archived mobile onboarding, dashboard, messaging, or profile
features. The business API remains authoritative for admission and LiveKit credentials.

Approval of this ADR does **not** accept the web MVP, waive its release gates, or establish native
production readiness. Native guest access and physical-device interoperability remain open work.
Until this ADR is accepted, ADR-0001 remains the accepted sequencing decision, and the native
workspace in the VRT-053 branch must not be treated as an approved release capability.

## Consequences

- The active dependency graph grows to include Expo, React Native, and native LiveKit packages.
- Default web development and the root production build do not start Metro or native toolchains.
- Native room behavior requires installed Android/iOS builds and cross-client device evidence
  before it can be called complete.
- The [restoration runbook](../../mobile-restore/RESTORATION_RUNBOOK.md) remains the archive
  recovery reference; a merged VRT-053 client would supersede its step to restore the old app.
