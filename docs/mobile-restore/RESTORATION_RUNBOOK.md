# Native mobile restoration runbook

> VRT-053 proposes a limited native meeting client before web MVP acceptance. The accepted
> ADR-0001 gate below remains in force unless the project owner accepts
> [ADR-0005](../architecture/adr/ADR-0005-native-meeting-client-exception.md) before merging VRT-053.
> The archive remains the recovery source for the earlier feasibility spike. Native device builds
> remain opt-in.

**When:** Only after formal web MVP acceptance (target 2027-01-05). The target for a working web/native
demonstration is 2027-01-20; it is not a store-release promise.

## 1. Locate and verify the archive

```bash
git show-ref --verify refs/heads/archive/mobile-pre-web-first-2026-11-30
git log -1 --oneline archive/mobile-pre-web-first-2026-11-30
```

The expected checkpoint is `b6cebc71bca4b56803c0cc312c4086a5b73b9eee`. Details and limitations are
in [ARCHIVE.md](./ARCHIVE.md). This archive branch is local-only; the checkpoint commit is also in the
merged VRT-014 history on `main`.

If a fresh clone contains the commit through `main` but not the local branch name, recreate the local
reference without pushing it:

```bash
git cat-file -e b6cebc71bca4b56803c0cc312c4086a5b73b9eee^{commit}
git branch archive/mobile-pre-web-first-2026-11-30 b6cebc71bca4b56803c0cc312c4086a5b73b9eee
```

## 2. Restore the app source selectively

Start a dedicated implementation branch after web acceptance. Restore only the mobile workspace:

```bash
git switch -c feat/mobile-reactivation
git restore --source=archive/mobile-pre-web-first-2026-11-30 -- apps/mobile
```

Review the result, generated-file ignores, identifiers, native plugin settings, and all package
versions. Do not use `git reset --hard`, `expo prebuild --clean`, or restore ignored signing/build
artifacts. Generated CNG native directories are recreated by Expo on demand from the tracked app
configuration.

## 3. Reintegrate Bun and Turborepo on demand

The root `apps/*` workspace pattern and generic mobile Expo ignore rules are retained. Reinstall the
archived mobile-only dependencies and regenerate `bun.lock` with the pinned Bun version:

```bash
bun --version
bun install
bun install --frozen-lockfile
```

The first install intentionally updates the lockfile because the current web-first lockfile excludes
native-only packages. Review the manifest/lock diff; commit it with the reactivation PR. Confirm Turbo
discovers `@vaartiva/mobile` and its archived scripts. Native commands must remain explicit; do not
change the default web development command to auto-launch Expo, Metro, Gradle, ADB, or an emulator.

## 4. Integrate with the accepted backend contracts

Before feature work, review the implemented API and event schemas. Have the mobile client depend on
platform-independent workspace contracts and the same API client/auth flows as web where feasible.
Do not import `apps/web` internals, duplicate business rules in screens, use Next.js server actions
as the only API, connect clients directly to PostgreSQL, or call private AI-worker endpoints from an
untrusted client. The API must authenticate and authorize every operation and issue narrowly scoped,
short-lived LiveKit participant tokens only after meeting membership and consent checks.

Add compile-time contract checks and representative API integration tests shared across web and
mobile. Keep server secrets out of both client bundles. Treat every deep link, ID, pasted token, and
client state as untrusted.

## 5. Build native clients only when requested

Android requires Android Studio/SDK Platform Tools, a supported JDK, and an authorized emulator or
physical device. From `apps/mobile`, run `bunx expo run:android --device`. On macOS with Xcode and
CocoaPods, run `bunx expo run:ios --device`. These commands generate local native projects; inspect
their changes, especially manifests, permissions, entitlements, and minimum OS levels. Do not commit
generated CNG folders unless a later architecture decision explicitly requires them.

For Metro development, opt in with `bun run dev --filter=@vaartiva/mobile`. Do not include this filter
in the default web workflow or CI job. Use the development client, not Expo Go, for LiveKit's custom
native modules.

## 6. Revalidate permissions and LiveKit

1. Review Android manifest permissions and iOS usage descriptions against actual features; remove
   unused declarations and test prompt denial/retry behavior.
2. Rebuild and install development clients on representative physical Android and iOS devices.
3. Verify app startup, route rendering, network access, authentication, logout, token expiry, and
   unauthorized API responses before joining a room.
4. Use synthetic rooms and short-lived server-issued participant tokens. Never place API key/secret
   pairs in the client, `.env`, `EXPO_PUBLIC_*`, test fixture, or logs.
5. Test LiveKit join/leave, reconnect, both directions of audio/video, permission denial, background
   transitions, audio interruptions, cleanup, and repeated sessions.
6. Test cross-platform meeting behavior with browser web, Android, and iOS participants. Record
   build/OS versions and sanitized evidence; do not include real meeting content or secrets.
7. Update the VRT-014 evidence matrix and mobile release gates. Native readiness remains conditional
   until required security, privacy, and device tests pass.

## 7. Keep native work manual and opt-in

The root web build, lint, checks, and CI should continue to run without Android SDK, Java, Gradle,
Expo, CocoaPods, Xcode, ADB, or an emulator. Add explicit filtered native scripts only when useful;
never make native build watchers or device polling part of IDE startup or the default development
command. Update this runbook and ADR if restoration changes the sequencing or boundary decisions.
