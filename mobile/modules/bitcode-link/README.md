# bitcode-link

Local Expo module that connects the phone to bitcode Desktop. It implements the client side of [docs/mobile-protocol.md](../../../docs/mobile-protocol.md). The interface is in `src/BitcodeLink.types.ts` and has no Android types, so an iPhone version can implement it in Swift.

```ts
import link from '../modules/bitcode-link';
```

## Files

| File | Content |
| --- | --- |
| `Protocol.kt` | Signed statements, base64url, private addresses, event ids |
| `SseReader.kt`, `ReconnectPolicy.kt`, `ChatNotices.kt` | Event parser, waits and status reasons, notification rules |
| `DesktopHttp.kt` | HTTPS with the pinned certificate |
| `SessionKeeper.kt`, `Pairing.kt`, `LinkStore.kt`, `LinkEngine.kt` | Session, linking, saved link, stream and revocation |
| `AndroidStorage.kt` | Keystore keys and encrypted files |
| `LinkHub.kt`, `LinkService.kt`, `LinkNotifications.kt`, `BitcodeLinkModule.kt` | Android service, notifications and Expo bindings |

Only the last two rows import Android classes. The rest is tested on the JVM.

## What JavaScript has to know

- `getStatus().phase` is `offline` while the module retries by itself. It is `blocked` when the user has to do something, although the module keeps trying for `certificate_changed` and `desktop_too_old`.
- When the computer removes the phone, the module deletes the key and the encrypted files at once. It reports `blocked` with `not_linked`, also after a restart, and `getLink` still answers until JavaScript calls `unlink`. A `writeSealed` that arrives in between is deleted by `unlink`.
- `onStreamEvent` delivers every event except `ping`. After `watchChat` resolves, events come only from the new stream, starting with its `hello`.
- An event can arrive twice, because the stream resumes from the last id given to `setResumeId`. The module forgets that id at every `resync`.
- `unlink` rejects with `STORAGE_FAILED` when some data could not be deleted. The link is gone anyway, and calling `unlink` again deletes the rest. Pairing reports the same code and can be repeated.
- `UNAVAILABLE` with status 0 means that Keystore could not sign. The stream retries by itself and nothing is deleted.
- `startStream` does nothing without a link. The first time `background` is on, it asks for the notification permission. If the user refuses, the service still runs and Android shows no notifications.
- Notifications appear only while the app is not on screen and `background` is on. JavaScript must not show its own.
- `notificationsEnabled` is false when Android blocks the app's notifications or only the channel about the chats. The user can change both in the settings, so read it again when the app comes back to the screen.
- `onNotificationOpened` waits for a listener, so a tap that starts the app is not lost. It gives the `chatId` or the `proposalId` the notification was about.
- `getStatus().features` lists the optional parts the computer named in its last `hello`. It is empty without a connection and with Desktop 1.3, so ask for a wallet route only when its part is there.
- A payment proposal gives one notification, with no amount and no recipient. It goes away when the proposal is closed.
- `randomKey` returns 32 random bytes in base64url.
- `setHosts`, `watchChat` and the sealed file calls reject on invalid input. File names may use letters, digits, `.`, `_` and `-`, up to 64 characters, and cannot start with a dot.
- The preview saved for the recent apps view is blank until `setContentHidden(false)`. Android still shows the live window when the user goes to that view straight from the app. Before Android 13 the setting also blocks screenshots.

## Limits

An answer can have 8 MiB and a stream line 256 KiB. Connecting to an address takes at most 4 seconds, and an answer 30.

The module holds no wake lock. While the processor sleeps, a wait between two attempts can last longer than planned. After a phone restart the stream starts when the user opens the app.

Apps that target Android 17 (API 37) need a permission to reach the local network. The app targets API 36, so raising the target means adding that permission.

## Tests

```sh
cd mobile
npx expo prebuild --platform android --no-install
cd android && ./gradlew :bitcode-link:testDebugUnitTest
```

The tests read the examples in `tests/fixtures/mobile` and run the engine against a local HTTPS server.
