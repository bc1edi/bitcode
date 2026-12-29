package expo.modules.bitcodewallet.engine

import expo.modules.bitcodewallet.WalletErrorCode

/** Compares what the transaction does with what was asked. Every difference is REVIEW_MISMATCH. */
internal object ReviewChecks {
  const val MAX_FEE_RATE = 100uL
  const val MAX_FEE_SATS = 50_000uL
  /** Weight of a Taproot signature, absent from the size of an unsigned transaction. */
  private const val SIGNATURE_VBYTES = 17uL
  /** Change below this is dropped into the fee. */
  private const val DUST_SATS = 546uL

  fun bitcoin(facts: PsbtFacts, address: String, amount: ULong, feeRate: ULong): Costs {
    val fee = checkTotals(facts, feeRate)
    if (facts.outputs.any { it.isOpReturn }) mismatch("data output")
    val paid = facts.outputs.firstOrNull { it.address == address && it.sats == amount } ?: mismatch("recipient")
    return Costs(fee, 0uL, changeOf(facts.outputs - paid))
  }

  fun asset(
    facts: PsbtFacts, moves: List<AssetMove>, assetId: String, amount: ULong, recipientId: String, carrier: ULong, feeRate: ULong
  ): Costs {
    val fee = checkTotals(facts, feeRate)
    val commitment = facts.outputs.singleOrNull { it.isOpReturn }?.takeIf { it.sats == 0uL } ?: mismatch("commitment")
    val carrierIndex = WitnessRecipient.scriptOf(recipientId)?.let { script ->
      facts.outputs.indexOfFirst { it.script == script && it.sats == carrier && !it.isMine }
    }
    if (carrierIndex == -1) mismatch("recipient")
    val carrierOutput = carrierIndex?.let(facts.outputs::get)
    val change = changeOf(facts.outputs - setOfNotNull(commitment, carrierOutput))

    val (requested, others) = moves.partition { it.assetId == assetId }
    val move = requested.singleOrNull()?.takeIf { it.isTransfer } ?: mismatch("asset")
    checkConserved(move)
    val leaving = move.outputs.singleOrNull { !it.isOurs } ?: mismatch("asset recipient")
    if (leaving.amount != amount) mismatch("asset amount")
    val isRightRecipient = if (carrierIndex == null) leaving.recipientId == recipientId else leaving.vout == carrierIndex
    if (!isRightRecipient) mismatch("asset recipient")
    // Other assets on the same coins have to come back whole.
    others.forEach { other ->
      checkConserved(other)
      if (other.outputs.any { !it.isOurs }) mismatch("another asset")
    }
    return Costs(fee, carrierOutput?.sats ?: 0uL, change)
  }

  fun reserve(facts: PsbtFacts, sats: ULong, count: UInt, feeRate: ULong): Costs {
    val fee = checkTotals(facts, feeRate)
    if (facts.outputs.any { it.isOpReturn }) mismatch("data output")
    val matched = facts.outputs.filter { it.isMine && it.sats == sats }.take(count.toInt())
    if (matched.size != count.toInt()) mismatch("reserve")
    val remaining = facts.outputs.toMutableList()
    matched.forEach { remaining.remove(it) }
    return Costs(fee, 0uL, changeOf(remaining))
  }

  private fun checkTotals(facts: PsbtFacts, feeRate: ULong): ULong {
    if (facts.inputs.isEmpty() || facts.inputs.any { !it.isMine }) mismatch("inputs")
    if (facts.inputs.distinctBy { it.outpoint }.size != facts.inputs.size) mismatch("inputs")
    val entering = facts.inputs.map { it.sats }.sumOrNull() ?: mismatch("total")
    val leaving = facts.outputs.map { it.sats }.sumOrNull() ?: mismatch("total")
    if (entering < leaving || facts.fee != entering - leaving) mismatch("fee")
    val fee = entering - leaving
    val signedBytes = facts.virtualBytes + SIGNATURE_VBYTES * (facts.inputs.size.toULong() + 1uL)
    if (feeRate > MAX_FEE_RATE || fee > MAX_FEE_SATS || fee > feeRate * signedBytes + DUST_SATS) fail(WalletErrorCode.FEE_TOO_HIGH)
    return fee
  }

  private fun changeOf(rest: List<PsbtOutput>): ULong {
    if (rest.size > 1 || rest.any { !it.isMine }) mismatch("change")
    return rest.singleOrNull()?.sats ?: 0uL
  }

  private fun checkConserved(move: AssetMove) {
    val entering = move.inputs.map { it ?: mismatch("asset input") }.sumOrNull() ?: mismatch("asset total")
    val leaving = move.outputs.map { it.amount ?: mismatch("asset output") }.sumOrNull() ?: mismatch("asset total")
    if (entering != leaving) mismatch("asset total")
  }

  private fun mismatch(detail: String): Nothing = fail(WalletErrorCode.REVIEW_MISMATCH, detail)
}
