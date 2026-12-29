package expo.modules.bitcodewallet.engine

import expo.modules.bitcodewallet.WalletErrorCode
import expo.modules.bitcodewallet.WalletFailure
import java.io.File
import kotlin.math.ceil
import org.rgbtools.Address
import org.rgbtools.AssetFilter
import org.rgbtools.AssetSchema
import org.rgbtools.Assignment
import org.rgbtools.Balance
import org.rgbtools.BitcoinNetwork
import org.rgbtools.DatabaseType
import org.rgbtools.IndexerConfig
import org.rgbtools.Invoice as RgbInvoice
import org.rgbtools.Online
import org.rgbtools.OnlineOptions
import org.rgbtools.ReceiveAmountPolicy
import org.rgbtools.Recipient
import org.rgbtools.RgbLibException
import org.rgbtools.SinglesigKeys
import org.rgbtools.TransactionType
import org.rgbtools.Transfer
import org.rgbtools.TransferKind
import org.rgbtools.TransferScope
import org.rgbtools.TransferStatus
import org.rgbtools.TypeOfTransition
import org.rgbtools.Wallet
import org.rgbtools.WalletData
import org.rgbtools.WitnessData
import org.rgbtools.WitnessVersion
import org.rgbtools.restoreBackup
import org.rgbtools.restoreKeys

/** The messages of rgb-lib can hold addresses and amounts, so only the name of the error goes on. */
internal inline fun <T> translated(block: () -> T): T = try {
  block()
} catch (e: RgbLibException) {
  throw WalletFailure(codeOf(e), e.javaClass.simpleName)
}

internal fun codeOf(e: RgbLibException): WalletErrorCode = when (e) {
  is RgbLibException.InsufficientBitcoins, is RgbLibException.InsufficientAssignments -> WalletErrorCode.INSUFFICIENT_FUNDS
  is RgbLibException.InsufficientAllocationSlots -> WalletErrorCode.INSUFFICIENT_SATS
  is RgbLibException.OutputBelowDustLimit -> WalletErrorCode.AMOUNT_TOO_SMALL
  is RgbLibException.InvalidAmountZero -> WalletErrorCode.AMOUNT_INVALID
  is RgbLibException.InvalidAddress, is RgbLibException.InvalidInvoice, is RgbLibException.InvalidRecipientId,
  is RgbLibException.InvalidRecipientData, is RgbLibException.InvalidPubkey, is RgbLibException.InvalidTransportEndpoint,
  is RgbLibException.InvalidTransportEndpoints, is RgbLibException.UnsupportedTransportType, is RgbLibException.InvalidAssignment,
  is RgbLibException.RecipientIdAlreadyUsed, is RgbLibException.InvoiceQuotaExceeded,
  is RgbLibException.InvoiceNotReserved -> WalletErrorCode.DESTINATION_INVALID
  is RgbLibException.InvalidRecipientNetwork, is RgbLibException.BitcoinNetworkMismatch,
  is RgbLibException.InvalidBitcoinNetwork -> WalletErrorCode.WRONG_NETWORK
  is RgbLibException.AssetNotFound, is RgbLibException.UnknownRgbSchema, is RgbLibException.UnsupportedSchema -> WalletErrorCode.ASSET_UNKNOWN
  is RgbLibException.AssetIdMismatch -> WalletErrorCode.ASSET_MISMATCH
  is RgbLibException.InvoiceExpired, is RgbLibException.InvalidExpiration, is RgbLibException.OperationExpired -> WalletErrorCode.REQUEST_EXPIRED
  is RgbLibException.InvalidFeeRate, is RgbLibException.MaxFeeExceeded -> WalletErrorCode.FEE_TOO_HIGH
  is RgbLibException.Network, is RgbLibException.Proxy, is RgbLibException.ProxyDraining, is RgbLibException.Indexer,
  is RgbLibException.InvalidIndexer, is RgbLibException.FailedBdkSync, is RgbLibException.RestClientBuild,
  is RgbLibException.NoValidTransportEndpoint -> WalletErrorCode.SERVER_UNREACHABLE
  is RgbLibException.InvalidProxyProtocol, is RgbLibException.FailedBroadcast, is RgbLibException.MinFeeNotMet -> WalletErrorCode.SERVER_REFUSED
  is RgbLibException.Inconsistency -> WalletErrorCode.BACKUP_OUTDATED
  is RgbLibException.WalletAlreadyOpen -> WalletErrorCode.WALLET_BUSY
  is RgbLibException.Database, is RgbLibException.InexistentWalletManifest, is RgbLibException.WalletRestoreIncomplete,
  is RgbLibException.WalletSettingMismatch, is RgbLibException.UnsupportedWalletManifestVersion -> WalletErrorCode.WALLET_DAMAGED
  is RgbLibException.Io, is RgbLibException.InexistentDataDir -> WalletErrorCode.STORAGE_FAILED
  is RgbLibException.InvalidMnemonic -> WalletErrorCode.PHRASE_INVALID
  is RgbLibException.WrongPassword -> WalletErrorCode.BACKUP_PASSWORD_WRONG
  is RgbLibException.UnsupportedBackupVersion, is RgbLibException.InvalidEncryptedBlob, is RgbLibException.EmptyFile,
  is RgbLibException.FingerprintMismatch -> WalletErrorCode.BACKUP_INVALID
  else -> WalletErrorCode.INTERNAL
}

