# ADR-0001 — Temporarily defer native mobile development and deliver web first

For the current sprint, the [web-first decision](../../ARCHITECTURE.md) retains native deferral. The dates below are historical.
- **Status:** Accepted for the current delivery sequence
- **Decision date:** 2026-11-30
- **Decision owner:** Vaartiva project owner
- **Supersedes:** the previous assumption of parallel web and native implementation during the MVP stage
- **Related:** [current scope and schedule](../../PRD.md), [current decisions](../../ARCHITECTURE.md), [archive record](../../mobile-restore/ARCHIVE.md), [restoration runbook](../../mobile-restore/RESTORATION_RUNBOOK.md)

## Context

The repository has a Next.js App Router foundation and an Expo Router application with a LiveKit
native feasibility spike. Native development requires Metro, native SDKs, Android builds, and
physical-device debugging. Running those tools alongside early web work adds CPU and memory load
before the core backend and product flows are implemented. The web foundation is also the earliest
path to a testable MVP.

The product remains cross-platform. This decision changes sequencing and the active checkout, not
the intended long-term Android/iOS clients or the shared backend and contract boundaries.

## Decision

1. Deliver Stage 1 as a web-first MVP with the shared backend foundations, targeting acceptance on
   **2027-01-05**.
2. Resume Android and iOS development only after web MVP acceptance, targeting a working
   cross-platform demonstration by **2027-01-20**.
3. Retain **2027-02-24** as the broader production release target. All dates are planning targets;
   quality, security, privacy, and readiness gates still determine acceptance.
4. Remove the Expo application and its native-only dependency graph from the active working tree.
5. Preserve the application in the local Git branch `archive/mobile-pre-web-first-2026-11-30`, at
   `b6cebc71bca4b56803c0cc312c4086a5b73b9eee`. This branch is local-only; no archive ref is pushed.
   The commit is also in the ancestry of the merged native PR on `main`.
6. Keep web-compatible LiveKit client libraries in the web workspace. Keep shared design tokens,
   TypeScript configuration, security/privacy architecture, and future API/AI service boundaries.
7. Make all native builds opt-in when the app is reactivated. The default web install, checks, CI,
   and development workflow must not start Expo, Metro, Gradle, ADB, or an emulator.

The active checkout does not create placeholder API or Python applications. Existing API, AI-worker,
and infrastructure directories remain responsibility notes until their implementation PRs.

## Alternatives considered

- **Continue web and native in parallel:** rejected for the current stage because native tooling
  competes for development resources before web MVP acceptance.
- **Permanently cancel mobile:** rejected because native Android and iOS remain target clients and
  the native source can be recovered from Git.
- **Replace the native app with a mobile web view:** rejected because mobile-browser support is
  sufficient for Stage 1 and the eventual native application must remain a genuine independent
  client using backend contracts.
- **Move all backend logic into Next.js server actions:** rejected because the API and AI services
  must serve multiple independent clients and preserve authorization boundaries.

## Consequences

### Positive

- Active dependency installation and default development avoid the native toolchain.
- CI can focus on the active Next.js workspace and root shared checks.
- The future Expo application has a named Git recovery point, and web LiveKit dependencies remain
  available in the active web manifest.
- The API remains authoritative for access control; clients do not gain direct database or AI-worker
  access.

### Trade-offs and limits

- No native code is actively maintained during Stage 1. The restored app must be checked against the
  then-current Expo, React Native, LiveKit, API, and contract versions.
- Generated `apps/mobile/android/` artifacts were ignored by Git and are not in the archive commit.
  The Android project is generated from archived Expo configuration and plugins. There was no
  generated iOS project in the checkpoint. Local signing material and build products are excluded.
- The existing web application is only a foundation page; this migration does not implement auth,
  meetings, transcription, the AI participant, or a backend.
- The repository currently contains no API or AI implementation and no Python lockfile; those
  foundations remain future work managed in their own PRs.

## Migration and security considerations

- Archive the tracked mobile source and configuration before removal; verify the branch contains the
  Expo app and LiveKit spike.
- Never include `.env`, temporary participant tokens, API secrets, signing credentials, keystores,
  provisioning profiles, local SDK files, or build outputs in the archive.
- Keep public browser code untrusted. `NEXT_PUBLIC_*` values are public. Database, LiveKit signing,
  and AI provider credentials belong only in trusted services.
- Web and future native clients must consume the API and platform-independent contracts; neither
  client connects directly to PostgreSQL or a private AI worker.
- Preserve the original VRT-014 feasibility report as historical evidence. Its native test matrix
  remains incomplete and is not a claim of production readiness.

## Reactivation criteria

Begin the restoration runbook only after the project owner accepts the web MVP against agreed product,
security, privacy, and quality criteria. Before native feature work resumes:

1. Confirm the API and event contracts the native client will consume.
2. Restore the archived Expo source in a reviewable change and install dependencies with Bun.
3. Rebuild generated native projects on demand; do not check in generated CNG output by default.
4. Revalidate package compatibility, generated permissions, Android/iOS native builds, and actual
   devices.
5. Re-run LiveKit room, audio/video, interruption, lifecycle, authorization, and cross-client tests.
