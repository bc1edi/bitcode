# The wallet in the Android app

The Wallet tab holds test bitcoin and test USDT. The keys are on the phone. It
works without a linked computer. bitcode Desktop sees nothing of it unless you
[turn on sharing](#use-it-with-desktop), and it can never sign a payment.

It runs on Mutinynet, a public test network. Coins on it have no value, and the
app refuses servers of any other network. Do not send real bitcoin to its
addresses.

## Create a wallet

You need a screen lock on the phone.

1. Open **Wallet** and press **Create a wallet**.
2. Choose the server. The public one works right away, and whoever runs it can
   see your addresses and your IP. With **Your own** you give the address of an
   Esplora server over HTTPS and of an RGB proxy (`rpcs`).
3. Write down the 12 words on paper, in order. The app then asks for three of
   them. You cannot receive or send until you have answered. If you leave before,
   the app reminds you: the wallet stays, and **Check the phrase** on the wallet
   screen shows the same words again.

The words are hidden from screenshots and from other apps. bitcode never asks for
them in a chat.

## Receive

Press **Receive** and choose BTC or USDT. BTC gives an address, USDT gives an
invoice that expires. Both can be copied, shared or scanned.

To get test coins, use a Mutinynet faucet for BTC and the KaleidoSwap test
service for USDT. KaleidoSwap sometimes issues its test USDT again under a new
contract. The app recognises the contracts it was built with. One issued later is
shown as an asset to verify until you update the app.

The payer often has to add a little BTC to a USDT request; it stays with you. The
app says so under the QR code.

## Check a token

Anyone can issue a token and call it USDT. The app recognises the test USDT by
its contract ID. Any other token is shown as **asset to verify**, and one with a
name close to USDT or bitcoin always carries a warning.

1. Press **Verify** next to the token.
2. Get the contract ID from whoever created the token, on their site for example.
3. Paste it and press **Compare**.

When the two IDs are the same the phone remembers it, and you do not have to do
it again. The check tells you that it is the token your source named. It does not
tell you who created it or whether it is worth anything. You can receive and send
a token without checking it.

Desktop and the phone keep separate lists, so a token checked on one is still to
be checked on the other. Deleting the wallet deletes the list.

## Send

Paste or scan the destination, type the amount and choose the fee. The review
shows what leaves the wallet and lasts two minutes. Your fingerprint or PIN signs
exactly what you read there.

Sending USDT uses a little BTC. The first time, the app asks you to set 10,000
sats aside. They stay in your wallet and you pay only the network fee. The costs
of each USDT payment then come out of this reserve, and the app asks for a new
one when it runs out.

A USDT payment waits for the recipient. The transaction leaves once their wallet
accepts it and yours refreshes, so keep the app open or come back soon. After
about an hour the request expires.

If the answer of the network is lost, the payment is marked **To be checked**. Do
not make a new one. Open it and press **Check now**, or **Send the same
transaction again**: it is the transaction you already signed, so it cannot pay
twice.

## Use it with Desktop

You need version 1.4.0 or later of the app and of bitcode Desktop, and a
[linked phone](mobile.md#link-the-phone). In the wallet settings, under **Linked
computer**, open **Desktop**. There are three switches, all off at first and after
every new link. You turn them on only from the phone, while the computer is
connected. You can turn them off at any time.

**Share balance** sends the balance and the last 50 transactions, with date,
amount, direction and state. The Wallet page of Desktop shows them, and the agent
can read them. The recovery phrase, the keys, your addresses and the transaction ids
stay on the phone. If a chat uses a cloud model, what the agent reads goes to the
provider of that model. When you turn sharing off, Desktop deletes the data it
received, at the next connection if it is not reachable. What a cloud model has
already read cannot be taken back.

**Save copies on the computer** saves an encrypted copy after your tokens change,
when the phone is connected. You choose a password once. The phone keeps only the
key derived from it, and Desktop gets neither. Desktop keeps the last three copies
of each wallet, for at most two wallets per phone, and cannot open them. You can
delete them on the Wallet page. They stay there when you turn the switch off or
revoke the phone.

To restore one, open **Restore** on a phone without a wallet and choose **Phrase and
copy on the computer**. You need the 12 words and the password of the copies. A new
phone, or one with the app reinstalled, sees the old copies only after you choose
**Make available to a phone** on the Wallet page of Desktop. Use the latest copy: an
old one can lose USDT moved after it was made. Then stop using the wallet on the old
phone.

**Accept payment proposals** needs the shared balance.

### Payments proposed by the agent

In a chat on Desktop you can ask the agent for a payment from the phone wallet. It
gives the recipient, the amount, the token and a reason. The phone shows a
notification without amount or recipient, and a notice in the wallet and in the chat.

1. Open the proposal. The phone works out the fee and shows the full recipient, the
   chat it comes from and the reason written by the agent. It warns you about a
   Bitcoin address you have never paid, a token to verify, or a payment equal to one
   of the last 24 hours.
2. Compare the recipient with the one you were given. A file or a web page the agent
   has read can lead it to propose the wrong one.
3. Confirm with your fingerprint or PIN, or press **Reject**.

A proposal lasts ten minutes and there is one at a time. Signing needs the
connection to the computer. The result appears in the chat. If it is **To be
checked**, do not ask for the payment again: open the wallet on the phone and press
**Check now**. Unattended chats cannot read the phone wallet or make proposals. The
spending limits of Desktop do not apply to these payments.

If several phones are linked, Desktop uses one phone wallet at a time. You choose it
on the Wallet page.

## Phrase and encrypted copy

The 12 words bring back your BTC. They do not bring back USDT, whose data exists
only on the phone and in the encrypted copies. Save one to a file from **Encrypted
copy** and make a new one after each USDT movement; the wallet reminds you. An
up-to-date copy on the computer also stops the reminder.

| You have | BTC | USDT |
| --- | --- | --- |
| The words and the latest copy | yes | yes |
| Only the words | yes | no |
| Only the copy | no | no |

Use a phrase on one phone at a time. Two phones with the same phrase can make you
lose your USDT.

If you remove the screen lock, Android deletes the key that protects the phrase.
Set a lock again and type the 12 words: while the app is still installed, your
USDT are kept.

**Delete the wallet from the phone**, in the wallet settings, removes it from the phone. Without
the words you cannot get it back.

## When the wallet does not match the network

If the network holds movements that the wallet does not know, bitcode stops
receiving and sending. A server that is behind or an old encrypted copy can cause
it. Press **Retry** later or change server. If you restored an old copy, delete
the wallet and restore the latest one.

## App lock

The app lock also covers the wallet. Sending, showing the words and deleting the
wallet ask for the fingerprint or the PIN every time, even with the app lock off.

## Limits

- The wallet has not had an external security review.
- There is no Lightning and no exchange between BTC and USDT.
- The euro value comes from mempool.space and can be turned off in the wallet
  settings. Test coins are worth nothing: it only shows what the amount would be
  on the real network.
- The app does not check for payments while it is closed.
- Once there is a wallet, the app asks KaleidoSwap for its current test tokens at
  each refresh, also when you use your own servers. KaleidoSwap can see your IP.
- A wallet restored from the words alone cannot use USDT until you delete it and
  restore it from the encrypted copy.

The wallet uses rgb-lib (MIT) and JNA (Apache 2.0). Their
[licences](../mobile/modules/bitcode-wallet/android/src/main/assets/licenses/bitcode-wallet.txt)
are also inside the APK. How it is built is in the [module README](../mobile/modules/bitcode-wallet/README.md).
