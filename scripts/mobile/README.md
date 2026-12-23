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
