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
- The state `KEY_INVALIDATED` is the phase `key_lost` of the contract. The file stays until the user erases the wallet and restores it from paper. If the key answers again when the user erases, `erase` fails once with `STORAGE_FAILED` and deletes nothing: read the state again.
- `create`, `restore` and `show` return the state of the vault whenever the phrase was reached, even if something failed later. A screen that Android does not open within 5 seconds, or a prompt nobody answers for 2 minutes, ends with `AUTH_CANCELLED`.

## Protection of the phrase

The file is in `noBackupFilesDir`, so Android leaves it out of cloud backups and transfers to a new phone. It holds the entropy sealed with AES-256-GCM. The key stays in Keystore, in StrongBox when the phone has it.

| Android | Unlock |
| --- | --- |
| 11 and later | Strong biometrics or screen lock through `BiometricPrompt`. Keystore authorises one operation for each prompt |
| 7 to 10 | Screen lock, through the system screen. The key then works for 5 seconds, because these versions cannot tie one operation to a PIN |
| No screen lock | `SCREEN_LOCK_REQUIRED`, and nothing is written |

Removing the screen lock destroys the key. The app cannot prevent it, so the 12 words on paper are the only way back, and the screen before the words says so. A key counts as lost only when two readings of Keystore agree. Any doubt is `STORAGE_FAILED`.

The words close when the user leaves the app. After 3 minutes without a touch they are hidden, the phone can turn its screen off, and seeing them again needs a new unlock.

The key does not use `setUnlockedDeviceRequired`. From Android 11 every use already needs a new unlock. On Android 7 to 10 the option is missing or leaves encryption free. On Android 12 to 14 it has a documented bug: unlocking with a weaker face scan leaves the key locked.

## Limits

- On Android 7 to 10 any code running inside the app can use the key during those 5 seconds, and unlocking the phone opens the same window.
- `Phrase.useAsString` makes a String for libraries that need one. Strings, the buffers of text fields and the text caches of Android cannot be blanked for certain. A phone with root access can read the memory of the app.
- A keyboard sees what the user types. The fields ask it not to suggest or learn, but a hostile keyboard can ignore that.
- `FLAG_SECURE` does not stop a camera or a modified system. Other apps can draw over the phrase screens before Android 12, but they cannot read them.
- On Android 7 to 9 a key invalidated because the master key of Keystore changed looks like a passing failure, so the app reports `STORAGE_FAILED` instead of a lost key.
- Going back to the app from its icon closes a phrase typed halfway. From the recent apps it stays for 2 minutes.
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
