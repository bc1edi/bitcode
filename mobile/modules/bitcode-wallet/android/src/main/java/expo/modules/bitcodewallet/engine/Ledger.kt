package expo.modules.bitcodewallet.engine

import java.io.File

/** What the engine asks of rgb-lib. Tests replace it. Every method blocks and fails only with WalletFailure. */
internal interface LedgerLibrary {
  /** Derives public keys. The phrase is not kept. */
  fun publicKeys(phrase: String): PublicKeys
  /** Opens the data without keys: it can prepare and send, never sign. */
  fun open(directory: File, keys: PublicKeys): Ledger
  /** False when the data of rgb-lib is not in the [directory]: opening it would start an empty wallet. */
  fun hasData(directory: File, keys: PublicKeys): Boolean
  /** Signs in a wallet that never goes online, in a [directory] of its own. */
  fun sign(directory: File, keys: PublicKeys, phrase: String, psbt: String): String
  /** Unpacks a copy in the empty [directory] and returns the fingerprint of its wallet. */
  fun unpackCopy(copy: File, password: String, directory: File): String
  fun requireAddress(address: String)
  fun readInvoice(text: String): Invoice
}

internal data class PublicKeys(val vanilla: String, val colored: String, val fingerprint: String)

/** [amount] is null when the invoice leaves it open. [expiresAt] is in seconds. */
internal data class Invoice(
  val recipientId: String, val assetId: String?, val amount: ULong?, val isFungible: Boolean,
  val isOurNetwork: Boolean, val expiresAt: Long?, val endpoints: List<String>
)

internal data class PsbtInput(val outpoint: String, val sats: ULong, val isMine: Boolean)
internal data class PsbtOutput(val address: String?, val script: String, val sats: ULong, val isMine: Boolean, val isOpReturn: Boolean)
internal data class PsbtFacts(
  val txid: String, val inputs: List<PsbtInput>, val outputs: List<PsbtOutput>, val fee: ULong?, val virtualBytes: ULong
)

/** One transition of an asset committed by the transaction. */
internal data class AssetMove(val assetId: String, val isTransfer: Boolean, val inputs: List<ULong?>, val outputs: List<AssetOutput>)
internal data class AssetOutput(val amount: ULong?, val vout: Int?, val recipientId: String?, val isOurs: Boolean)

internal enum class DraftKind { BITCOIN, ASSET, RESERVE }

/** A transaction that rgb-lib has prepared and whose coins it keeps aside. [batch] is set for assets only. */
internal data class Draft(val kind: DraftKind, val psbt: String, val batch: Int? = null, val fascia: String? = null, val entropy: ULong? = null)
internal data class HeldDraft(val txid: String, val batch: Int?)

internal data class BitcoinFunds(val spendable: ULong, val colored: ULong)
internal data class LedgerAsset(
  val id: String, val ticker: String, val name: String, val precision: Int,
  val spendable: ULong, val settled: ULong, val future: ULong,
  /** Declared by whoever issued it. [createdAt] is in seconds. */
  val issued: ULong, val createdAt: Long
)
/** [isPromised] when an open blinded request has already named it: the asset of that request will arrive there. */
internal data class ColoredCoin(val txid: String, val sats: ULong, val hasAssets: Boolean, val isPromised: Boolean = false)

internal enum class TransactionKind { INCOMING, SEND, RESERVE, ASSET }
internal data class LedgerTransaction(
  val txid: String, val kind: TransactionKind, val received: ULong, val sent: ULong, val fee: ULong, val confirmedAt: Long?
)

internal enum class TransferState { PREPARED, WAITING, SETTLED, FAILED }
internal data class LedgerTransfer(
  val id: Int, val batch: Int, val assetId: String?, val isIncoming: Boolean, val amount: ULong,
  val state: TransferState, val txid: String?, val at: Long
)

/** Everything a draft of an asset needs. [expiresAt] is in seconds. */
internal data class AssetDraftRequest(
  val assetId: String, val amount: ULong, val invoice: String, val carrierSats: ULong,
  val feeRate: ULong, val expiresAt: Long, val proxyUrl: String
)

internal enum class Repeat {
  SENT,
  /** Withdrawn from the proxy before the receiver could get it. */
  WITHDRAWN,
  /** Too late, and the proxy says it never had it. */
  NEVER_DELIVERED,
  UNKNOWN
}

internal interface Ledger : AutoCloseable {
  /** Compares the data with the chain. Coins spent elsewhere fail with BACKUP_OUTDATED. */
  fun connect(esploraUrl: String)
  /** [closesExpired] frees the coins of transfers past their time. It must be off while a send of an asset is in doubt. */
  fun refresh(closesExpired: Boolean)

  fun newAddress(): String
  /** [isBlinded] promises a coin of this wallet until the end of the request; otherwise the payer adds the sats. */
  fun newInvoice(assetId: String?, amount: ULong?, expiresAt: Long, proxyUrl: String, isBlinded: Boolean): String

  fun funds(): BitcoinFunds
  fun assets(): List<LedgerAsset>
  fun coloredCoins(): List<ColoredCoin>
  fun transactions(): List<LedgerTransaction>
  fun transfers(): List<LedgerTransfer>

  /** Sats per virtual byte. */
  fun feeRate(blocks: Int): ULong
  fun draftBitcoin(address: String, sats: ULong, feeRate: ULong): Draft
  fun draftAsset(request: AssetDraftRequest): Draft
  fun draftReserve(sats: ULong, count: UInt, feeRate: ULong): Draft
  fun inspect(psbt: String): PsbtFacts
  fun inspectAssets(draft: Draft): List<AssetMove>
  /** Hands the transaction to the network, or to the receiver of an asset. An error does not tell whether it left. */
  fun send(kind: DraftKind, signedPsbt: String): String
  /** The same transaction again. rgb-lib goes on from where the first attempt stopped. */
  fun sendAgain(kind: DraftKind, signedPsbt: String): Repeat
  fun heldDrafts(): List<HeldDraft>
  fun release(draft: HeldDraft)

  fun writeCopy(file: File, password: String)
}
