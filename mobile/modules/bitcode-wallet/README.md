# bitcode-wallet

Local Expo module for the wallet of the Android app, on the Mutinynet test network only. The `vault` package creates, encrypts, shows, restores and deletes the recovery phrase. The `engine` package holds the coins and assets with rgb-lib. `index.ts` exports `walletEngine`, which follows `WalletEngine` in `mobile/src/wallet/types.ts`.

## Files

Everything about the phrase is in the `vault` package.

| File | Content |
| --- | --- |
| `Bip39.kt`, `Phrase.kt`, `PhraseQuiz.kt` | 12-word phrases, memory that can be blanked, check of three words |
| `VaultFile.kt`, `VaultStorage.kt`, `SeedVault.kt` | Format on disk, atomic writes, rules of the vault |
| `KeystoreVaultKeys.kt`, `DeviceUnlocker.kt`, `ConfirmLockActivity.kt` | Keystore keys, fingerprint and PIN |
| `PhraseActivity.kt`, `WordViews.kt`, `SecretViews.kt`, `PhraseRequest.kt` | Native screens |
| `WalletVault.kt`, `SeedSource.kt` | What the engine uses |

The rest is in the `engine` package.

| File | Content |
| --- | --- |
| `WalletCore.kt`, `EngineFiles.kt`, `History.kt` | Rules of the wallet, data on disk, list of movements |
| `ReviewChecks.kt`, `SignedPsbt.kt`, `WitnessRecipient.kt` | Checks of a transaction before and after the signature |
| `ChainServer.kt` | Recognises Mutinynet, looks for a transaction or for the one that spent a coin |
| `TestAssets.kt`, `TokenCatalog.kt` | Reads the list of test tokens, keeps the contracts already seen |
| `TokenVerifications.kt` | Keeps the tokens whose ID the user has compared |
| `Ledger.kt`, `RgbLibLedger.kt` | What the engine asks of rgb-lib, and rgb-lib itself |
| `WalletHost.kt`, `Turns.kt` | Joins vault, engine and screens; one operation at a time |
| `CopyActivity.kt`, `CopyDocument.kt` | Password of the encrypted copy, and the file of the user |
| `CopyKeys.kt` | Key and format of the copies kept on the computer |

## How a send works

1. `prepareSend` asks rgb-lib for a transaction, reads it back and compares recipient, amount, fee and change with the request. For an asset it also compares the asset and the amount inside the RGB data and the invoice. Any difference is `REVIEW_MISMATCH`. The review lasts 2 minutes and takes at most 100 sat/vB and 50,000 sats of fee.
2. `confirmSend` takes only the id. It checks again, asks for the fingerprint or the PIN, and signs in a second wallet that never goes online. rgb-lib does not report a wrong key, so the engine looks for the signatures itself and checks that the transaction is the reviewed one.
3. The send is written to disk, then handed to the network. From that moment the outcome is `sent` or `uncertain`, never an error. Every other error means that nothing has left.
4. An `uncertain` send is never repeated by itself. `refresh` looks for it on the chain, and until it appears its coins stay locked. A bitcoin payment that the servers accepted and later dropped, before its first block, becomes `uncertain` again.
5. `retryUncertain` asks for the fingerprint or the PIN and sends the same signed transaction again, so it cannot pay twice. The signed transaction of an asset stays on disk while the send is in doubt, that of a bitcoin payment until its first block. The send fails, with `SERVER_REFUSED`, and its coins are free again when another transaction has spent one of them at least 6 blocks deep, when rgb-lib had already withdrawn an asset from its proxy, or when an expired asset is unknown to a proxy that would still remember it. In every other case it stays `uncertain`.

Sending an asset needs sats on the keychain of the assets. `prepareReserve` prepares 10,000 of them and shows the fee; `confirmSend` approves it. In the history it has `kind: "reserve"` and amount zero, because only the fee leaves the wallet.

Until the user has checked three words, receiving and sending fail with `PHRASE_UNCONFIRMED`.

## Test tokens

A token is recognised by its contract, and only the two USDT contracts written in `TokenCatalog.kt` are. They are the same as in `src/rgb/tokens.mjs`, and a test compares the two files. The service that issues the test tokens can replace a contract, as it did with USDT in December 2026: a new one is to be verified until an update of the app adds it. `TokenCatalog.kt` also keeps every contract that a downloaded list has named, so that the token can be received before owning it. The list never makes a token recognised. `tokens` returns a recognised USDT first, then the others of the latest list. It answers from the saved list, and uses the network only when there is none.

