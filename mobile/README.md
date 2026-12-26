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

## Publishing a release

Run these from the repository root. Create the signing key once and keep it outside the repository; the first command prints how.

```sh
node scripts/mobile/build-apk.mjs keytool
npm run build:apk
npm run sign:apk -- --keystore /path/to/bitcode-release.p12
npm run check:apk -- artifacts/mobile/bitcode-android-1.1.0-arm64-v8a.apk --cert-sha256 FINGERPRINT
```

`build:apk` writes an unsigned APK and the R8 mapping file; keep the mapping file to read stack traces of that build. `apksigner` asks for the password of the key. `sign:apk` checks the signed APK and writes `SHA256SUMS` next to it, or deletes the APK if a check fails.

The checks cover the package name, versions, permissions, exported components, backup and cleartext settings, usage reporting, test data, keys, paths of the build computer and the signature. When a dependency changes the permissions or components, update the lists in `scripts/mobile/check-apk.mjs` after reading what it adds.
