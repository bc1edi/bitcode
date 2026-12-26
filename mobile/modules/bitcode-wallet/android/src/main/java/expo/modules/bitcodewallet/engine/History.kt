package expo.modules.bitcodewallet.engine

/** Joins the transactions of the chain, the transfers of the assets and the sends approved on this phone. */
internal class History(
  private val transactions: List<LedgerTransaction>,
  private val transfers: List<LedgerTransfer>,
  private val sends: List<SendRecord>,
  private val assets: Map<String, AssetInfo>,
  private val firstSeen: Map<String, Long>
) {
  private val doubts = sends.filter { it.state == SendState.ATTEMPTED }.map { it.txid }.toSet()

  fun movements(): List<Movement> {
    val listed = transactions.filter { it.kind != TransactionKind.ASSET }.map(::bitcoin) + transfers.mapNotNull(::asset)
    val txids = listed.mapNotNull { it.txid }.toSet()
    return (listed + sends.filter { it.txid !in txids }.map(::missing)).sortedByDescending { it.at }
  }

  private fun bitcoin(transaction: LedgerTransaction): Movement {
    val isIncoming = transaction.kind == TransactionKind.INCOMING
    val amount = if (isIncoming) transaction.received.minusOrZero(transaction.sent)
    else transaction.sent.minusOrZero(transaction.received).minusOrZero(transaction.fee)
    return Movement(
      transaction.txid, if (transaction.kind == TransactionKind.RESERVE) MovementKind.RESERVE else MovementKind.PAYMENT, AssetInfo.bitcoin, isIncoming, amount, transaction.fee.takeUnless { isIncoming },
      when {
        transaction.confirmedAt != null -> MovementState.CONFIRMED
        // rgb-lib goes on listing a transaction of its own that the servers have dropped.
        else -> sends.find { it.txid == transaction.txid }?.let(::stateOf) ?: MovementState.PENDING
      },
      transaction.txid, transaction.confirmedAt ?: firstSeen.getValue(transaction.txid)
    )
  }

  /** Null for what has not happened yet: an invoice nobody has paid, or a send still waiting for approval. */
  private fun asset(transfer: LedgerTransfer): Movement? {
    val info = transfer.assetId?.let(assets::get) ?: return null
    val isDoubtful = !transfer.isIncoming && transfer.txid in doubts
    if (transfer.isIncoming && transfer.txid == null) return null
    if (transfer.state == TransferState.PREPARED && !isDoubtful) return null
    val state = when (transfer.state) {
      TransferState.SETTLED -> MovementState.CONFIRMED
      TransferState.FAILED -> MovementState.FAILED
      TransferState.WAITING -> if (isDoubtful) MovementState.UNCERTAIN else MovementState.PENDING
      TransferState.PREPARED -> MovementState.UNCERTAIN
    }
    val send = sends.find { it.txid == transfer.txid }
    return Movement(idOf(transfer), MovementKind.PAYMENT, info, transfer.isIncoming, transfer.amount, send?.fee, state, transfer.txid, transfer.at)
  }

  companion object {
    fun idOf(transfer: LedgerTransfer) = "transfer-${transfer.id}"
  }

  /** Sent from here, but the chain does not show it: in doubt, or dropped by the server after it accepted it. */
  private fun missing(send: SendRecord) = Movement(
    send.txid, if (send.kind == DraftKind.RESERVE) MovementKind.RESERVE else MovementKind.PAYMENT, assets[send.assetId] ?: AssetInfo.bitcoin, false, send.amount, send.fee,
    stateOf(send), send.txid, send.at
  )

  private fun stateOf(send: SendRecord) = when (send.state) {
    SendState.ATTEMPTED -> MovementState.UNCERTAIN
    SendState.SENT -> MovementState.PENDING
    SendState.FAILED -> MovementState.FAILED
  }
}
