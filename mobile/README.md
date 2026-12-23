# bitcode for Android

The phone app of bitcode. It lists and reads the chats of bitcode Desktop on your home network, sends messages, stops a run and notifies you. The protocol is in [docs/mobile-protocol.md](../docs/mobile-protocol.md).

## Layout

| Folder | Content |
| --- | --- |
| `modules/bitcode-link/` | Native module: key, session, stream, background service, notifications |
| `src/core/` | State, queue, cache and sync. The logic has no React Native or Expo imports |
| `src/app/` | Expo Router routes |
| `src/screens/` | Screens |
| `tests/` | Tests that run with Node, without a device |

## Commands

You need Node 22.13 or later. A build also needs JDK 17 and the Android SDK. No Expo account is needed. Set `EXPO_NO_TELEMETRY=1` to turn telemetry off.

```sh
npm ci
npm run typecheck
npm test
npx expo export --platform android   # checks that the JavaScript bundles
npm run android                      # builds and installs on a device or emulator
```

The app has its own native module, so it does not run in Expo Go.
