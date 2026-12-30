# Mobile protocol, version 1

This is the contract between bitcode Desktop and the Android app. The server side runs in Desktop's LAN server and the client side in the app. Both teams work from this file and from the examples in [tests/fixtures/mobile](../tests/fixtures/mobile). If the two disagree, stop and report it. Desktop 1.1.0 does not implement this protocol.

The folder also has the QR text (`qr.json`), the error codes with their status (`errors.json`) and values that both sides must refuse to produce (`invalid.json`).

The phone can list and read chats, create a chat, choose the Sat and the model that answer in it, send a message, stop a run and follow progress. Approvals and payments from the computer's wallets happen only on the computer. Provider keys, files, wallets and nodes never leave it. The phone's own wallet is separate: [Phone wallet](#phone-wallet) defines what it can share.

"Must" marks a requirement. Everything else describes behavior that follows from the requirements.

## Transport

- HTTPS over HTTP/1.1, TLS 1.2 or later, on one private IPv4 address of the computer. The default port is 7341. Private means `10.0.0.0/8`, `172.16.0.0/12` or `192.168.0.0/16`.
- All routes start with `/api/v1`. Request and response bodies are UTF-8 JSON objects, except the event stream.
- The server must refuse `/api/v1` requests whose source address is not private (`PRIVATE_NETWORK_ONLY`). An IPv4-mapped IPv6 address counts as its IPv4 address. The app must refuse to connect to an address that is not private. Server tests on loopback may inject a different check.
- The certificate is the self-signed one Desktop already creates. The app must compare the SHA-256 of the leaf certificate's DER bytes with the fingerprint from the QR during the TLS handshake, before it sends any HTTP bytes. That comparison replaces the checks on certificate authority, host name and validity dates, for this connection only. A mismatch ends the connection.
- The app must not follow redirects and must not send cookies. The server ignores cookies on `/api/v1`, refuses any request that has an `Origin` header (`ORIGIN_FORBIDDEN`) and sends no CORS headers.

The password page and its routes (`/`, `/app.js`, `/api/login` and the others without `v1`) keep working as they do today. Its cookie gives no access to `/api/v1`, and a phone token gives no access to the password routes. Without a password, those routes return 404.

The server runs only while remote mode is set to LAN. It starts when there is a password, a linked phone or an open pairing window, and then stays on until LAN mode is turned off or Desktop quits. Approving, denying or revoking a phone and closing the pairing window must not restart it.

### Headers

| Header | Direction | Value |
| --- | --- | --- |
| `Bitcode-App` | Request, required | `android/1.2.0`: platform, slash, app version as three numbers |
| `Content-Type` | Every POST and PUT, required | `application/json`, optionally with `charset=utf-8` |
| `Authorization` | Request, where a token is required | `Bearer ` followed by the token |
| `Last-Event-ID` | `GET /events`, optional | Last event id received |
| `Bitcode-Protocols` | Every response | Supported versions separated by commas, currently `1` |
| `Cache-Control` | Every response | `no-store` |
| `Retry-After` | 429 responses | Whole seconds |

A missing or malformed `Bitcode-App` is `INVALID_REQUEST`.

### Values

- Binary values are base64url (RFC 4648, section 5) without padding. Only the canonical form is valid: encoding the decoded bytes again must give the same text. Otherwise the request is `INVALID_REQUEST`.
- Times are integers in Unix milliseconds on the computer's clock. Fields ending in `Ms` are durations. The app must use durations for its timers, because the two clocks may differ. A session starts counting when the response arrives.
- `chatId` and `runId` are Desktop's session id and run id. A `requestId` is a lowercase UUID version 4 created by the phone.
- Text lengths are counted in UTF-16 code units, which is `length` in both JavaScript and Kotlin. Truncation must not split a surrogate pair. JSON Schema counts code points, so the server must check lengths itself as well.
- The server refuses unknown request fields with `INVALID_REQUEST`. The app must ignore unknown response fields and event names, so that version 1 can gain optional ones.

## Linking a phone

### QR code

The user opens the pairing window on Desktop. Desktop creates a random 16-byte code and shows a QR code that encodes this ASCII text, with the keys in this order and no spaces:

```json
{"t":"bitcode","v":1,"h":["192.168.1.20"],"p":7341,"f":"<43 characters>","c":"<22 characters>"}
```

| Key | Meaning |
| --- | --- |
| `t` | Always `bitcode` |
| `v` | Protocol version, an integer |
| `h` | One to four private IPv4 addresses where the server is listening. Desktop listens on one today |
| `p` | Port, 1024 to 65535 |
| `f` | SHA-256 of the certificate's DER bytes, 32 bytes |
| `c` | Pairing code, 16 bytes |

The app refuses text over 512 bytes, invalid JSON, a different `t` or an address that is not private. It reads `v` before the other keys, and a version it does not know shows "Update the app". The text is deliberately not a URL, so a generic camera app has nothing to open.

The code lasts five minutes and works once. Desktop keeps it only in memory, with one code at a time. An expired or used code is remembered until the next one is created. Closing the pairing window cancels an unused code, which is then `PAIRING_CODE_INVALID`. While a phone waits for confirmation, Desktop cannot create another code, and closing the window denies the request. Desktop allows at most eight linked phones and does not show a QR code when the list is full.

### Links

The app also accepts `bitcode://pair?qr=` followed by the QR text in base64url without padding. The decoded text goes through the same checks as a scanned code, and the whole link can have at most 512 characters. The app shows the address of the computer and must ask the user before it contacts it; the request then continues as described below. A phone that is already linked refuses the link. Desktop does not create these links.

`bitcode://chat/<chatId>`, `bitcode://wallet` and `bitcode://wallet/review` open a screen, after the app has been unlocked. The app and Desktop refuse every other address, parameter or fragment. On Desktop, `bitcode://pair` takes no parameters and opens the Remote access page after a confirmation.

### Requesting the link

The app creates a new P-256 key pair in Android Keystore for every link, signs the pairing statement (see [Signatures](#signatures)) and calls `POST /pair`.

The server checks the code, the public key and the signature. A valid request consumes the code and Desktop asks the user to confirm. The confirmation shows the phone's name as plain text, its address and a six-digit verification number. The phone shows the same number, computed on its own. The user confirms on Desktop if the numbers match. Confirm must not be the default button.

The user has two minutes. The phone polls `POST /pair/status` every `pollAfterMs`.

| State | Meaning | App |
| --- | --- | --- |
| `waiting` | Desktop is asking the user | Show the number and "Confirm on the computer" |
| `approved` | The key is saved. The response has `deviceId` | Open a session |
| `denied` | The user refused, or closed the window | Delete the key and offer a new scan |
| `expired` | Two minutes passed | Delete the key and offer a new scan |

Desktop saves the phone before it reports `approved`. Final states stay available for five minutes, in memory. If the app loses the final answer or gets `PAIRING_NOT_FOUND`, for example after a Desktop restart, it tries to open a session once. `DEVICE_NOT_LINKED` then means the link was not saved.

Repeating `POST /pair` with the same code and the same public key returns the existing request and its current `pairingId`, with 202, until that request reaches a final state. This covers a lost response. Any other use of a consumed code is `PAIRING_CODE_USED`. The app then also tries to open a session once, in case the used code was its own.

### What Desktop stores

The list of phones is a file readable only by its owner (`0600`) with device id, public key, name, link time and last access. The device id is `d_` followed by the first 32 hexadecimal characters of the SHA-256 of the public key's DER bytes. Desktop removes control characters and bidirectional formatting characters from the name. If nothing is left, the request is `INVALID_REQUEST`.

If the file cannot be read, the server must answer `UNAVAILABLE`. It must not answer `DEVICE_NOT_LINKED`, because that makes the app erase its data. Creating a new certificate removes all linked phones.

## Signatures

Keys are ECDSA on P-256 (`secp256r1`). The public key is sent as X.509 SubjectPublicKeyInfo in DER, with an uncompressed point. That is what Android's `publicKey.encoded` returns. It is always 91 bytes, or 122 base64url characters. The server refuses any other length, algorithm or curve, and any point that is not on the curve.

Signatures use SHA-256 and the ASN.1 DER format (`SHA256withECDSA` on Android, the default of `crypto.verify` in Node). The raw 64-byte format is refused. The statement is hashed once, by the signature algorithm.

A statement is ASCII text made of lines. Every line, including the last, ends with one LF byte (`0x0a`). There is no carriage return and no byte order mark. Values are written exactly as they appear in JSON or in the QR code, and the expiry is a decimal integer without leading zeros.

The pairing statement has five lines:

```text
bitcode-mobile-pair
1
<certificate fingerprint>
<pairing code>
<public key>
```

The session statement has six:

```text
bitcode-mobile-session
1
<device id>
<certificate fingerprint>
<challenge>
<challenge expiresAt>
```

The second line is the protocol version. The phone uses the fingerprint of the certificate it accepted for the connection. The server rebuilds the statement from its own certificate and stored values, and never from a statement sent by the phone.

The verification number is the first four bytes of the SHA-256 of the pairing statement, read as an unsigned big-endian integer, modulo 1,000,000, padded with zeros to six digits.

[signing.json](../tests/fixtures/mobile/signing.json) has a test certificate, a public key, both statements, their hashes, valid signatures and the expected number. ECDSA signatures differ each time, so test that a signature verifies and do not compare it with the example. `tests/mobile-protocol.test.mjs` verifies the vector with Node.

## Sessions

1. The app calls `POST /challenge` with its device id and receives a random 32-byte challenge that lasts 60 seconds.
2. It signs the session statement and calls `POST /session`.
3. The server uses up the challenge, whether or not the signature is valid. If it is valid, the server returns a random 32-byte token that lasts 60 minutes.

A challenge belongs to one device. Each device has at most three open challenges, and a new one replaces the oldest. A device has one valid token. A new session replaces it at once, and the stream opened with the old token closes with `replaced`.

Challenges and tokens live only in memory, on both sides, and are lost when the LAN server restarts. The app opens a new session when the token expires or after `TOKEN_INVALID`, then retries the original request once. It must open one session at a time and make its other requests wait for it. When a request fails with `TOKEN_INVALID`, the app opens a session only if the refused token is still its current one. Otherwise it retries with the current token. The Keystore key must be usable while the screen is locked, because the background service has to open sessions.

### Revocation

When the user revokes a phone, Desktop acts in this order:

1. It blocks the device in memory and drops its challenges and token.
2. It sends `closing` with reason `revoked` and closes the stream and connections.
3. It removes the phone and its request ids from the files.

If a file cannot be written, the block in memory stays and Desktop tells the user that the revocation is not saved. Until a later write succeeds, restarting Desktop links the phone again.

The server checks the token when a request arrives and again after reading the body, immediately before it executes a command. Revocation does not undo what the phone already did. A run it started continues, and the user can stop it on the computer.

On `revoked` or `DEVICE_NOT_LINKED` the app deletes its key, cached chats and queued messages, and shows that the phone is no longer linked. A connection failure or a fingerprint mismatch must not delete anything. A phone that is offline keeps its cached chats until it connects again. If it was the last phone and there is no password, the server does not start after Desktop restarts, so that phone may never learn that it was revoked.

## Routes

Unless noted, a route needs a token and has the common errors `INVALID_JSON`, `INVALID_REQUEST`, `TOKEN_INVALID`, `RATE_LIMITED`, `TOO_LARGE`, `UNSUPPORTED_MEDIA_TYPE`, `APP_TOO_OLD`, `ORIGIN_FORBIDDEN`, `PRIVATE_NETWORK_ONLY`, `INTERNAL` and `UNAVAILABLE`. All bodies are defined in [schema.json](../tests/fixtures/mobile/schema.json), and [exchanges.json](../tests/fixtures/mobile/exchanges.json) has an example of each.

| Route | Token | Success | Body limit | Specific errors |
| --- | --- | --- | --- | --- |
| `POST /pair` | No | 202 | 2 KiB | `PAIRING_CODE_INVALID`, `PAIRING_CODE_USED`, `PAIRING_CODE_EXPIRED`, `SIGNATURE_INVALID` |
| `POST /pair/status` | No | 200 | 1 KiB | `PAIRING_NOT_FOUND` |
| `POST /challenge` | No | 200 | 1 KiB | `DEVICE_NOT_LINKED` |
| `POST /session` | No | 200 | 2 KiB | `DEVICE_NOT_LINKED`, `CHALLENGE_INVALID`, `SIGNATURE_INVALID` |
| `GET /projects` | Yes | 200 | | |
| `GET /models` | Yes | 200 | | |
| `GET /chats` | Yes | 200 | | |
| `POST /chats` | Yes | 201 | 2 KiB | `PROJECT_NOT_FOUND`, `MODE_NOT_ALLOWED`, `MODEL_NOT_ALLOWED`, `REQUEST_ID_REUSED`, `OUTCOME_UNKNOWN` |
| `GET /chats/:chatId` | Yes | 200 | | `CHAT_NOT_FOUND` |
| `POST /chats/:chatId/messages` | Yes | 202 | 256 KiB | `CHAT_NOT_FOUND`, `CHAT_READ_ONLY`, `CHAT_BUSY`, `COMMAND_NOT_ALLOWED`, `RUN_UNAVAILABLE`, `REQUEST_ID_REUSED`, `OUTCOME_UNKNOWN` |
| `POST /chats/:chatId/options` | Yes | 200 | 1 KiB | `CHAT_NOT_FOUND`, `CHAT_READ_ONLY`, `CHAT_BUSY`, `MODEL_NOT_ALLOWED`, `SAT_NOT_ALLOWED` |
| `POST /runs/:runId/cancel` | Yes | 202 or 200 | 1 KiB | `RUN_NOT_FOUND` |
| `GET /events` | Yes | 200 | | `CHAT_NOT_FOUND` |

The controller gives phones one synchronous read method. It returns projects, chats or one chat with exactly the fields listed below, and the server calls it directly because `invoke` is asynchronous. The list of models, new chats, chat options, messages and stops go through `invoke` with the origin `device`. The controller has a separate allowlist for that origin and refuses everything else, such as `approval.*`, `finance.*`, `settings.*`, `mode.set` and `run.start`. `session.create` and `session.update` accept from a phone only the fields described here.

### Linking and session bodies

| Route | Request | Response |
| --- | --- | --- |
| `/pair` | `code`, `publicKey`, `deviceName` (1 to 64), `signature` | `pairingId` (16 random bytes), `state`, `expiresInMs`, `pollAfterMs` |
| `/pair/status` | `pairingId` | `state`, then `expiresInMs` and `pollAfterMs` while waiting, or `deviceId` once approved |
| `/challenge` | `deviceId` | `challenge`, `expiresAt`, `expiresInMs` |
| `/session` | `deviceId`, `challenge`, `signature` | `token`, `expiresInMs`, `desktopVersion` |

The `pairingId` lets its holder read the state of the request, so it is handled like the code and the token.

### Reading projects and chats

`GET /projects` returns `projects` and `truncated`. Each project has only `projectId` and `name`, which is the folder's own name without its location. The list has at most 200 projects, the most recently opened first.

`GET /chats` returns `cursor`, `chats` and `truncated`. It has the 100 most recently updated chats that are not archived and whose project is open on Desktop. A chat that is archived, deleted or in a closed project is `CHAT_NOT_FOUND` on the chat routes, and its runs are `RUN_NOT_FOUND`.

A chat has these fields and no others:

| Field | Meaning |
| --- | --- |
| `chatId`, `projectId`, `name` | Identity. The name has at most 80 characters |
| `mode` | `manual`, `assisted` or `unattended` |
| `state` | `idle`, `queued`, `running` or `awaiting_approval` |
| `runId` | The active run, or `null` when idle |
| `pending` | Requests waiting on the computer, as a list of `kind` and `count` |
| `canSend` | `false` for unattended chats. It does not say whether a run is active |
| `updatedAt` | Time of the last change |
| `lastRun` | `runId`, `outcome` and `endedAt` of the last finished run, or `null` if none finished since Desktop started |
| `sat` | Optional. The Sat that answers: `node`, `script`, `hash` or `merkle`, or `null` for the general agent. During a run it is the Sat of that run, otherwise the one selected in the chat. In a shared chat it is always the current owner, also while the run of the previous owner is stopping. The app treats a missing or unknown value as `null` |
| `shared` | Optional. `true` when the four Sats share the chat and `sat` owns the turn. Desktop leaves it out of the other chats, and the app treats a missing value as `false` |
| `model` | Optional. The id of the model chosen for the chat, or `null` when Desktop's settings decide or when the model is named by an absolute path. The app treats a missing value as `null` |

Desktop's run state `starting` is reported as `queued`. `pending` counts only the requests of the active run, and the state is `awaiting_approval` exactly when it is not empty. The controller must keep these rules:

- The first final state of a run sets its outcome and end time. Later changes are ignored.
- Ending a run closes its pending requests.
- A run stopped before its worker starts must not start the worker.

Names often repeat the start of the first message. Desktop must remove known provider keys from the whole text before it shortens it to a name, and again from the name it sends.

The kinds are `patch`, `command`, `network`, `egress`, `payment`, `install` and `other`. Any new kind on Desktop is `other` until this document changes. The phone never receives the request's id, digest, command, diff, destination, amount or expiry. The outcomes are `success`, `error`, `cancelled` and `interrupted`. The cause of an error is shown only on the computer, because error text can contain addresses and paths.

`GET /chats/:chatId` returns `cursor`, `chat`, `messages`, `hasOlder` and `partial`.

- `messages` is in chronological order. Each item has `role` (`user` or `assistant`), `text` and `truncated`. Tool output, system messages, tool names and messages without text are left out.
- A text has at most 50,000 characters. The list has at most 200 messages and 1,000,000 characters in total, keeping the newest. `hasOlder` says that older ones were dropped. Version 1 has no way to fetch them.
- `partial` is the answer being written: `runId`, `text` and `truncated`. It is `null` when nothing is being written. It contains only text of the chat's main agent. Text from delegated agents and model reasoning is never sent.

The server must flush the events it is holding back, call the read method and take `cursor` in one synchronous step, so that the snapshot includes every event up to the cursor and none after it. `GET /chats` follows the same rule.

### Models

`GET /models` returns `default`, `satDefaults`, `models` and `truncated`. A model has only `id` and `place`.

- `id` is the provider's name, a slash and the model's name, for example `ollama/qwen3-coder:30b`. It has at most 200 characters. Some local servers name a model by its file. Desktop leaves out a model named by an absolute path.
- `place` is `computer` when the model runs on this computer and `cloud` otherwise.
- `default` is the model Desktop uses when nothing else is chosen. `satDefaults` has the one for each Sat, which can differ. Either is `null` when that model cannot be used as described below or is named by an absolute path.

The list has the models served by the local servers configured on Desktop, then those of the cloud providers whose key is already saved on the computer. In local-only mode there are no cloud models. The response never says which keys are missing and has no address, key or error text. It holds at most 1,000 models. Asking a provider for its models can take a few seconds.

The phone cannot add a key or a provider. Naming a model that does not run on the computer and has no saved key is `MODEL_NOT_ALLOWED`, and so is any cloud model in local-only mode. Desktop does not check that the provider still offers the model.

### Creating a chat

The request has `requestId`, `projectId`, `mode`, `sat` and `model`. The mode is `manual` or `assisted`; `unattended` gets `MODE_NOT_ALLOWED` and any other value `INVALID_REQUEST`. `sat` is a Sat or `null` for the general agent. `model` is the id of a model or `null` for Desktop's default, which may be a cloud model. The phone cannot choose the name or the profile. Desktop names the chat from the first 48 characters of its first message, as described above.

The response has `duplicate` and `chat`. The first message is a separate request.

In `assisted` mode file edits run without confirmation, and commands covered by the project policy do too. The app must say so where the user picks the mode.

### Choosing the Sat and the model

`POST /chats/:chatId/options` has `sat` and `model`, with the same values as a new chat, and replaces both. If the chat's model could not be shown and was sent as `null`, a `null` that comes back leaves it as it is. The response has `chat`. The call can be repeated safely, so it has no `requestId`.

The choice applies from the next message. During a run the answer is `CHAT_BUSY` and nothing changes, except in a shared chat. An unattended chat returns `CHAT_READ_ONLY`. An RGB chat has no Sats: any Sat is `SAT_NOT_ALLOWED`, while the model can change.

In a shared chat a different `sat` is accepted during a run too: Desktop stops that run, closes its pending requests, and the next message belongs to the new Sat. A shared chat always has a Sat, so `null` is `SAT_NOT_ALLOWED`. A message that starts with `@node`, `@script`, `@hash` or `@merkle`, or has one after a space, also chooses the Sat, unless the project has a file with that exact name. Only Desktop can make a chat shared.

A model chosen on the phone also replaces the one Desktop's settings have for that Sat, in this chat only. If the user then chooses a model on Desktop, the last choice wins.

The app must say, where the user picks a model, that a cloud model receives the chat and the files the agent reads, and that the provider may charge for it.

### Sending a message

The request has `requestId` and `text`, from 1 to 32,768 characters and not blank. Text that starts with `/` after trimming is `COMMAND_NOT_ALLOWED`. The response has `duplicate`, `chatId` and `runId`. A 202 means the message is saved in the chat and the run exists. It does not mean the run has started.

An unattended chat returns `CHAT_READ_ONLY`. If a run is active in the chat, the answer is `CHAT_BUSY`, and Desktop does not save or queue the message. The controller must check the mode and the active run in the same synchronous step that registers the new run, after any asynchronous preparation.

Any failure while preparing the run, such as a missing sandbox, model provider or RGB node, is `RUN_UNAVAILABLE`, and nothing is saved. If saving the message itself fails, the server answers `INTERNAL` and must not leave the run active.

RGB chats accept messages from a phone. Payments the agent asks for still wait for confirmation on the computer.

### Stopping a run

The body is `{}`. The response has `runId` and `state`: `finished` with 200 if the run has ended by the time the server answers, which includes a run stopped while queued, otherwise `stopping` with 202. The call can be repeated safely. Stopping can take a few seconds, and the final outcome arrives in `chat.updated`. A phone may stop any run in a chat it can read, including one started on the computer or in an unattended chat. Desktop forgets its runs when it restarts, and they are then `RUN_NOT_FOUND`.

## Request ids and lost responses

`POST /chats` and `POST /chats/:chatId/messages` have a `requestId` so that the phone can repeat a request after a lost response. The app saves the id and the request before the first attempt and reuses both on every retry.

The server keeps a record for each device and request id in a file (`0600`) that survives restarts. The record has the id, a SHA-256 of the method, the full path and all body fields, the time, the state and the resulting ids. It does not contain the text. If the file cannot be read, both routes return `UNAVAILABLE`.

The server looks for the record after checking the token, limits and fields, and before checking the project, the chat, its mode or its active run.

1. Before executing, the server writes the record as `received`, atomically.
2. If the controller refuses the request before saving anything (`CHAT_BUSY`, `RUN_UNAVAILABLE` and the other expected errors), the server deletes the record. The same id can be tried again later.
3. If it succeeds, the server marks the record `done` with the resulting ids, then responds.
4. A repeat of a `done` request returns 200 with `duplicate: true` and the same ids. Nothing runs again. A repeated chat creation returns the chat as it is now, or `CHAT_NOT_FOUND` if it was deleted.
5. A repeat that arrives while the first is still executing waits for it and gets the same result.
6. If Desktop stopped between steps 1 and 3, or failed with an unexpected error, a repeat returns `OUTCOME_UNKNOWN`. The app rereads the chat, or the chat list after a creation, and asks the user whether to send again. A new attempt uses a new id.
7. The same id with a different path or content, including the same text for another chat, is `REQUEST_ID_REUSED`.

Records last 48 hours from receipt. The app must not repeat a request automatically more than 24 hours after its first attempt; after that it asks the user and uses a new id. These rules mean Desktop runs a request at most once while its record exists. They do not guarantee that it runs, and restoring an old copy of Desktop's files loses the protection.

### Messages waiting on the phone

Messages written while the phone is offline or while a run is active stay in a queue on the phone, at most 20 per chat. The user can see them and delete those that have never been attempted. The app reads the chat again before it starts sending. It sends one message at a time, oldest first, while the chat is `idle`.

The app stops the chat's queue and asks the user in any of these cases:

- a message is more than 24 hours old
- the run the message was waiting for did not end with `success`, or its outcome is unknown
- the chat's mode is not the one shown when the message was written
- the server returned an error with an action other than `retry_later`, `new_session` or `wait_idle`

A mode changed on the computer between the reread and the request is not detected, unless it is now `unattended`. The app never stops a run to make room for a message.

## Event stream

`GET /events` returns `text/event-stream` in UTF-8, without compression. The optional query `chat=<chatId>` adds the text of that chat while it is being written. Without it the stream carries only state changes, which is what the background service should use. A chat id is not a secret. Other query parameters are `INVALID_REQUEST`.

Each event is an optional `id` line, one `event` line, one `data` line with compact JSON, and an empty line, all ending in LF. [stream.sse](../tests/fixtures/mobile/stream.sse) has the exact bytes of a stream and [streams.json](../tests/fixtures/mobile/streams.json) has four cases.

| Event | Id | Data | App |
| --- | --- | --- | --- |
| `hello` | No | `protocol`, `desktopVersion`, `pingMs` | Always first |
| `resync` | Yes | `{}` | Read the chat list and the open chat again |
| `chat.updated` | Yes | `chat`, all fields | Insert or replace the chat |
| `chat.removed` | Yes | `chatId` | Remove the chat: it was deleted or archived, or its project was closed |
| `messages.changed` | Yes | `chatId` | If the chat is open, read it again |
| `message.delta` | Yes | `chatId`, `runId`, `text` (1 to 16,384) | Append to the partial answer. Only with `chat` |
| `ping` | No | `{}` | Restart the silence timer |
| `closing` | No | `reason`: `token_expired`, `revoked`, `replaced` or `shutdown` | See below |

No other controller event reaches the phone. The server builds each event from the listed fields and must not copy a controller payload and remove fields from it.

These actions must produce events, wherever they start:

| Event | Actions |
| --- | --- |
| `chat.updated` | Create, fork, rename by hand or by the model, change mode, move to another project, unarchive or reopen the project of a chat. Select a Sat or a model. Start a run, change its state or finish it. Open or close a pending request |
| `chat.removed` | Delete one or more chats, expire, archive, or close the project |
| `messages.changed` | Save a user message, save the agent's progress, compact the chat |

Creating and running a scheduled task counts as creating a chat and starting a run.

### Numbering and resuming

An event id is `<epoch>.<sequence>`. The epoch is 16 random hexadecimal characters, new every time the LAN server starts. The sequence starts at 1 and increases by at least one for each event. It is shared by all phones, so numbers can be missing in a stream that leaves some events out. The app must not treat a missing number as a loss. The connection delivers events in order, and the server detects what was lost between connections.

The server keeps the last 2,000 events or 2 MiB, whichever is smaller. When a stream opens it sends `hello` and then does one of the following:

- With a `Last-Event-ID` from this epoch that is still covered, it sends the later events that match the stream's `chat` option, then continues live.
- Otherwise it sends `resync` with the current id. This happens without the header, with another epoch, when the events are gone, and when the number is in the future or the value is malformed.

There must be no gap between the replayed and live events.

The app keeps an event's id for `Last-Event-ID` only after it has applied the event. For `messages.changed`, marking the chat as out of date is enough, as long as the mark lasts until the reread succeeds. After `resync` the app keeps no id, from that event or later ones, until the rereads succeed. If the connection drops before then, it reconnects without the header and gets another `resync`. The id can stay in memory.

When the app reads a chat or the list, it keeps the events that arrive meanwhile. It then replaces its copy with the response and applies only events after `cursor`, comparing the epoch for equality and the sequence as a number. If the epochs differ it reads again. When it opens a chat, the app opens the stream with `chat` first and reads the chat after `hello`.

After `messages.changed` the app keeps showing the partial answer until the reread returns. The next `message.delta` belongs to a new partial. Several `messages.changed` can be handled with one reread, at most one per second. A partial answer that Desktop did not save, for example because the run was stopped, disappears at the reread.

The server may join consecutive deltas for up to 100 ms and may merge `chat.updated` events for the same chat for up to 250 ms, sending the last state. A partial over 50,000 characters is marked `truncated` in the snapshot and sends no more deltas.

### Keeping the connection

The server sends `ping` every 25 seconds, and the interval is in `hello`. The app treats the connection as lost after 60 seconds without any bytes. It reconnects after 1, 2, 4, 8, 16 and then 30 seconds, with up to 20% random variation, and goes back to 1 second after a `hello`. It tries at once when the network returns or the user opens the app.

A phone has one stream. A new one replaces the old one, which receives `closing` with `replaced`, but only after the new request has passed every check. A request that fails leaves the old stream open. For `replaced` the app reconnects with the current token, unless it has already opened a newer stream. For `token_expired` it opens a session and reconnects, for `shutdown` it uses the normal delays and for `revoked` it follows [Revocation](#revocation). A stream closes when the token that opened it expires. `closing` may be missing if the connection or Desktop stops suddenly.

If more than 1 MiB is waiting to be written to a phone, the server closes the connection. The phone reconnects and either resumes or receives `resync`.

### Notifications

The app takes notifications from chat state, so that they also work after a resync. "Answer ready" appears when `lastRun` has an outcome of `success` and a `runId` not yet notified. "Your confirmation is needed on the computer" appears when the pending count goes from zero to more. The first list after linking sets the starting point and notifies nothing. If a run known to be active is gone and `lastRun` does not name it, its outcome is unknown: another run may have finished after it, or Desktop may have restarted. The app must not report it as interrupted. Notification text never includes chat content.

## Limits

A limit exceeded by a phone or an address returns `RATE_LIMITED` with `retryAfterMs` and `Retry-After`.

| Limit | Value |
| --- | --- |
| Failed `/pair`, `/pair/status`, `/challenge` and `/session` together | 5 in the last 60 seconds per address, then 60 seconds of refusal for those routes |
| `/pair/status` | 90 per minute per address |
| `/challenge` and `/session` | 20 each per minute per address |
| Requests with a token | 120 per minute per phone |
| New chats | 10 per minute per phone |
| Lists of models | 20 per minute per phone |
| Choices of Sat and model | 20 per minute per phone |
| Messages | 20 per minute per phone |
| Opening the stream | 30 per minute per phone |
| Time to send the headers, and then the body | 10 seconds each |
| Open connections | 64 per address and 256 in total |
| Answers not fully received, without the stream | 8 per phone |
| Time to receive an answer, without the stream | 30 seconds without progress, 5 minutes in total |

A failure is any answer with a status from 400 to 499, except 429 and `APP_TOO_OLD`. A success does not clear earlier failures. All limits per minute count the last 60 seconds, and counters are in memory. The table of addresses holds at most 1,000 entries. A request that is too slow is closed without an answer, and so is a connection over the limit. An answer that takes too long is cut off. `CHAT_BUSY` and duplicates count as messages.

## Errors

Every error has the same form. `message` is short English text for diagnosis. It must not repeat request content or contain paths, addresses, commands or internal error text. The app chooses its own wording from `code`. `RATE_LIMITED` adds `retryAfterMs` and `APP_TOO_OLD` adds `minAppVersion`.

```json
{"error":{"code":"RATE_LIMITED","message":"Too many requests","retryAfterMs":12000}}
```

| Code | Status | Action |
| --- | --- | --- |
| `INVALID_JSON` | 400 | `stop` |
| `INVALID_REQUEST` | 400 | `stop` |
| `COMMAND_NOT_ALLOWED` | 400 | `tell_user` |
| `APP_TOO_OLD` | 400 | `update_app` |
| `SIGNATURE_INVALID` | 401 | `stop` |
| `CHALLENGE_INVALID` | 401 | `new_challenge` |
| `TOKEN_INVALID` | 401 | `new_session` |
| `ORIGIN_FORBIDDEN` | 403 | `stop` |
| `PRIVATE_NETWORK_ONLY` | 403 | `tell_user` |
| `PAIRING_CODE_INVALID` | 403 | `scan_again` |
| `DEVICE_NOT_LINKED` | 403 | `unlink` |
| `CHAT_READ_ONLY` | 403 | `tell_user` |
| `MODE_NOT_ALLOWED` | 403 | `stop` |
| `MODEL_NOT_ALLOWED` | 403 | `tell_user` |
| `SAT_NOT_ALLOWED` | 403 | `tell_user` |
| `ROUTE_NOT_FOUND` | 404 | `update_desktop` |
| `PAIRING_NOT_FOUND` | 404 | `try_session` |
| `PROJECT_NOT_FOUND` | 404 | `reread` |
| `CHAT_NOT_FOUND` | 404 | `reread` |
| `RUN_NOT_FOUND` | 404 | `reread` |
| `METHOD_NOT_ALLOWED` | 405 | `stop` |
| `PAIRING_CODE_USED` | 409 | `try_session` |
| `CHAT_BUSY` | 409 | `wait_idle` |
| `OUTCOME_UNKNOWN` | 409 | `ask_resend` |
| `PAIRING_CODE_EXPIRED` | 410 | `scan_again` |
| `TOO_LARGE` | 413 | `tell_user` |
| `UNSUPPORTED_MEDIA_TYPE` | 415 | `stop` |
| `REQUEST_ID_REUSED` | 422 | `stop` |
| `RATE_LIMITED` | 429 | `retry_later` |
| `INTERNAL` | 500 | `retry_later` |
| `RUN_UNAVAILABLE` | 503 | `tell_user` |
| `UNAVAILABLE` | 503 | `retry_later` |

The app does the following for each action, which `errors.json` also lists:

| Action | App |
| --- | --- |
| `stop` | Show a generic error and do not retry. It is a bug |
| `tell_user` | Explain the reason. Retry only if the user asks |
| `update_app` | Show "Update the app" and stop all requests |
| `update_desktop` | Show "Update bitcode on the computer" |
| `scan_again` | Offer a new scan |
| `try_session` | Try to open a session once, then offer a new scan |
| `new_challenge` | Ask for a new challenge, once |
| `new_session` | Open a new session, then retry once |
| `unlink` | Delete local data and offer a new link |
| `reread` | Read again the list that contained the missing item |
| `wait_idle` | Keep the message and read the chat again. If it is `idle`, retry after one second, otherwise wait until it is |
| `ask_resend` | Read again and ask the user whether to send a new request |
| `retry_later` | Wait `retryAfterMs`, or use the reconnection delays. After `INTERNAL`, at most three times |

An unknown code follows its status: 5xx as `INTERNAL`, anything else as a stop. A body that is not in this form, on a connection with the right fingerprint, is treated as `ROUTE_NOT_FOUND`. Desktop releases without this protocol answer that way.

The checks run in this order: source address, `Origin`, protocol version and app version, route and method, limits per address, token, limits per phone, body size and format, fields, then the action itself.

## Versions

The version is in the path, in the QR code and in both signed statements. Adding a route, an optional response field or a new event keeps version 1. Changing a statement, removing a field or changing its meaning needs a new version.

- Desktop has a minimum app version. An older app gets `APP_TOO_OLD` on every route, including linking.
- If Desktop drops version 1, it keeps answering `/api/v1` with `APP_TOO_OLD`.
- If the app asks for a version Desktop does not know, it gets `ROUTE_NOT_FOUND` and shows "Update bitcode on the computer". `Bitcode-Protocols` says which versions it can use.

An app that is too old keeps its key and data, so updating it does not require a new link.

## Phone wallet

Status: Desktop and the app implement both parts from 1.4, version 1.3 neither. The parts can be released separately:

| Part | Feature name | Content | Examples |
| --- | --- | --- | --- |
| A | `wallet.read` | Balances and movements, read only, and the encrypted copy | [wallet-read](../tests/fixtures/mobile/wallet-read) |
| B | `wallet.propose` | Payment proposals, signed on the phone | [wallet-propose](../tests/fixtures/mobile/wallet-propose) |

Each folder has its own `schema.json`, `exchanges.json`, `errors.json`, `events.json` and `invalid.json`. In `invalid.json`, `refusedBy` is `schema` when the schema refuses the value and `rule` when the receiver has to check it in code. A schema name with a prefix, such as `mobile#ErrorResponse`, is in another schema: `mobile` is the main one.

Part A has no route or event that asks the phone to do anything, so it cannot start a payment. A release with part A alone must not announce `wallet.propose`, answers `ROUTE_NOT_FOUND` on the routes of part B and refuses the field `acceptsProposals`.

### Finding out what Desktop supports

The `hello` event gains an optional `features`, a list of names. The app ignores names it does not know and treats a missing list as empty. It must not call a wallet route before a `hello` of the current connection has named its feature. `wallet.propose` counts only together with `wallet.read`.

| App | Desktop | Result |
| --- | --- | --- |
| 1.3 | 1.4 | The app ignores `features` and never calls the wallet routes. Desktop has no state for that phone, shows it as not shared and cannot send it a proposal. Everything else works as before |
| 1.4 | 1.3 | `hello` has no `features`. The app makes no wallet request and says that sharing needs a newer Desktop. Chats keep working |
| With part A | With parts A and B | The phone never sends `acceptsProposals`, so Desktop creates no proposal for it |
| With parts A and B | With part A | The app sees only `wallet.read` and leaves out `acceptsProposals` |

The minimum app version does not change. In app 1.3 `ROUTE_NOT_FOUND` stops every request to the computer. In 1.4 this answer on a `/wallet/` route, for example after Desktop was downgraded, must turn off only the wallet features until the next `hello`.

### Rules for both parts

- The phone has three switches: sharing, copies and proposals. All are off at first and after every new link. Desktop can neither turn them on nor ask for them.
- Sharing covers the Wallet page and the agent. Before turning it on, the phone lists what leaves it and says that the agent on the computer can read it, and that with a cloud model balances and movements also leave the computer.
- Requests and answers need a token and follow the checks, headers and common errors of the other routes. Desktop takes the phone's identity from the token. No body has a device id.
- The phone never sends a receiving address, a transaction id, the recovery phrase, a key, a password, a server address or a wallet file that is not encrypted. Unknown fields are `INVALID_REQUEST`, so one added by mistake is refused.
- Amounts are strings of decimal digits in whole base units: sats for bitcoin, the smallest unit for a token. There is no sign, decimal point or leading zero. The maximum is 2100000000000000 for bitcoin and 18446744073709551615 for a token. Neither side may convert them to a floating point number.
- An asset is `btc` or the full RGB contract ID as rgb-lib prints it, with `rgb:` and hyphens. IDs are compared character by character. A shortened ID is never sent, not even as a label.
- Each device decides by itself whether a token is verified. The messages have no field for it, and neither side may copy the other's answer or present it as its own. Ticker and name come from whoever issued the token: the receiver removes invisible and bidirectional characters before showing them or passing them to a model.
- `receivedAt`, `createdAt` and `expiresAt` use the computer's clock. `at` of a movement and `madeAt` of a copy come from the phone or from the chain: they are for display and no decision may depend on them.

| Route | Part | Success | Body limit | Limit per phone | Specific errors |
| --- | --- | --- | --- | --- | --- |
| `PUT /wallet/state` | A | 200 | 64 KiB | 30 per minute | |
| `PUT /wallet/backup` | A | 201 or 200 | 7 MiB | 6 per minute | `COPY_WALLET_LIMIT` |
| `GET /wallet/backup` | A | 200 | | 12 per minute | `COPY_NOT_FOUND` |

These requests also count toward the 120 per minute of the phone. The files Desktop writes for them have permissions `0600` and are written atomically. If one cannot be read or written the answer is `UNAVAILABLE`, never an empty result.

| Code | Status | Action |
| --- | --- | --- |
| `COPY_NOT_FOUND` | 404 | `reread` |
| `COPY_WALLET_LIMIT` | 409 | `tell_user` |

### Part A: sharing balances and movements

`PUT /wallet/state` replaces everything Desktop has about the wallet of that phone. With sharing on, all these fields are required:

| Field | Value |
| --- | --- |
| `sharing` | `true` |
| `revision` | Integer from 1. The phone saves it and increases it before every new body |
| `walletId` | 16 random bytes, created on the phone when the wallet is created or restored. It is not derived from the keys |
| `network` | `mutinynet` |
| `refreshedAgoMs` | Time since the wallet last finished a refresh, or `null` if it never did |
| `assets` | From 1 to 50, `btc` first, no duplicates. Each has `assetId`, `ticker` (32), `name` (64), `precision` (0 to 18), `spendable`, `incoming` and `reserved`, which is `0` for a token |
| `assetsTruncated` | `true` if some tokens were left out |
| `movements` | At most 50, newest first, no duplicates. Each has `id`, `assetId`, `direction` (`in` or `out`), `amount`, `state` (`pending`, `confirmed`, `failed` or `uncertain`) and `at` |
| `latestCopy` | `copyId` of the last copy that this wallet stored on Desktop, and `outdated`, or `null` |

The asset of every movement must be in `assets`. The phone leaves out movements of tokens it left out, and movements of kind `reserve`, which only move sats inside the wallet. It sends no fees.

The wallet engine uses the transaction id as the id of some movements. The phone must not send that id. It sends the first 16 bytes of an HMAC-SHA256 of it, with a random key created when sharing is turned on and deleted when it is turned off.

With sharing off the body is only `{"sharing":false,"revision":42}`. Desktop deletes the balances and movements and keeps the revision.

The answer has `sharing`, `revision` and `receivedAt` of what Desktop now holds. Desktop applies a body only if its revision is higher than the stored one, and saves it before answering. A repeat, or an older body that arrives late, changes nothing and gets 200 with the stored values. A late state therefore cannot turn sharing on again. After a lost answer the app sends its current state with the current revision, and it has one state request open at a time.

The app sends the state after `hello` and after a change, at most once every 10 seconds. When the user turns sharing off it stops sending at once and repeats the `false` body at each connection until Desktop confirms. Until then the screen says that the computer still has the old data.

A state does not expire. Desktop shows its age, computed as `receivedAt` minus `refreshedAgoMs`, and never presents these funds as its own or adds them to its balance.

In `wallet.overview` ([contract](plans/desktop-wallet-contract.md)) the state becomes `phone` as follows:

| Overview | Source |
| --- | --- |
| `status` | `shared` with a state, `not_shared` without, `not_linked` without phones, `unavailable` if the files cannot be read |
| `at` | `receivedAt` minus `refreshedAgoMs`, or `null` |
| `source`, `verification` | Decided by Desktop from the contract ID |
| `contract` | `null` for bitcoin. For a token only `imitates` has a value, decided by Desktop from ticker and name. `issued` and `createdAt` are `null` |
| `feeSats`, `txid`, `proposalId` | `null` |
| `canClose` | `false` |
| Movement `ticker`, `precision` | From the entry in `assets` |
| Movement `state` | `pending` is `confirming`, `confirmed` is `done`, the others keep their name |

### Part A: encrypted copy

`PUT /wallet/backup` stores one copy:

| Field | Value |
| --- | --- |
| `walletId` | As above |
| `madeAt` | When the phone made the copy |
| `sha256` | Hash of the encrypted bytes |
| `data` | The encrypted bytes in base64url, at most 5 MiB (5,242,880 bytes) before encoding |

The phone encrypts the copy before it leaves the wallet module. Desktop checks the canonical form, the size and the hash, and a mismatch is `INVALID_REQUEST`. It cannot tell whether the bytes are encrypted, so that check belongs to the app. The password never reaches Desktop, and the copy does not contain the recovery phrase.

The answer has `copyId`, `receivedAt` and `duplicate`. The `copyId` is `c_` followed by the first 32 hexadecimal characters of the hash. Desktop answers only after the file is safely on disk, with 201 for a new copy. If it still has the same bytes from this phone, it answers 200 with `duplicate: true` and the first `receivedAt`. The app marks a copy as stored only after one of these answers.

Desktop keeps the three most recent copies of each wallet of a phone, by `receivedAt`, and deletes an older one only after the new one is saved. The copies of a new wallet therefore never push out those of the old one. It keeps copies of at most two wallets per phone. A copy of a third is refused with `COPY_WALLET_LIMIT` and nothing is deleted: the app says that the user has to delete the copies of one wallet on Desktop first. Desktop chooses the file names. Copies do not expire.

The size limit is provisional until real copies have been measured.

This route has 60 seconds to receive the body instead of 10. The app checks the size before sending, because a refused body over 1 MiB can end in a closed connection without an answer. A copy that is too large stays available as a file on the phone.

`GET /wallet/backup` returns `copies`, newest first, without the data. Each has `copyId`, `walletId`, `origin`, `madeAt`, `receivedAt`, `bytes`, `sha256` and `outdated`. `GET /wallet/backup?copy=<copyId>` returns `copy` and `data`. Any other query is `INVALID_REQUEST`. Both can be repeated freely.

- `origin` is `this_phone`, or `other_phone` for copies that the user has released on Desktop to this phone. A reinstalled app or a new phone has a new device id and sees no copy until then. Desktop releases the copies of one removed phone at a time, so the list has at most 12 copies: six of its own and six released.
- `outdated` is `true` when the phone has stored a newer copy of the same wallet or reported changes in `latestCopy`, `false` when the last report said there were none, and `null` when Desktop does not know. Desktop saves the last report next to the copy, so the warning survives when the state is deleted.

Before restoring, the app checks the hash and warns if `outdated` is not `false`. `false` is only as recent as the last report, so the wallet still compares the copy with the chain and blocks itself on a contradiction. Restoring also needs the 12 words and the password, typed on the phone.

#### Automatic copies

The user types the password once, when turning copies on. The phone derives the key for the copies from it and keeps only that key, protected by Android Keystore. It does not keep the password. Turning copies off deletes the key. Every copy uses a new nonce, also when the wallet has not changed. Restoring never uses the stored key: it always asks for the password and the 12 words.

### Part A: removing the phone

Revoking a phone deletes its state and its revision after step 2 of [Revocation](#revocation). Its encrypted copies stay on the computer, because a lost phone is when they are needed, until the user deletes them on Desktop. A phone linked later, or the same one after a reinstall, can read them only after the user has released them to it on Desktop. A new certificate has the same effect on every phone.

On `revoked` or `DEVICE_NOT_LINKED` the app turns the three switches off and deletes the revision, the key of the movement ids and the key of the copies. It must not delete the wallet, its history or the phrase.

### Part B: proposals

The agent on the computer proposes a payment from the phone's wallet. The phone checks it, computes the fee, asks the user and signs. Desktop has no message that approves or signs, and an outcome is a report, never an instruction.

| Route | Success | Body limit | Limit per phone | Specific errors |
| --- | --- | --- | --- | --- |
| `GET /wallet/proposals` | 200 | | 30 per minute | |
| `POST /wallet/proposals/:id/outcome` | 200 | 1 KiB | 30 per minute | `PROPOSAL_NOT_FOUND`, `PROPOSAL_CLOSED`, `PROPOSAL_EXPIRED` |

| Code | Status | Action |
| --- | --- | --- |
| `PROPOSAL_NOT_FOUND` | 404 | `reread` |
| `PROPOSAL_CLOSED` | 409 | `reread` |
| `PROPOSAL_EXPIRED` | 410 | `reread` |

The state with sharing on gains an optional `acceptsProposals`, which the app sends only to a Desktop with `wallet.propose`. Missing means `false`. It has its own switch on the phone, off at first, and turning sharing off turns it off too.

Desktop creates a proposal only for its [phone wallet](#the-phone-wallet-on-desktop), and only if all of these hold: the phone is linked, its last state has `acceptsProposals: true`, it has no proposal in state `open`, `signing` or `uncertain`, and the chat is not unattended. Desktop checks this and saves the proposal in one step, before announcing it.

`GET /wallet/proposals` returns `proposals`, with one item or none. It lists the proposal in state `open` or `signing` that belongs to the calling phone. When there is none, or proposals are not accepted, the list is empty.

| Field | Value |
| --- | --- |
| `proposalId` | UUID version 4 created by Desktop and never reused |
| `chatId`, `chatName` | Chat that made the proposal. The name has the limits and cleaning of [Reading projects and chats](#reading-projects-and-chats) |
| `assetId` | `btc` or the full contract ID. There is no ticker or verification: the phone uses its own |
| `amount` | Whole base units, at least 1 |
| `destination` | Bitcoin address or RGB invoice, 14 to 2,048 printable ASCII characters without spaces. A BIP21 link is refused, because it can carry a second amount. Desktop takes only an address for `btc` and only an invoice for a token |
| `reason` | Text from the agent, 1 to 280 characters, not blank, without control or bidirectional characters |
| `state` | `open` or `signing` |
| `createdAt`, `expiresAt`, `expiresInMs` | The proposal lasts 10 minutes. The phone uses only `expiresInMs`, counted from the arrival of the answer |

There is no fee field. The destination is the one address in this protocol. It is the recipient's, goes from the computer to the phone inside TLS, and is never sent back.

#### Event

`wallet.proposal` has an id and the data `proposalId` and `state`: `open` for a new proposal, `closed` when it can no longer be signed. It is sent and replayed only to the phone the proposal belongs to. The app answers `open` with `GET /wallet/proposals`, and also reads it after `hello` and `resync` when it accepts proposals. The notification says only that there is a proposal to check, without amount, recipient, chat or reason. App 1.3 ignores the event.

#### Checking and signing

1. The phone reads the proposal and saves it by id. If the id is known with different content, it refuses it with `PROPOSAL_CHANGED`.
2. The wallet prepares the payment as it does for one typed by the user, with its own checks and fee. The screen shows the origin chat, the full recipient, the amount, the fee, its own verification of the token and a warning if the recipient is new. Chat name and reason are plain text, marked as written by the agent.
3. When the user presses Confirm, the phone saves the id as `signing` and reports `signing`. It continues only after a 200, so a payment cannot be signed while the computer is unreachable. Without an answer, or with an error, it does not sign and can repeat the report until the proposal expires.
4. It saves that the payment has been handed to the wallet, then asks for the fingerprint or the PIN and signs once. If either save fails, it does not sign.
5. It saves the result and reports it, repeating at every connection until Desktop answers.

An id that has gone past step 4 is never signed again, whatever Desktop sends. After a restart, an id saved only as `signing` is reported as `failed` with `INTERRUPTED`. An id handed to the wallet takes its result from the history, and is `uncertain` if the history cannot prove one. The phone keeps ids and results for at least 30 days, longer while a result is not delivered or is `uncertain`.

Two proposals with different ids are two payments. The phone must warn when recipient, amount and asset equal those of a payment sent or in doubt in the last 24 hours.

#### Outcome

The body is `{"state":"sent"}`, or `{"state":"failed","code":"INSUFFICIENT_FUNDS"}`. The codes are the ones in `OutcomeRequest` of the schema. There is no free text, transaction id or fee. The answer has `proposalId`, `state` and `duplicate`.

| State | Meaning | Accepted after |
| --- | --- | --- |
| `signing` | The user pressed Confirm and nothing has been signed | `open`, before `expiresAt` |
| `sent` | Handed to the network. It can still fail to confirm | `signing`, `uncertain` |
| `rejected` | The user refused, or cancelled the fingerprint | `open`, `signing` |
| `expired` | Time ran out before signing | `open`, `signing` |
| `failed` | Nothing left the phone, or the payment has failed for good | `open`, `signing`, `uncertain` |
| `uncertain` | It may have left | `signing` |

[transitions.json](../tests/fixtures/mobile/wallet-propose/transitions.json) lists every pair. Reporting the current state again returns 200 with `duplicate: true` and changes nothing. Any other report on a closed proposal is `PROPOSAL_CLOSED`, or `PROPOSAL_EXPIRED` if it had expired. An id that Desktop does not know, or that belongs to another phone, is `PROPOSAL_NOT_FOUND`. Desktop saves a report before answering.

At `expiresAt` Desktop closes a proposal that is still `open`. It does not expire one in `signing` or `uncertain`: until the phone reports, the chat reads "to be checked" and no other proposal can be made for that phone. The user can close it on Desktop after one hour. Closing says nothing about the payment: later outcomes are still accepted and recorded, but a `signing` is refused with `PROPOSAL_CLOSED`, even a repeated one. Desktop keeps closed proposals for 30 days.

Desktop withdraws a proposal that is still `open` when its chat is deleted or archived, when its project is closed, or when the user asks for it on Desktop. The phone then gets `closed`, and `signing` is refused with `PROPOSAL_CLOSED`.

#### Turning proposals off and removing the phone

When a state arrives with `acceptsProposals` false or sharing off, Desktop withdraws the `open` proposal. One in `signing` or `uncertain` still accepts its outcome.

Revoking the phone withdraws the `open` proposal too. Revocation does not undo a payment that the user has already confirmed. The phone can no longer report it, so the chat reads "to be checked on the phone". The app deletes proposals that were never confirmed and keeps the record of the others with the wallet.

### The phone wallet on Desktop

Several phones can share at the same time, but Desktop has one "phone wallet". The user can choose it on Desktop among the linked phones. Without a choice it is the phone that has been sharing for the longest time. The Wallet page shows that phone, the agent reads it, and new proposals go to it. The other phones are not told.

Changing the choice does not move a proposal: one already made stays with its phone and keeps its rules. A choice ends when that phone is removed. A chosen phone that stops sharing stays chosen, and the page shows it as not shared.

The agent can read the shared data and propose a payment. It cannot turn anything on, choose the phone, delete or release copies, or withdraw or close a proposal. Neither can the shell it uses. Desktop accepts those commands only from its own window. An unattended chat can neither read the phone wallet nor propose.

## Address and certificate changes

If the computer's address changes, the app tries the addresses it knows and lets the user type a new one. The fingerprint and the key stay the same, so no new link is needed. A different certificate at a known address is reported as a different computer and requires a new QR code. The app must not offer to accept it.

The certificate lasts 825 days, but the app ignores its dates. Browsers using the password page do check them. If Desktop creates a new certificate, every phone needs a new link.

## Privacy

Pairing codes, pairing ids, challenges, signatures, tokens and message text must not appear in URLs, logs, crash reports or analytics on either side. Logs may contain the route pattern, status, error code and duration.

No structured field contains a local path, command, diff, digest or amount, except the amounts and copy hashes of the [phone wallet](#phone-wallet) routes. Chat text is different. It is what the user and the model wrote, so it can contain paths, file contents, commands, amounts or passwords that someone pasted. Desktop replaces only the provider keys it knows. A key split between two deltas can get through, and so can part of a key in a chat name created by an older version. TLS and the fingerprint protect that text on the network. After that it is as safe as the phone and the computer that show it.

A `projectId` is derived from a hash of the project's path. It does not reveal the path, but someone who guesses a path can check the guess.

The app encrypts the chats it caches and the queue, keeps both out of Android backups and hides its content in the recent apps view.

## Threats

What the design protects against:

- Someone on the same network can see that the phone and the computer communicate, when, and how much. They cannot read or change the content without the certificate's private key. A server with another certificate is refused before the app sends anything.
- Someone who copies the list of linked phones gets public keys, which do not open a session.
- A captured session signature is tied to one device, one certificate and one challenge that is used once.
- A phone, or someone holding its token, cannot approve requests, make payments, change settings or send to an unattended chat, because Desktop refuses those calls.

What it does not protect against:

- Photographed QR code. Whoever scans it first can request the link. The confirmation, the name and the number help the user notice, because their own phone shows `PAIRING_CODE_USED` and no number. A user who confirms without checking links the wrong phone.
- Relayed QR code. An attacker who can make the user scan another QR code, and who also has the real one, can stand between the two during linking. There are only a million numbers, so an ordinary computer can also find a key that gives the same six digits in the time available. The number helps catch mistakes and does not stop this attack. The user has to scan the code directly from their own computer's screen.
- Stolen phone that is unlocked. The app lock slows access, but an attacker who gets past it can read chats, create them, send messages and change files through `assisted` mode until the phone is revoked. They can also choose a cloud model whose key is saved on the computer, which sends it the chat and can cost money. A revoked phone that stays offline keeps the chats it has cached. The server cannot tell whether the app lock was used.
- Compromised phone. Keystore keeps the key from being exported where the hardware supports it. Malware that controls the app can still use the key and read the screen.
- Another process of the same user on the computer. It can read the certificate's private key and the chats, add a phone to the list or change Desktop's files. The `0600` permission stops other users only.
- Denial of service. Any device on the network can use up connections or trigger the limits for its own address.
- Port forwarding. The address checks refuse public sources, but a router or proxy that rewrites the source address makes a remote connection look local.
- Shared balances. Anyone with access to the user's account on the computer can read them. Amount and time can be enough to find a transaction on a public chain, even without its id.
- Shared data and cloud models. When the agent uses a cloud model, the balances and movements it reads go to that provider.
- Copies on the computer. Someone who takes one can try passwords on it without limits, and Desktop can delete a copy or return an older one. The words are still needed to spend.
- Misleading proposals. A compromised computer, or a file that influences the agent, can propose any recipient with a convincing reason. The phone can show what will be signed, and only the user can tell whether it is right.
- Content that influences the model. Text in a chat or a project can lead the agent to act within its mode, whether the message came from the phone or the computer.
