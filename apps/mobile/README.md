# Vaartiva native meeting client

This VRT-053 client is proposed under
[ADR-0005](../../docs/architecture/adr/ADR-0005-native-meeting-client-exception.md). ADR-0001's
native-reactivation gate remains accepted until the project owner approves that exception.

This is the minimum Expo SDK 57 Android/iOS meeting client. It uses the existing Express meeting
admission and LiveKit token endpoints. The archived VRT-014 development spike is not a production
credential flow and is not restored. Only verified registered accounts can sign in here; native
restricted guest sign-in is not yet implemented.

Set `EXPO_PUBLIC_API_ORIGIN` to the reachable Vaartiva **web origin** (the Next.js app forwards
`/api/auth` and `/api/business` to Express). On a physical device, use an HTTPS host reachable
from that device. Never put a LiveKit token or API secret in this setting or a committed file.
Sign in with a verified account; enter a meeting invitation token and passcode to request
admission, or an active meeting UUID for a host. Host admission decisions and meeting start still
use the existing web UI. The native app stores only the Better Auth bearer session in Expo Secure
Store. Media credentials remain in memory and are discarded on leave, background, or navigation.

```bash
bun install --frozen-lockfile
bun run --cwd apps/mobile typecheck
bun run --cwd apps/mobile lint
bun run --cwd apps/mobile android
# On macOS with Xcode: bun run --cwd apps/mobile ios
```

Build a development client: LiveKit's WebRTC modules cannot run in Expo Go. Android needs an SDK,
JDK, and connected device or emulator; iOS needs macOS, Xcode, CocoaPods, and signing. The Expo
config plugin supplies the native microphone/camera permissions. The app deliberately leaves on
background and requires a fresh authorized join after foregrounding. LiveKit handles temporary
network reconnects while foregrounded. Native screen-share publishing, guest sessions, device
selection, and background calls are deferred. Verify two devices and web/native audio/video with
the manual matrix in `docs/architecture/meeting-management.md` before claiming interoperability.