Any other token has the source `unknown`. The user can receive and send it, and the screens call it "to verify" until its whole contract ID has been compared with a published one. `verifyToken` saves a comparison only when the two IDs are the same. The list, `verified-tokens.json`, is in the private folder of the engine and goes away with the wallet. It is not in the encrypted copy. If it cannot be read, every token is to be verified again. The rules for names and labels are in `mobile/src/wallet/tokens.ts`, and `tests/wallet-tokens.test.mjs` runs the same cases on them and on Desktop.

## Requests for tokens

A blinded request promises one coin of this wallet to the token, until the request is paid or expires after 24 hours. A witness request takes no coin: the payer adds the sats, and `payerAddsSats` is true. `receive` chooses a blinded request only when at least two reserves are free, so that one is left for sending. A free reserve has at least 2,000 sats, no token and no other request waiting on it. While a token payment is on its way the request is always a witness one, because the coins it uses still look free to rgb-lib.

## Restoring

The 12 words bring back the bitcoin and not the assets, which exist only in the data of the phone and in its encrypted copy. After such a restore, the sats that carried assets look free to rgb-lib. The engine sends bitcoin only from the other keychain and has no function that empties the wallet. When it finds sats it cannot explain, the status has `assetsMissing: true` and asset operations fail with `BACKUP_OUTDATED`.

A copy is compared with the chain before use. If its coins were spent later, the phase is `blocked` and the data stays as it is. The same happens when the server contradicts the data of a wallet already in use. In this phase `refresh`, `setServers` and `erase` work and every other operation fails with `BACKUP_OUTDATED`. A refresh that finds no contradiction ends it. The phase `damaged` is only for data that cannot be read.

An export encrypts the copy before it asks where to save it, so a failure until then touches no file. If the chosen file already had content, the engine keeps it in the cache and puts it back when the writing fails. It deletes only a file that was empty. The error `BACKUP_LOST` means that the old content could not be put back.

## Copies on the computer

`chooseCopyPassword` asks for the password once. The phone keeps a key made from it (PBKDF2 with SHA-512, 210,000 rounds and a random salt), sealed by Keystore, and not the password. `makeStoredCopy` uses that key without asking anything, and rgb-lib encrypts every copy with a new nonce. The salt travels at the start of the copy, so a new phone can make the same key from the password.

`restoreStoredCopy` checks the SHA-256, then asks for the password and the 12 words, and never uses the stored key. `forgetCopyKey` deletes the key, and `erase` does too. A key that Keystore cannot open gives `COPY_KEY_MISSING`, and the user has to type the password again.

The key does not ask for the fingerprint, because copies are made while the user does something else. Whoever can run code inside the app can use it to read the asset data, but a copy holds no phrase and cannot sign.

A copy over 5 MiB comes back without its bytes. The user can still save it as a file.

`walletId` is random and changes at every creation or restore. `contents` changes when the asset data does, and tells whether a copy is old.

## For the engine

- Use `WalletVault.get(context)`. `SeedSource.withPhrase` asks for the fingerprint or the PIN every time, and blanks the phrase when the block ends.
- `create` and `restore` pass the phrase to `onPhrase` once, without a second prompt. Derive and save the public keys there. If the block throws, the new phrase is deleted.
- Inside those blocks do not call the vault or the network, and do not keep the phrase. Throw `WalletFailure` to choose the error code. Any other exception reaches the caller as `INTERNAL`, without its message.
- If the process dies between storing the phrase and `onPhrase`, the vault is `UNCONFIRMED` and the engine has no data. Rebuild it with `withPhrase` and `OPEN_WALLET`.
- Delete the engine data in the `alsoErase` block of `erase`. It runs after the prompt and before the phrase goes, so an error there can be retried.
- The state `KEY_INVALIDATED` is the phase `key_lost` of the contract. `restore` then asks for the same 12 words, compares their public keys with the saved ones and seals them again under a new key. Assets and attempted sends stay as they are, and so do the servers: the argument is ignored. Words of another wallet give `PHRASE_INVALID`. If the data of the engine is missing or damaged the answer is `WALLET_DAMAGED`, before any question. An interruption leaves the phase `key_lost`. If the key answers again when the user erases, `erase` fails once with `STORAGE_FAILED` and deletes nothing: read the state again.
- `create`, `restore` and `show` return the state of the vault whenever the phrase was reached, even if something failed later. A screen that Android does not open within 5 seconds, or a prompt nobody answers for 2 minutes, ends with `AUTH_CANCELLED`.

