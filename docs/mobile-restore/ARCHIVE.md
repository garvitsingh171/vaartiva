# Native mobile archive record

- **Local recovery branch:** `archive/mobile-pre-web-first-2026-11-30`
- **Recovery commit:** `b6cebc71bca4b56803c0cc312c4086a5b73b9eee`
- **Checkpoint path:** `apps/mobile/`
- **Native implementation source:** Expo Router and LiveKit feasibility spike from VRT-013/VRT-014
- **Reference status:** Local branch created before deleting the active workspace; not pushed. The
  checkpoint commit is already an ancestor of the merged VRT-014 `main` history.
- **No history rewrite:** this migration does not amend, rebase, or force-push existing commits.

## Verification

The checkpoint was verified to contain `apps/mobile/app.json`, `apps/mobile/package.json`, and
`apps/mobile/src/features/livekit-spike/livekit-spike-screen.tsx`. The generated
`apps/mobile/android/` tree was ignored/untracked and is therefore not in this Git checkpoint. It
was produced by Expo Continuous Native Generation from the tracked app config and plugins; Android
source output can be regenerated. No generated `apps/mobile/ios/` project was present in this Linux
checkout. Build products and signing material are not part of the archive.

## Archived native stack and configuration

| Item | Archived value / note |
|---|---|
| Expo | SDK 57 (`~57.0.0`) |
| Expo Router | `~57.0.32`; route root `src/app/` |
| React Native | `0.86.3` |
| React | `19.2.3` |
| Expo development client | `~57.0.22` |
| LiveKit React Native | `^3.2.0` |
| React Native WebRTC | `^150.2.0` |
| LiveKit Expo plugin | `^1.2.0` |
| WebRTC Expo config plugin | `^15.0.2` |
| LiveKit web client | `^2.25.0` (retained in the active web workspace) |
| LiveKit React components | `2.9.26` (retained in the active web workspace) |
| Expo app configuration | `apps/mobile/app.json`; scheme `vaartiva`; app ID `dev.vaartiva.mobile`; Router and LiveKit/WebRTC plugins; camera/microphone usage text; communication audio mode; screen sharing/background-camera options off |
| Android generated config (local, ignored) | Debug application ID `dev.vaartiva.mobile`; debug cleartext allowed for Metro; generated Gradle wrapper used 9.3.1; native permissions included plugin-added entries. Regenerate and review rather than copying this ignored tree. |
| iOS generated config | No iOS project was generated in the Linux checkout. Expo plugin/usage-string source remains in `app.json` and dependencies. |
| Native verification limits | Developer reported Android build/install success, but this audit could not access a device/logcat. Exact Expo/RN/LiveKit runtime compatibility and media interoperability were not established. See the [VRT-014 report](../spikes/vrt-014-livekit-native-feasibility.md). |

The generated Android permission list included camera, microphone, network, audio routing, wake lock,
Bluetooth, system alert window, vibration, and legacy external storage declarations. These were not
approved for production; inspect the newly generated manifest and remove permissions the product no
longer needs.

## Restore commands

From the repository root after the web MVP acceptance gate:

```bash
git show-ref --verify refs/heads/archive/mobile-pre-web-first-2026-11-30
git restore --source=archive/mobile-pre-web-first-2026-11-30 -- apps/mobile
```

Review the restored files and dependency graph before installing. See the
[restoration runbook](./RESTORATION_RUNBOOK.md) for workspace, Turbo, backend contract, and device
steps. Do not restore generated Android/iOS folders from local backups or commit signing material.