/** rgb-lib lists what comes back to this wallet: for a send that is the change. */
private fun amountOf(transfer: Transfer): ULong {
  val requested = (transfer.requestedAssignment as? Assignment.Fungible)?.amount ?: 0uL
  if (transfer.kind == TransferKind.SEND) return requested
  return transfer.assignments.mapNotNull { (it as? Assignment.Fungible)?.amount }.ifEmpty { listOf(requested) }.sumOrNull() ?: 0uL
}

internal fun ledgerTransfer(transfer: Transfer, assetId: String?) = LedgerTransfer(
  transfer.idx, transfer.batchTransferIdx, assetId, transfer.kind != TransferKind.SEND, amountOf(transfer),
  when (transfer.status) {
    TransferStatus.INITIATED -> TransferState.PREPARED
    TransferStatus.SETTLED -> TransferState.SETTLED
    TransferStatus.FAILED -> TransferState.FAILED
    else -> TransferState.WAITING
  },
  transfer.txid, transfer.createdAt * 1000
)

internal class RgbLibLibrary(private val network: BitcoinNetwork = BitcoinNetwork.SIGNET_CUSTOM) : LedgerLibrary {
  override fun publicKeys(phrase: String): PublicKeys = translated {
    val keys = restoreKeys(network, phrase, WitnessVersion.TAPROOT)
    PublicKeys(keys.accountXpubVanilla, keys.accountXpubColored, keys.masterFingerprint)
  }

  override fun open(directory: File, keys: PublicKeys): Ledger = RgbLibLedger(openWallet(directory, keys, null))

  override fun hasData(directory: File, keys: PublicKeys) = File(directory, "${keys.fingerprint}/$DATABASE").isFile

  override fun sign(directory: File, keys: PublicKeys, phrase: String, psbt: String): String =
    openWallet(directory, keys, phrase).use { signer -> translated { signer.signPsbt(psbt) } }

  override fun unpackCopy(copy: File, password: String, directory: File): String {
    makeDirectory(directory)
    try {
      restoreBackup(copy.path, password, directory.path)
    } catch (e: RgbLibException) {
      // A damaged file breaks at any step of the unpacking, with any error.
      val code = if (e is RgbLibException.WrongPassword) WalletErrorCode.BACKUP_PASSWORD_WRONG else WalletErrorCode.BACKUP_INVALID
      throw WalletFailure(code, e.javaClass.simpleName)
    }
    return directory.list().orEmpty().singleOrNull(FINGERPRINT::matches) ?: fail(WalletErrorCode.BACKUP_INVALID, "fingerprint")
  }

  override fun requireAddress(address: String) = translated { Address(address, network).close() }

  override fun readInvoice(text: String): Invoice = translated {
    val data = RgbInvoice(text).use { it.invoiceData() }
    val assignment = data.assignment
    Invoice(
      data.recipientId, data.assetId, (assignment as? Assignment.Fungible)?.amount?.takeIf { it > 0uL },
      assignment is Assignment.Fungible || assignment is Assignment.Any,
      data.network == network, data.expirationTimestamp?.toLong(), data.transportEndpoints
    )
  }

  private fun openWallet(directory: File, keys: PublicKeys, phrase: String?): Wallet {
    makeDirectory(directory)
    // rgb-lib writes a log with addresses and offers no way to turn it off, so each opening starts a new one.
    File(directory, "${keys.fingerprint}/log").delete()
    val data = WalletData(directory.path, network, DatabaseType.SQLITE, 1u, SCHEMAS, false, false, false)
    val single = SinglesigKeys(keys.vanilla, keys.colored, null, keys.fingerprint, phrase, WitnessVersion.TAPROOT)
    return translated { Wallet(data, single) }
  }

  private fun makeDirectory(directory: File) {
    if (!directory.isDirectory && !directory.mkdirs()) fail(WalletErrorCode.STORAGE_FAILED, "directory")
  }

  private companion object {
    val SCHEMAS = listOf(AssetSchema.NIA, AssetSchema.CFA, AssetSchema.IFA)
    const val DATABASE = "rgb_lib_db"
    val FINGERPRINT = Regex("[0-9a-f]{8}")
  }
}

