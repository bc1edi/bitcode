# bitcode-wallet

Local Expo module for the wallet of the Android app. For now it holds the vault: it creates, encrypts, shows, restores and deletes the recovery phrase. The JavaScript module has a name and no functions yet; the RGB engine adds them, following `WalletEngine` in `mobile/src/wallet/types.ts`.

## Files

Everything about the phrase is in the `vault` package.

| File | Content |
| --- | --- |
| `Bip39.kt`, `Phrase.kt`, `PhraseQuiz.kt` | 12-word phrases, memory that can be blanked, check of three words |
| `VaultFile.kt`, `VaultStorage.kt`, `SeedVault.kt` | Format on disk, atomic writes, rules of the vault |
| `KeystoreVaultKeys.kt`, `DeviceUnlocker.kt`, `ConfirmLockActivity.kt` | Keystore keys, fingerprint and PIN |
| `PhraseActivity.kt`, `WordViews.kt`, `SecretViews.kt`, `PhraseRequest.kt` | Native screens |
| `WalletVault.kt`, `SeedSource.kt` | What the engine uses |

## For the engine

- Use `WalletVault.get(context)`. `SeedSource.withPhrase` asks for the fingerprint or the PIN every time, and blanks the phrase when the block ends.
- `create` and `restore` pass the phrase to `onPhrase` once, without a second prompt. Derive and save the public keys there. If the block throws, the new phrase is deleted.
- Inside those blocks do not call the vault or the network, and do not keep the phrase. Throw `WalletFailure` to choose the error code. Any other exception reaches the caller as `INTERNAL`, without its message.
- If the process dies between storing the phrase and `onPhrase`, the vault is `UNCONFIRMED` and the engine has no data. Rebuild it with `withPhrase` and `OPEN_WALLET`.
- Delete the engine data in the `alsoErase` block of `erase`. It runs after the prompt and before the phrase goes, so an error there can be retried.
- `KEY_INVALIDATED` is a state of the vault with no phase of its own in the contract. The file stays until the user erases the wallet and restores it from paper.

## Protection of the phrase

The file is in `noBackupFilesDir`, so Android leaves it out of cloud backups and transfers to a new phone. It holds the entropy sealed with AES-256-GCM. The key stays in Keystore, in StrongBox when the phone has it.

| Android | Unlock |
| --- | --- |
| 11 and later | Strong biometrics or screen lock through `BiometricPrompt`. Keystore authorises one operation for each prompt |
| 7 to 10 | Screen lock, through the system screen. The key then works for 5 seconds, because these versions cannot tie one operation to a PIN |
| No screen lock | `SCREEN_LOCK_REQUIRED`, and nothing is written |

Removing the screen lock destroys the key. The app cannot prevent it, so the 12 words on paper are the only way back.

## Limits

- On Android 7 to 10 any code running inside the app can use the key during those 5 seconds, and unlocking the phone opens the same window.
- `Phrase.useAsString` makes a String for libraries that need one. Strings, the buffers of text fields and the text caches of Android cannot be blanked for certain. A phone with root access can read the memory of the app.
- A keyboard sees what the user types. The fields ask it not to suggest or learn, but a hostile keyboard can ignore that.
- `FLAG_SECURE` does not stop a camera or a modified system.
- Before Android 14 any accessibility service the user has enabled can act on the screen. The words are not in the accessibility tree. With TalkBack, a double tap speaks one word, and the announcement reaches every enabled service.
- The mark that says the three words were checked is not encrypted. It only decides whether the app asks again.

## Tests

```sh
cd mobile
npx expo prebuild --platform android --no-install
cd android && ./gradlew :bitcode-wallet:testDebugUnitTest
```

The device tests set and remove the PIN, so they run only on an emulator without a screen lock:

```sh
./gradlew :bitcode-wallet:connectedDebugAndroidTest
```

`RestartTest` needs two runs with a restart in between. Its comment has the arguments.
