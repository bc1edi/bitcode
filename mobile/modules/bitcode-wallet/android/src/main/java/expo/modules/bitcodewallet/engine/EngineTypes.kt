package expo.modules.bitcodewallet.engine

import expo.modules.bitcodewallet.WalletErrorCode
import expo.modules.bitcodewallet.WalletFailure

/** The shapes of mobile/src/wallet/types.ts. Amounts leave as decimal strings. */
internal const val BITCOIN = "btc"

internal data class WalletServers(val kind: String, val esploraUrl: String, val rgbProxyUrl: String) {
  fun toMap() = mapOf("kind" to kind, "esploraUrl" to esploraUrl, "rgbProxyUrl" to rgbProxyUrl)
}

/** [issued] and [createdAt], in milliseconds, are declared by whoever issued the asset. They are null until the wallet holds its contract. */
internal data class AssetInfo(
  val id: String, val ticker: String, val name: String, val precision: Int, val source: String, val issued: ULong? = null, val createdAt: Long? = null
) {
  fun toMap() = mapOf(
    "id" to id, "ticker" to ticker, "name" to name, "precision" to precision, "source" to source,
    "issued" to issued?.toString(), "createdAt" to createdAt
  )

  companion object {
    const val UNKNOWN = "unknown"
    const val KALEIDOSWAP_TEST = "kaleidoswap-test"
    val bitcoin = AssetInfo(BITCOIN, "BTC", "Bitcoin", 8, "bitcoin")
  }
}

internal data class AssetBalance(val asset: AssetInfo, val spendable: ULong, val incoming: ULong, val reserved: ULong) {
  fun toMap() = mapOf(
    "asset" to asset.toMap(), "spendable" to "$spendable", "incoming" to "$incoming", "reserved" to "$reserved"
  )
}

internal enum class MovementState { PENDING, CONFIRMED, FAILED, UNCERTAIN }

/** A reserve moves sats inside the wallet: only its fee leaves. */
internal enum class MovementKind { PAYMENT, RESERVE }

internal data class Movement(
  val id: String, val kind: MovementKind, val asset: AssetInfo, val isIncoming: Boolean, val amount: ULong, val feeSats: ULong?,
  val state: MovementState, val txid: String?, val at: Long
) {
  fun toMap() = mapOf(
    "id" to id, "kind" to kind.name.lowercase(), "asset" to asset.toMap(), "direction" to if (isIncoming) "in" else "out", "amount" to "$amount",
    "feeSats" to feeSats?.toString(), "state" to state.name.lowercase(), "txid" to txid, "at" to at
  )
}

internal data class BackupState(val madeAt: Long?, val isOutdated: Boolean) {
  fun toMap() = mapOf("madeAt" to madeAt, "outdated" to isOutdated)
}

/** What the engine adds to the phase of the vault. */
internal data class EngineStatus(
  val servers: WalletServers?, val refreshedAt: Long?, val backup: BackupState, val isBlocked: Boolean,
  /** Sats on the asset keychain that this copy of the data cannot explain: they may carry assets. */
  val isMissingAssets: Boolean,
  val walletId: String? = null,
  /** Names what a copy must hold. Null when there is nothing that the words cannot bring back. */
  val contents: String? = null
)

internal data class ReceiveTarget(val assetId: String, val text: String, val expiresAt: Long?, val payerAddsSats: Boolean = false) {
  fun toMap() = mapOf("assetId" to assetId, "text" to text, "expiresAt" to expiresAt, "payerAddsSats" to payerAddsSats)
}

/** Blocks within which the transaction should confirm. A Mutinynet block takes thirty seconds. */
internal enum class FeeRate(val blocks: Int) { SLOW(144), NORMAL(6), FAST(1) }

internal data class SendRequest(val assetId: String, val destination: String, val amount: String, val feeRate: FeeRate)

internal data class SendReview(
  val id: String, val asset: AssetInfo, val destination: String, val amount: ULong, val costs: Costs, val expiresAt: Long,
  /** Known before the signature, which does not change it. */
  val txid: String
) {
  fun toMap() = mapOf(
    "id" to id, "asset" to asset.toMap(), "destination" to destination, "amount" to "$amount",
    "feeSats" to "${costs.fee}", "carrierSats" to "${costs.carrier}", "changeSats" to "${costs.change}",
    "expiresAt" to expiresAt, "txid" to txid
  )
}

/** Moves sats of this wallet to the keychain of the assets: without them an asset cannot be sent. */
internal data class ReserveReview(val id: String, val reservedSats: ULong, val costs: Costs, val expiresAt: Long) {
  fun toMap() = mapOf(
    "id" to id, "reservedSats" to "$reservedSats", "feeSats" to "${costs.fee}", "changeSats" to "${costs.change}",
    "expiresAt" to expiresAt
  )
}

internal data class SendOutcome(val isSent: Boolean, val txid: String) {
  fun toMap() = mapOf("state" to if (isSent) "sent" else "uncertain", "txid" to txid)
}

/** Sats that leave as network fee, that leave with the asset, and that come back. */
internal data class Costs(val fee: ULong, val carrier: ULong, val change: ULong)

internal fun fail(code: WalletErrorCode, detail: String? = null): Nothing = throw WalletFailure(code, detail)

private val AMOUNT = Regex("[1-9][0-9]{0,19}")

internal fun parseAmount(text: String): ULong =
  text.takeIf(AMOUNT::matches)?.toULongOrNull() ?: fail(WalletErrorCode.AMOUNT_INVALID)

/** Null when the total does not fit: only a hostile or broken source produces it. */
internal fun Iterable<ULong>.sumOrNull(): ULong? =
  fold(0uL as ULong?) { total, value -> total?.let { (it + value).takeIf { sum -> sum >= it } } }

internal fun ULong.minusOrZero(other: ULong): ULong = if (this > other) this - other else 0uL
