# Fake Desktop

A test server for the phone app. It runs the LAN modules of `desktop/core` with invented projects and chats, a certificate of its own and a temporary data folder. It never reads `~/.bitcode`.

```sh
npm ci --ignore-scripts                          # repository root
npm --prefix desktop ci --ignore-scripts         # only to draw the QR code
(cd mobile && npm ci --legacy-peer-deps)         # only for the tests of the app
node scripts/mobile/fake-desktop.mjs --emulator  # phone app in the Android emulator
node scripts/mobile/fake-desktop.mjs --host 192.168.1.20   # phone on the same network
```

With `--emulator` the server listens on `127.0.0.1` and the QR code carries `10.0.2.2`, the address the emulator uses to reach this computer. That address is inside `10.0.0.0/8`, so the app accepts it.

A phone is linked without asking. With `--confirm keyboard` you answer `y` or `n`. `--qr-png FILE` saves the code as an image, which the camera of the emulator can look at, and `--qr-text FILE` saves its text. Pass `--home DIR` to keep the certificate and the linked phones between starts.

Type `help` while it runs to list the scenarios: delays, a cut stream, revocation, an app that is too old, `CHAT_BUSY`, `OUTCOME_UNKNOWN`, a lost answer, another certificate and a restart.

# End to end run

`e2e.mjs` runs the real bitcode Desktop in Electron against the release APK on an Android emulator. A small model server on loopback gives the answers, so the run needs no model and no internet connection. It links the phone, reads and creates chats, follows a streamed answer, changes the Sat and the model of a chat, stops one, raises an approval that only Desktop can accept, queues a message while the LAN is off, restarts Desktop (also while an answer is being written), opens an unattended chat and revokes the phone.

It needs:

- a private IPv4 address on a network card, which the emulator reaches through this computer;
- the Android SDK (`ANDROID_HOME`, default `~/Android/Sdk`) with an AVD on Android 13 or later, and a JDK;
- `bwrap`, `npm --prefix desktop ci` with the Electron binary downloaded, and `npm --prefix desktop run build`;
- Playwright, either installed or named by `BITCODE_PLAYWRIGHT_MODULE` (path of its `index.mjs`);
- an X11 or XWayland display for the Desktop window;
- a release APK with the ABI of the emulator, built in `mobile/` or named by `BITCODE_E2E_APK`.

```sh
(cd mobile && npx expo prebuild --platform android && cd android && ./gradlew :app:assembleRelease)
BITCODE_E2E_AVD=Pixel_8 node scripts/mobile/e2e.mjs
```

| Variable | Default | |
| --- | --- | --- |
| `BITCODE_E2E_AVD` | `spike` | AVD to start. It runs read only and is left as it was. |
| `BITCODE_E2E_APK` | `mobile/android/app/build/outputs/apk/release/app-release.apk` | APK under test. |
| `BITCODE_E2E_OUT` | a new folder in the temporary directory | Results, screenshots, logs and the data of the run. |
| `BITCODE_E2E_HOST` | first private address of a network card | Address Desktop listens on. |
| `BITCODE_E2E_PORT` | `47342` | Port of the Desktop server. |

The run writes `results.md` with one line per step and exits with a non-zero code when a step fails. Desktop gets a home, a data folder and a project of its own, so it never touches `~/.bitcode` or an installed copy.

The pairing code reaches the app through its own scanner: the camera of the emulator shows a picture of the code taken from the Desktop window. `E2eScreen.java` is compiled and pushed to the emulator to read the screen, because `uiautomator dump` gives up while a spinner or a countdown is moving. Neither adds anything to the APK.

# End to end run of the wallet

`e2e-wallet.mjs` runs the release APK on the same kind of emulator, without Desktop. It opens the wallet without a computer, creates one and leaves before checking the words, restores a throwaway phrase, asks for a BTC address and a USDT invoice, saves an encrypted copy and restores it, reopens the locked app, loses the Android key and types the phrase again, then deletes the wallet.

It reaches the public Mutinynet servers and needs neither funds nor `bwrap`, a private address or a display. It does not send payments. The phrase is made for the run, and the PIN is set on the read only emulator.

```sh
BITCODE_E2E_AVD=Pixel_8 node scripts/mobile/e2e-wallet.mjs
```

It takes `BITCODE_E2E_AVD`, `BITCODE_E2E_APK` and `BITCODE_E2E_OUT` from the table above.