private class RgbLibLedger(private val wallet: Wallet) : Ledger {
  private var online: Online? = null

  override fun connect(esploraUrl: String) = translated {
    online = wallet.goOnline(OnlineOptions(IndexerConfig.Esplora(esploraUrl), false, VANILLA_LOOKBACK, 0u, emptyMap(), emptyMap()))
  }

  override fun refresh(closesExpired: Boolean) = translated {
    wallet.getBtcBalance(connected(), false)
    // A transfer that cannot advance does not stop the others: its state stays as it was.
    wallet.refresh(connected(), null, emptyList(), true)
    if (closesExpired) try {
      wallet.failTransfers(connected(), null, false, true)
    } catch (e: RgbLibException.CannotFailBatchTransfer) {
      // Expired, but the receiver may still broadcast it: rgb-lib will close it later.
    }
    Unit
  }

  override fun newAddress(): String = translated { wallet.getAddress() }

  override fun newInvoice(assetId: String?, amount: ULong?, expiresAt: Long, proxyUrl: String, isBlinded: Boolean): String = translated {
    val assignment = amount?.let { Assignment.Fungible(it) } ?: Assignment.Any
    if (isBlinded) wallet.blindReceive(
      connected(), assetId, assignment, ReceiveAmountPolicy.WHATEVER, expiresAt.toULong(), listOf(proxyUrl), CONFIRMATIONS, null, null
    ).invoice else wallet.witnessReceive(
      connected(), assetId, assignment, ReceiveAmountPolicy.WHATEVER, expiresAt.toULong(), listOf(proxyUrl), CONFIRMATIONS, null, null, null
    ).invoice
  }

  override fun funds(): BitcoinFunds = translated {
    wallet.getBtcBalance(null, true).let { BitcoinFunds(it.vanilla.spendable, it.colored.future) }
  }

  override fun assets(): List<LedgerAsset> = translated {
    val all = wallet.listAssets(emptyList())
    all.nia.orEmpty().map { assetOf(it.assetId, it.ticker, it.name, it.precision, it.balance, it.issuedSupply, it.timestamp) } +
      all.cfa.orEmpty().map { assetOf(it.assetId, "", it.name, it.precision, it.balance, it.issuedSupply, it.timestamp) } +
      all.ifa.orEmpty().map { assetOf(it.assetId, it.ticker.orEmpty(), it.name, it.precision, it.balance, it.initialSupply, it.timestamp) }
  }

  private fun assetOf(id: String, ticker: String, name: String, precision: UByte, balance: Balance, issued: ULong, createdAt: Long) =
    LedgerAsset(id, ticker, name, precision.toInt(), balance.spendable, balance.settled, balance.future, issued, createdAt)

  override fun coloredCoins(): List<ColoredCoin> = translated {
    wallet.listUnspents(null, false, true).filter { it.utxo.colorable && it.utxo.exists }
      .map { ColoredCoin(it.utxo.outpoint.txid, it.utxo.btcAmount, it.rgbAllocations.isNotEmpty(), it.pendingBlinded > 0u) }
  }

  override fun transactions(): List<LedgerTransaction> = translated {
    wallet.listTransactions(null, true).map {
      val kind = when (it.transactionType) {
        TransactionType.INCOMING -> TransactionKind.INCOMING
        TransactionType.SEND_BTC, TransactionType.DRAIN -> TransactionKind.SEND
        TransactionType.CREATE_UTXOS -> TransactionKind.RESERVE
        TransactionType.RGB_SEND -> TransactionKind.ASSET
      }
      LedgerTransaction(it.txid, kind, it.received, it.sent, it.fee, it.confirmationTime?.timestamp?.toLong()?.times(1000))
    }
  }

  override fun transfers(): List<LedgerTransfer> = translated {
    wallet.listTransfers(AssetFilter.None, TransferScope.All).map { ledgerTransfer(it, null) } +
      assets().flatMap { asset -> wallet.listTransfers(AssetFilter.Id(asset.id), TransferScope.All).map { ledgerTransfer(it, asset.id) } }
  }

  override fun feeRate(blocks: Int): ULong {
    val estimate = try {
      translated { wallet.getFeeEstimation(connected(), blocks.toUShort()) }
    } catch (e: WalletFailure) {
      // Quiet test networks have no estimate.
      if (e.detail == RgbLibException.CannotEstimateFees::class.java.simpleName) 1.0 else throw e
    }
    if (!estimate.isFinite() || estimate < 0.0) fail(WalletErrorCode.FEE_TOO_HIGH, "estimate")
    return ceil(estimate).toULong()
  }

  override fun draftBitcoin(address: String, sats: ULong, feeRate: ULong): Draft =
    Draft(DraftKind.BITCOIN, translated { wallet.sendBtcBegin(connected(), address, sats, feeRate, false, false) })