## Protection of the phrase

The file is in `noBackupFilesDir`, so Android leaves it out of cloud backups and transfers to a new phone. It holds the entropy sealed with AES-256-GCM. The key stays in Keystore, in StrongBox when the phone has it.

| Android | Unlock |
| --- | --- |
| 11 and later | Strong biometrics or screen lock through `BiometricPrompt`. Keystore authorises one operation for each prompt |
| 7 to 10 | Screen lock, through the system screen. The key then works for 5 seconds, because these versions cannot tie one operation to a PIN |
| No screen lock | `SCREEN_LOCK_REQUIRED`, and nothing is written |

Removing the screen lock destroys the key. The app cannot prevent it, so the 12 words on paper are the only way to unlock the wallet again, and the screen before the words says so. A key counts as lost only when two readings of Keystore agree. Any doubt is `STORAGE_FAILED`.

The words close when the user leaves the app. After 3 minutes without a touch they are hidden, the phone can turn its screen off, and seeing them again needs a new unlock.

The key does not use `setUnlockedDeviceRequired`. From Android 11 every use already needs a new unlock. On Android 7 to 10 the option is missing or leaves encryption free. On Android 12 to 14 it has a documented bug: unlocking with a weaker face scan leaves the key locked.

## Limits

- If the phone turns off while a copy is being written over an older file, that file stays incomplete.
- On Android 7 to 10 any code running inside the app can use the key during those 5 seconds, and unlocking the phone opens the same window.
- `Phrase.useAsString` makes a String for libraries that need one. Strings, the buffers of text fields and the text caches of Android cannot be blanked for certain. A phone with root access can read the memory of the app.
- A keyboard sees what the user types. The fields ask it not to suggest or learn, but a hostile keyboard can ignore that.
- `FLAG_SECURE` does not stop a camera or a modified system. Other apps can draw over the phrase screens before Android 12, but they cannot read them.
- On Android 7 to 9 a key invalidated because the master key of Keystore changed looks like a passing failure, so the app reports `STORAGE_FAILED` instead of a lost key.
- Going back to the app from its icon closes a phrase typed halfway. From the recent apps it stays for 2 minutes.
- Before Android 14 any accessibility service the user has enabled can act on the screen. The words are not in the accessibility tree. With TalkBack, a double tap speaks one word, and the announcement reaches every enabled service.
- rgb-lib writes a log with addresses and amounts in its private folder and has no switch for it. The engine deletes it at each opening. The log is not in the copy.
- The list of attempted sends is not in the copy either.
- An invoice for an asset the wallet has never held does not name the asset, because rgb-lib refuses it.
- After a restore from the words, a small payment to an old asset address is enough to block asset operations.
- Once the app targets Android 17, a server on the home network will need the `ACCESS_LOCAL_NETWORK` permission. Today the app does not ask for it.
- The mark that says the three words were checked is not encrypted. It only decides whether the app asks again.

- The engine believes the Esplora server when it says that a coin was spent by another transaction. A dishonest server could make a payment look failed, and the user could then pay again.
- An asset send still in doubt 23 hours after its expiry can stay `uncertain` for good, with its coins locked, when the proxy no longer knows it. By then the proxy may have forgotten a transfer that it did deliver.
- While an asset send is in doubt, other expired asset transfers stay open too.
- A new phone knows the two USDT contracts written in the code and those of today's list. Tokens that left the list cannot be requested there before owning them.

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

`RegtestTest` moves real transactions on a local regtest. It expects, on the computer that runs the emulator, Esplora on port 13002, bitcoind on 19443 with a wallet called `miner`, and rgb-proxy-server 0.4.0 on 3000. `RecoveryTest` uses the same servers and deletes the real key from Keystore. `StoredCopyTest` uses them too: it makes the copies for the computer with a key in Keystore and restores them in a new wallet. `WalletHostTest` uses the public Mutinynet servers with an empty wallet of its own.

`RestartTest` needs two runs with a restart in between. Its comment has the arguments.
