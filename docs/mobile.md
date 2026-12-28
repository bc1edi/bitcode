# bitcode for Android

This page is about the chats. The app also has a wallet of its own for test
bitcoin and USDT, described in [The wallet in the Android app](mobile-wallet.md).

The Android app is a remote control for bitcode Desktop on your home network. The
agent, the models, your files and the wallets of Desktop stay on the computer. The phone
shows your chats and lets you write to them.

The chats need bitcode Desktop 1.2.0 or later. Sharing the phone wallet with Desktop
needs 1.4.0 or later on both. The APK and the Desktop packages
are in the [releases](https://github.com/bc1edi/bitcode/releases).

## What it does

The app lists the 100 most recently updated chats that are not archived and whose
project is open in Desktop. It opens a chat, sends messages, shows the answer
while it is written and stops a run, including one started on the computer. It
starts chats in Manual or Assisted mode in an open project, with their first
message. You choose who answers, bitcode or one of the Sats, and with which
model: when you start a chat, later by tapping its name, or once for all new
chats in the settings. Chats that wait for you come first, and the search looks at the names of
chats and projects.

Messages you write while the computer is unreachable, or while bitcode is still
answering, wait in a queue on the phone. The app can notify you when an answer is
ready or when the computer needs your confirmation. It is available in English
and Italian.

## What it does not do

You cannot approve or deny the requests of the computer from the phone. File changes,
commands, payments from the wallets of Desktop and the other requests are decided on
the computer; the phone only says how many are waiting and of what kind. Payments
from the phone's own wallet are the opposite: the agent can
[propose one](mobile-wallet.md#payments-proposed-by-the-agent), if you allow it, and
only the phone can sign it.

The phone does not receive your files, diffs, tool output or model reasoning, and
it has no wallet, node or settings pages for the computer. It cannot choose the
name of a new chat, and you cannot type a provider key on it. Messages are text only, commands that start with
`/` are refused, and Unattended chats are read-only.

It works on the local network only. There is no relay or cloud account, and no
iPhone version.

In an Assisted chat, a message sent from the phone can change files without
asking you first, and run the commands the project already allows. In Manual mode
the computer asks before files change.

## Models in the cloud

The app offers the models served on the computer and those of the cloud
providers whose key is already saved there. The keys never reach the phone. If
Desktop is set to local models only, the app shows no cloud models.

With a cloud model, the text of the chat and the files bitcode reads leave the
computer, and the provider may charge you. **Same as the computer** follows the
settings of Desktop, so it can also be a cloud model; the app says so when it is.

## Requirements

- Android 7.0 or later.
- bitcode Desktop 1.2.0 or later, running on the computer. Closing the window
  to the tray is fine.
- The phone and the computer on the same home network.
- A private IPv4 address on the computer: `10.x.x.x`, `172.16.x.x` to
  `172.31.x.x`, or `192.168.x.x`. The app refuses any other address.
- `openssl` on the computer, used once to create the certificate.

## Install the APK

Download `bitcode-android-1.4.0-arm64-v8a.apk` and `SHA256SUMS-android` from the
[release](https://github.com/bc1edi/bitcode/releases/tag/v1.4.0), then check the
file:

```sh
sha256sum -c SHA256SUMS-android
```

The APK is signed with a certificate whose SHA-256 fingerprint is
`06a01e5861ec995bc7626d34951ea373ba55d7c2800bde5d6f41a86598efce95`. You can
read it with `apksigner verify --print-certs` from the Android build-tools.

### Build it yourself

You need Node 22.13 or later, JDK 17 and the Android SDK with build-tools 36.0.0,
with `ANDROID_HOME` pointing to it. From the repository:

```sh
(cd mobile && npm ci --ignore-scripts)
npm run build:apk -- --debug-sign
```

The build installs no missing SDK parts. If it stops because one is missing,
install it with the SDK manager, or add `--sdk-download`.

The file is `artifacts/mobile/bitcode-android-1.4.0-arm64-v8a-debug-signed.apk`,
for the 64-bit ARM processor of current phones. For an emulator on a PC add
`--abi x86_64`. `--debug-sign` signs with the public debug key of the Expo
template: use this APK to try the app, not to distribute it. Without the option
the APK is unsigned and Android does not install it.

To install, copy the file to the phone and open it. Android asks you to allow
installation from the app you opened it with. With USB debugging enabled you can
use `adb install` followed by the path of the file instead. Android refuses to update an app with
a copy signed with a different key; unlink the phone and uninstall the old copy
first.

## Link the phone

On the computer:

1. In the sidebar, open **More**, then **Remote access**.
2. Under **Mode**, choose **Local network**.
3. In **Phones**, press **Link a phone**. A QR code appears. It lasts five
   minutes and works for one phone.

On the phone, connected to the same network:

4. Open bitcode and press **Scan the QR code**.
5. Press **Allow camera**. The app uses the camera only to read the code.
6. Point the camera at the computer screen. Both screens now show a six-digit
   number.

Back on the computer:

7. In **Link this phone?**, check the name, the address and the number. Press
   **Confirm** only if the number matches the one on the phone, otherwise press
   **Deny**. You have two minutes.

The phone then shows **Phone linked** and your chats. Scan the code straight from
your own screen. Do not photograph it or send it to anyone, and do not confirm a
request you did not start. You can link up to eight phones.

If the computer gets a new address later, open **Settings** on the phone, press
**Address** and type the new one. It is shown on the Remote access page. You do
not need a new code.

## Notifications and battery

**Stay connected in the background** is on by default. Android shows a permanent
notification, "Connected to the computer" or "Reconnecting to the computer", and
on Android 13 or later asks for permission to send notifications.

The app sends three kinds of notification: "Answer ready", "Your confirmation is
needed on the computer" and, if you accept payment proposals, "There is a payment
proposal to check". None contains chat text, the name of a chat, an amount or a
recipient. A run
that fails or is stopped does not notify you.

To do this the app keeps a connection to the computer open. The computer sends a
small signal every 25 seconds, and when the connection drops the app retries,
slowing down to about once every 30 seconds. That goes on while you are away from
home. We have not measured the effect on the battery.

To save battery, turn the option off in **Settings**. The app then disconnects
when you leave it and sends no notifications.

The app does not start by itself when the phone restarts. Open it once to get
notifications again.

### Xiaomi and HyperOS

Some phones stop background apps to save battery. If notifications stop on a
Xiaomi, Redmi or POCO phone, these settings are worth trying. We have not tested
them on such a phone, and the names change between versions.

- In Android settings, open the list of apps, choose bitcode and turn on
  **Autostart**.
- On the same page, set the battery saver for bitcode to **No restrictions**.
- In the recent apps screen, lock bitcode so that "clear all" leaves it open.

## Lost or stolen phone

Revoke it on the computer as soon as you can:

1. Open **More**, **Remote access**, with **Local network** selected.
2. In **Phones**, press **Revoke** next to the phone and confirm.

The phone loses access right away. Desktop deletes the wallet balance it shared but
keeps its encrypted copies until you delete them on the Wallet page. A run it already started continues, and you
can stop it on the computer. If Desktop says the revocation was not saved, press
**Try again** before you restart bitcode.

When the revoked phone next reaches the computer, it deletes its key, saved chats,
queued messages and drafts. A phone that stays offline keeps what it has saved. If it
was your only phone and you use no password for the web page, the local server
does not start again after you restart bitcode, so that phone may never learn it
was revoked.

The app lock asks for your fingerprint, face or phone PIN when you open the app
after five minutes in the background, and each time you reopen it after closing it
from the recent apps. It is on by default if the phone has a screen lock. Someone
who gets past it can read your chats and write to them, which in Assisted mode
changes files, until you revoke the phone. They can also pick a cloud model
whose key is on the computer, which can cost you money.

## Common problems

| Message | What to do |
| --- | --- |
| This is not a bitcode code. Find it in Desktop, under Remote access. | Scan the code shown by **Link a phone**. |
| The code has expired. Create a new one on the computer. | Press **New code** on the computer and scan again. |
| The code was already used. If it wasn’t you, deny the request on the computer. | Deny any request you do not recognise, then create a new code. |
| Request expired | Nobody confirmed within two minutes. Create a new code. |
| Can’t reach the computer | Check that the computer is on, bitcode is open, Remote access is set to Local network and both devices are on the same network. Then press **Try again**, or **Change address**. |
| bitcode can’t answer | Open Remote access in Desktop and look for an error. |
| The certificate is different | Another computer answers at that address, or the certificate was created again. If the computer is yours, press **Unlink this phone** and link it again. |
| Update the app | The computer needs a newer app. Saved chats stay on the phone. |
| Update bitcode on the computer | The installed Desktop does not support this app. |
| Chat not available | The chat was deleted or archived, or its project is closed in Desktop. |
| The computer can’t start the answer. Choose another model, or check it in Desktop. | Tap the name of the chat and choose another model, or check it on the computer. |
| This model is not ready on the computer. Choose another one. | Its key was removed, or Desktop now allows local models only. |
| Not sent: it has been queued for more than 24 hours. | Press **Send anyway** or **Delete**. |
| Not sent: the previous answer did not finish. | Read the chat, then press **Send anyway** or **Delete**. |
| Not sent: it is unclear how the previous answer ended. | Read the chat, then press **Send anyway** or **Delete**. |
| The computer may have received it. Check the chat before sending it again. | Look for your message in the chat before pressing **Send again**. |

If the phone cannot reach a computer that is on, a firewall may be blocking the
port (7341 unless you changed it), or the router may keep devices apart, as many
guest Wi-Fi networks do. On the computer, "The port is already in use. Choose
another one." is fixed by changing **Port** under **Local server**.

## Data and privacy

The phone talks to your computer over HTTPS and accepts only the certificate
whose fingerprint was in the QR code. The app has no analytics or crash reporting
package, and over-the-air updates are turned off. A link in a chat opens in your
browser only after you confirm.

Saved on the phone:

- A signing key created in Android Keystore. It identifies this phone.
- The computer's addresses, port and certificate fingerprint, and the
  notification settings. These are not secrets and are not encrypted.
- Encrypted with a second Keystore key: the chat list, up to 30 recent messages
  of the last 10 chats you read, queued messages, drafts, your settings and the
  state used for notifications.

All of it is excluded from Android backups. The app hides its content in the
recent apps screen; before Android 13 this also blocks screenshots.

The computer keeps each phone's name, public key, link time and last access, and
for 48 hours a record of the requests that create chats or send messages, without
their text. If you share the phone wallet, it also keeps
[that data](mobile-wallet.md#use-it-with-desktop).

Chat text is whatever you and the model wrote, so it can contain paths, file
contents or passwords that someone pasted. Desktop removes only the provider keys
it knows.

**Unlink this phone**, in **Settings**, deletes the saved chats, queued messages
and drafts. To remove the phone from the list on the computer too, revoke it there.

## Known limits

- A chat shows at most its last 200 messages, with up to 50,000 characters each
  and 1,000,000 in total. Older ones stay on the computer.
- A message has at most 32,768 characters. Each chat queues at most 20 messages.
- The verification number catches mistakes. It does not protect you against
  someone who can make you scan their QR code and also has yours.
- Someone on your network can see that the phone and the computer are
  communicating, though not what they say.
- The computer's certificate lasts 825 days. A new certificate means linking
  every phone again.

The full rules are in the [mobile protocol](mobile-protocol.md). To work on the
app, see [mobile/README.md](../mobile/README.md).