  override fun draftAsset(request: AssetDraftRequest): Draft {
    val invoice = translated { RgbInvoice(request.invoice).use { it.invoiceData() } }
    val witness = request.carrierSats.takeIf { it > 0uL }?.let { WitnessData(it, null) }
    val recipient = Recipient(
      invoice.recipientId, witness, Assignment.Fungible(request.amount), invoice.transportEndpoints,
      invoice.publicKey, invoice.encryption, invoice.expirationTimestamp
    )
    try {
      val begun = wallet.sendBegin(
        connected(), mapOf(request.assetId to listOf(recipient)), false, request.feeRate, CONFIRMATIONS,
        request.expiresAt.toULong(), request.proxyUrl, false
      )
      return Draft(DraftKind.ASSET, begun.psbt, begun.batchTransferIdx, begun.details.fasciaPath, begun.details.entropy)
    } catch (e: RgbLibException.InsufficientBitcoins) {
      fail(WalletErrorCode.INSUFFICIENT_SATS)
    } catch (e: RgbLibException) {
      throw WalletFailure(codeOf(e), e.javaClass.simpleName)
    }
  }

  override fun draftReserve(sats: ULong, count: UInt, feeRate: ULong): Draft =
    Draft(DraftKind.RESERVE, translated { wallet.createUtxosBegin(connected(), false, count.toUByte(), sats.toUInt(), feeRate, false, false) })

  override fun inspect(psbt: String): PsbtFacts = translated {
    val seen = wallet.inspectPsbt(psbt)
    PsbtFacts(
      seen.txid,
      seen.inputs.map { PsbtInput("${it.outpoint.txid}:${it.outpoint.vout}", it.amountSat, it.isMine) },
      seen.outputs.map { PsbtOutput(it.address, it.scriptPubkeyHex, it.amountSat, it.isMine, it.isOpReturn) },
      seen.feeSat, seen.sizeVbytes
    )
  }

  override fun inspectAssets(draft: Draft): List<AssetMove> = translated {
    val fascia = draft.fascia ?: fail(WalletErrorCode.REVIEW_MISMATCH, "no asset data")
    wallet.inspectFascia(draft.psbt, fascia, draft.entropy, MAX_FASCIA_BYTES, MAX_BUNDLES).operations.flatMap { operation ->
      operation.transitions.map { transition ->
        AssetMove(
          operation.assetId, transition.type == TypeOfTransition.TRANSFER,
          transition.inputs.map { (it.assignment as? Assignment.Fungible)?.amount },
          transition.outputs.map {
            AssetOutput((it.assignment as? Assignment.Fungible)?.amount, it.vout?.toInt(), it.recipientId, it.isOurs == true)
          }
        )
      }
    }
  }

  override fun send(kind: DraftKind, signedPsbt: String): String = translated {
    when (kind) {
      DraftKind.BITCOIN -> wallet.sendBtcEnd(connected(), signedPsbt)
      DraftKind.ASSET -> wallet.sendEnd(connected(), signedPsbt).txid
      DraftKind.RESERVE -> {
        wallet.createUtxosEnd(connected(), signedPsbt)
        wallet.inspectPsbt(signedPsbt).txid
      }
    }
  }

  override fun sendAgain(kind: DraftKind, signedPsbt: String): Repeat = try {
    send(kind, signedPsbt)
    Repeat.SENT
  } catch (e: WalletFailure) {
    when (e.detail) {
      RgbLibException.SendCancelled::class.java.simpleName -> Repeat.WITHDRAWN
      RgbLibException.ExpirationInvalid::class.java.simpleName -> Repeat.NEVER_DELIVERED
      else -> Repeat.UNKNOWN
    }
  }

  override fun heldDrafts(): List<HeldDraft> = translated {
    wallet.listPendingVanillaTxs().map { HeldDraft(it.txid, null) } +
      transfers().filter { it.state == TransferState.PREPARED && !it.isIncoming && it.txid != null }
        .map { HeldDraft(it.txid!!, it.batch) }.distinct()
  }

  override fun release(draft: HeldDraft) = translated {
    if (draft.batch == null) wallet.abortPendingVanillaTx(draft.txid)
    else if (!wallet.failTransfers(connected(), draft.batch, false, true)) fail(WalletErrorCode.SERVER_REFUSED, "transfer kept")
  }

  override fun writeCopy(file: File, password: String) = translated { wallet.backup(file.path, password) }

  override fun close() = wallet.close()

  private fun connected(): Online = online ?: fail(WalletErrorCode.SERVER_UNREACHABLE, "offline")

  private companion object {
    const val VANILLA_LOOKBACK = 20u
    const val CONFIRMATIONS: UByte = 1u
    const val MAX_FASCIA_BYTES = 10_000_000uL
    const val MAX_BUNDLES = 100u
  }
}
