package expo.modules.bitcodewallet.engine

import expo.modules.bitcodewallet.WalletErrorCode
import expo.modules.bitcodewallet.WalletFailure
import expo.modules.bitcodewallet.vault.WalletVault
import expo.modules.bitcodewallet.withoutSecrets
import java.io.File
import java.security.MessageDigest
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.withContext

/** Opens the phrase for one signature, after the fingerprint or the PIN. */
internal fun interface Signer {
  suspend fun sign(sign: (phrase: String) -> String): String
}

internal data class WalletView(val balances: List<AssetBalance>, val movements: List<Movement>)

/**
 * The rules of the wallet, without Android and without rgb-lib. One operation at a time, in [Turns]. The reads answer
 * with the last [view] meanwhile.
 */
internal class WalletCore(
  private val files: EngineFiles,
  private val library: LedgerLibrary,
  private val network: Network,
  private val chainServer: (url: String) -> ChainServer,
  private val catalog: TokenCatalog,
  private val now: () -> Long,
  private val newId: () -> String,
  private val onChange: () -> Unit = {},
  private val newWalletId: () -> String = { Base64Url.encode(randomBytes(16)) }
) {
  private class PendingReview(val id: String, val draft: Draft, val facts: PsbtFacts, val record: SendRecord, val expiresAt: Long, val check: () -> Unit)

  private val turns = Turns()
  private var ledger: Ledger? = null
  private var isOnline = false
  private var pending: PendingReview? = null
  @Volatile private var lastView: WalletView? = null

  // Setup

  /** Before a phrase exists: the servers are usable and belong to this network. They are kept in case the phone dies. */
  suspend fun chooseServers(servers: WalletServers) = exclusive {
    requireServers(servers)
    files.writeChosenServers(servers)
  }

  /** Runs while the vault holds the phrase open, so it does not touch the network. */
  fun start(phrase: String, servers: WalletServers, origin: Origin) {
    val folder = "wallet-${newId()}"
    begin(EngineState(library.publicKeys(phrase), folder, origin, servers))
  }

  /** Starts again, with the servers chosen then, when the phone died between storing the phrase and [start]. */
  fun startAgain(phrase: String, fallback: WalletServers) {
    val chosen = try { files.readChosenServers() } catch (e: WalletFailure) { null }
    start(phrase, chosen ?: fallback, Origin.PHRASE)
  }

  /** Unpacks a copy beside everything else. It becomes the wallet only with the phrase it was made with. */
  suspend fun unpack(copy: File, password: String): UnpackedCopy = exclusive {
    val folder = "wallet-${newId()}"
    try {
      UnpackedCopy(folder, unpackInto(ledgerFolder(folder), copy, password))
    } catch (e: Throwable) {
      files.folder(folder).deleteRecursively()
      throw e
    }
  }

  private fun unpackInto(folder: File, copy: File, password: String): String {
    val salt = StoredCopies.saltOf(copy) ?: return library.unpackCopy(copy, password, folder)
    val inner = File("${copy.path}.inner")
    try {
      StoredCopies.unwrap(copy, inner)
      return library.unpackCopy(inner, CopyKey.derive(password, salt).password, folder)
    } finally {
      inner.delete()
    }
  }

  fun startFrom(copy: UnpackedCopy, phrase: String, servers: WalletServers) {
    val keys = library.publicKeys(phrase)
    if (keys.fingerprint != copy.fingerprint) fail(WalletErrorCode.PHRASE_INVALID, WalletVault.OTHER_WALLET)
    begin(EngineState(keys, copy.folder, Origin.COPY, servers, copyMadeAt = null))
  }

  fun discard(copy: UnpackedCopy) {
    if (files.readState()?.folder != copy.folder) files.folder(copy.folder).deleteRecursively()
  }

  private fun begin(state: EngineState) {
    closeLedger()
    files.clearSends()
    files.clearRecords()
    files.writeState(state.copy(walletId = newWalletId()))
    // From now on the servers are in the state. A leftover only repeats the first choice.
    runCatching { files.clearChosenServers() }
  }

  /** False when the phone died between storing the phrase and [start]. */
  fun hasData(): Boolean = files.readState() != null

  /**
   * Called while the vault puts back a phrase whose key is lost. Nothing of the engine changes. Data that is missing
   * or cannot be opened fails first, because its phrase could not be told from another.
   */
  suspend fun <T> whileRecovering(recover: suspend (verify: (phrase: String) -> Unit) -> T): T = turns.take(Turn.PROMPTING) {
    val keys = withContext(Dispatchers.IO) {
      val state = files.readState() ?: fail(WalletErrorCode.WALLET_DAMAGED, "engine data")
      openLedger()
      state.keys
    }
    recover { phrase -> if (library.publicKeys(phrase) != keys) fail(WalletErrorCode.PHRASE_INVALID, WalletVault.OTHER_WALLET) }
  }

  /** Called by the vault while it deletes the phrase. */
  suspend fun <T> whileErasing(erase: suspend (deleteData: () -> Unit) -> T): T = turns.take(Turn.PROMPTING) {
    erase {
      closeLedger()
      files.erase()
    }
  }

  // Reads

  fun status(): EngineStatus {
    val state = files.readState() ?: return EngineStatus(null, null, BackupState(null, false), false, false)
    return EngineStatus(
      state.servers, state.refreshedAt, BackupState(state.copyMadeAt, isCopyOutdated), state.isBlocked, state.isMissingAssets,
      state.walletId, contents
    )
  }

  @Volatile private var isCopyOutdated = false
  @Volatile private var contents: String? = null

  /** Not in turn: a payment waiting for the fingerprint must not stop the notes about it. */
  fun readRecords(): String? = files.readRecords()

  fun writeRecords(text: String) {
    requireState()
    files.writeRecords(text)
  }

  /** While blocked only a view read earlier is left, and no longer after a change of server. */
  suspend fun view(): WalletView = lastView ?: exclusive { updateView(openLedger()) }

  // Operations

  suspend fun setServers(servers: WalletServers) = exclusive {
    val state = requireState()
    requireServers(servers)
    dropPending()
    // rgb-lib keeps its connection, so a new server needs the data opened again.
    closeLedger()
    files.writeState(state.copy(servers = servers))
  }

  /** Also the way out of a block. */
  suspend fun refresh() = exclusive {
    val ledger = connect(unblocks = true)
    ledger.refresh(closesExpired = files.readSends().none { it.state == SendState.ATTEMPTED && it.kind == DraftKind.ASSET })
    settleDoubts(ledger)
    // The contracts already known are enough to go on.
    try { catalog.refresh() } catch (e: WalletFailure) { }
    val state = requireState()
    files.writeState(state.copy(refreshedAt = now(), isMissingAssets = findsUnknownCoins(ledger, state)))
    updateView(ledger)
  }

  suspend fun receive(assetId: String, amount: String?): ReceiveTarget = exclusive {
    val ledger = connect()
    if (assetId == BITCOIN) return@exclusive ReceiveTarget(BITCOIN, ledger.newAddress(), null)
    val value = amount?.let(::parseAmount)
    requireAssets(ledger)
    val isOwned = ledger.assets().any { it.id == assetId }
    if (!isOwned && catalog.find(assetId) == null) fail(WalletErrorCode.ASSET_UNKNOWN)
    val expiresAt = now() / 1000 + INVOICE_LIFE_S
    // rgb-lib names in an invoice only the assets it already knows, so the first one is left open.
    fun request(isBlinded: Boolean) = ReceiveTarget(
      assetId, ledger.newInvoice(assetId.takeIf { isOwned }, value, expiresAt, requireState().servers.rgbProxyUrl, isBlinded),
      expiresAt * 1000, payerAddsSats = !isBlinded
    )
    val target = try { request(isBlinded = hasReserveToSpare(ledger)) } catch (e: WalletFailure) {
      if (e.code != WalletErrorCode.INSUFFICIENT_SATS) throw e
      request(isBlinded = false)
    }
    updateView(ledger)
    target
  }

  /**
   * A blinded request locks a reserve until it ends, and sending needs one: another must stay free. The coins of a
   * payment on its way still look free to rgb-lib, so while there is one no reserve is spared.
   */
  private fun hasReserveToSpare(ledger: Ledger): Boolean {
    if (ledger.transfers().any { !it.isIncoming && (it.state == TransferState.PREPARED || it.state == TransferState.WAITING) }) return false
    return ledger.coloredCoins().count { !it.hasAssets && !it.isPromised && it.sats >= MIN_RESERVE_SATS } >= 2
  }

  suspend fun prepareSend(request: SendRequest): SendReview = exclusive {
    val amount = parseAmount(request.amount)
    val ledger = connect()
    dropPending()
    if (request.assetId == BITCOIN) prepareBitcoin(ledger, request, amount) else prepareAsset(ledger, request, amount)
  }

  suspend fun prepareReserve(feeRate: FeeRate): ReserveReview = exclusive {
    val ledger = connect()
    requireAssets(ledger)
    dropPending()
    val rate = rateOf(ledger, feeRate)
    val each = RESERVE_SATS / RESERVE_COUNT.toULong()
    val draft = ledger.draftReserve(each, RESERVE_COUNT, rate)
    val review = keep(ledger, draft, BITCOIN, 0uL) { facts -> ReviewChecks.reserve(facts, each, RESERVE_COUNT, rate) }
    ReserveReview(review.first.id, RESERVE_SATS, review.second, review.first.expiresAt)
  }

  /** Also approves a reserve. After the first attempt to send, the outcome is either sent or in doubt. */
  suspend fun confirm(reviewId: String, signer: Signer): SendOutcome = exclusive(Turn.PROMPTING) {
    val review = pending?.takeIf { it.id == reviewId } ?: fail(WalletErrorCode.REVIEW_NOT_FOUND)
    try {
      requireAlive(review)
      val ledger = connect()
      recheck(ledger, review)
      val state = requireState()
      val signed = signer.sign { phrase -> library.sign(files.folder(state.folder).resolve(SIGNER), state.keys, phrase, review.draft.psbt) }
      SignedPsbt.requireSignatureOf(review.draft.psbt, signed)
      if (ledger.inspect(signed).copy(virtualBytes = review.facts.virtualBytes) != review.facts) {
        fail(WalletErrorCode.REVIEW_MISMATCH, "signed transaction")
      }
      requireAlive(review)
      // A dead connection is found here, while nothing has left yet.
      network.check(chainServer(state.servers.esploraUrl))
      withContext(NonCancellable) { sendOnce(ledger, review, signed) }
    } catch (e: Throwable) {
      val failure = e.withoutSecrets()
      val code = (failure as? WalletFailure)?.code
      // The user can try the same review again.
      if (code != WalletErrorCode.AUTH_CANCELLED && code != WalletErrorCode.WALLET_BUSY) withContext(NonCancellable) { dropPending() }
      // INTERNAL would tell the user that the transaction may have left.
      if (code == WalletErrorCode.INTERNAL) fail(WalletErrorCode.REVIEW_MISMATCH, "not signed")
      throw failure
    }
  }

  /**
   * Sends again a transaction in doubt, exactly the one already signed, so it cannot pay twice. [approve] asks for the
   * fingerprint or the PIN. SERVER_REFUSED means that it has failed for good and its coins are free.
   */
  suspend fun retry(movementId: String, approve: suspend () -> Unit): SendOutcome = exclusive(Turn.PROMPTING) {
    requireUsableState()
    val txid = openLedger().transfers().find { History.idOf(it) == movementId }?.txid ?: movementId
    val send = files.readSends().find { it.txid == txid } ?: fail(WalletErrorCode.REVIEW_NOT_FOUND)
    when (send.state) {
      SendState.SENT -> return@exclusive SendOutcome(true, txid)
      SendState.FAILED -> fail(WalletErrorCode.SERVER_REFUSED, FAILED_FOR_GOOD)
      SendState.ATTEMPTED -> approve()
    }
    withContext(NonCancellable) {
      val ledger = try { connect() } catch (e: WalletFailure) {
        if (e.code != WalletErrorCode.SERVER_UNREACHABLE && e.code != WalletErrorCode.SERVER_REFUSED) throw e
        return@withContext SendOutcome(false, txid)
      }
      val state = try { repeat(ledger, send) } catch (e: Exception) { SendState.ATTEMPTED }
      if (state != SendState.ATTEMPTED) {
        files.writeSends(files.readSends().map { if (it.txid == txid) it.settled(state) else it })
        // The coins of a failed payment are freed after the note about it. If that fails, freeOrphans does it later.
        if (state == SendState.FAILED && send.kind != DraftKind.ASSET &&
          runCatching { ledger.release(HeldDraft(txid, null)) }.isFailure) isOnline = false
      }
      runCatching { updateView(ledger) }
      if (state == SendState.FAILED) fail(WalletErrorCode.SERVER_REFUSED, FAILED_FOR_GOOD)
      SendOutcome(state == SendState.SENT, txid)
    }
  }

  suspend fun discard(reviewId: String) = exclusive {
    if (pending?.id == reviewId) dropPending()
  }

  /** Encrypts a copy in the [target]. It counts only after [copySaved]. */
  suspend fun makeCopy(target: File, password: String): MadeCopy = exclusive {
    val folder = requireUsableState().folder
    val ledger = openLedger()
    val copy = MadeCopy(folder, now(), digestOf(ledger))
    ledger.writeCopy(target, password)
    copy
  }

  /** The user has the copy. What has changed since [makeCopy] already makes it outdated. */
  suspend fun copySaved(copy: MadeCopy): BackupState = exclusive {
    val state = requireState()
    if (state.folder != copy.folder) fail(WalletErrorCode.NO_WALLET, "another wallet")
    files.writeState(state.copy(copyMadeAt = copy.at, copyDigest = copy.digest))
    updateView(openLedger())
    status().backup
  }

  /** The first comparison of an imported copy with the chain. */
  suspend fun verifyImported() = exclusive { updateView(connect(unblocks = true)) }

  // Sending

  private fun prepareBitcoin(ledger: Ledger, request: SendRequest, amount: ULong): SendReview {
    val address = network.normalizeAddress(request.destination.trim())
    library.requireAddress(address)
    val rate = rateOf(ledger, request.feeRate)
    if (amount > ledger.funds().spendable) fail(WalletErrorCode.INSUFFICIENT_FUNDS)
    val draft = ledger.draftBitcoin(address, amount, rate)
    val (review, costs) = keep(ledger, draft, BITCOIN, amount) { facts -> ReviewChecks.bitcoin(facts, address, amount, rate) }
    return SendReview(review.id, AssetInfo.bitcoin, address, amount, costs, review.expiresAt, review.facts.txid)
  }

  private fun prepareAsset(ledger: Ledger, request: SendRequest, amount: ULong): SendReview {
    requireAssets(ledger)
    val owned = ledger.assets().find { it.id == request.assetId } ?: fail(WalletErrorCode.ASSET_UNKNOWN)
    val asset = infoOf(owned)
    val text = request.destination.trim()
    val invoice = library.readInvoice(text)
    if (!invoice.isOurNetwork) fail(WalletErrorCode.WRONG_NETWORK, "invoice")
    if (invoice.assetId != null && invoice.assetId != asset.id) fail(WalletErrorCode.ASSET_MISMATCH)
    if (!invoice.isFungible || invoice.endpoints.isEmpty()) fail(WalletErrorCode.DESTINATION_INVALID, "invoice")
    if (invoice.amount != null && invoice.amount != amount) fail(WalletErrorCode.REVIEW_MISMATCH, "invoice amount")
    invoice.endpoints.forEach(network::checkProxy)
    if (amount > owned.spendable) fail(WalletErrorCode.INSUFFICIENT_FUNDS)

    val seconds = now() / 1000
    val expiresAt = minOf(seconds + TRANSFER_LIFE_S, (invoice.expiresAt ?: Long.MAX_VALUE) - INVOICE_MARGIN_S)
    if (expiresAt < seconds + REVIEW_LIFE_MS / 1000 + 60) fail(WalletErrorCode.REQUEST_EXPIRED)
    val rate = rateOf(ledger, request.feeRate)
    val carrier = if (WitnessRecipient.scriptOf(invoice.recipientId) == null) 0uL else CARRIER_SATS
    val draft = ledger.draftAsset(AssetDraftRequest(asset.id, amount, text, carrier, rate, expiresAt, requireState().servers.rgbProxyUrl))
    val (review, costs) = keep(ledger, draft, asset.id, amount, expiresAt) { facts ->
      ReviewChecks.asset(facts, ledger.inspectAssets(draft), asset.id, amount, invoice.recipientId, carrier, rate)
    }
    return SendReview(review.id, asset, text, amount, costs, review.expiresAt, review.facts.txid)
  }

  /** Checks the draft, now and again before the signature, and frees its coins when it is not the right one. */
  private fun keep(
    ledger: Ledger, draft: Draft, assetId: String, amount: ULong, expiresAt: Long? = null, check: (PsbtFacts) -> Costs
  ): Pair<PendingReview, Costs> {
    val facts = ledger.inspect(draft.psbt)
    try {
      val costs = check(facts)
      val record = SendRecord(facts.txid, draft.kind, assetId, amount, costs.fee, now(), SendState.ATTEMPTED, expiresAt)
      val review = PendingReview(newId(), draft, facts, record, now() + REVIEW_LIFE_MS) {
        if (check(facts) != costs) fail(WalletErrorCode.REVIEW_MISMATCH, "costs")
      }
      pending = review
      return review to costs
    } catch (e: Throwable) {
      runCatching { ledger.release(HeldDraft(facts.txid, draft.batch)) }
      throw e
    }
  }

  private fun recheck(ledger: Ledger, review: PendingReview) {
    if (ledger.inspect(review.draft.psbt) != review.facts) fail(WalletErrorCode.REVIEW_MISMATCH, "transaction")
    review.check()
  }

  private fun requireAlive(review: PendingReview) {
    if (review.expiresAt <= now()) fail(WalletErrorCode.REQUEST_EXPIRED)
  }

  private fun sendOnce(ledger: Ledger, review: PendingReview, signed: String): SendOutcome {
    val record = review.record.copy(at = now(), signed = signed)
    val earlier = files.readSends()
    if (earlier.any { it.txid == record.txid }) fail(WalletErrorCode.REVIEW_MISMATCH, "already sent")
    try { files.writeSends(earlier + record) } catch (e: WalletFailure) {
      if (forgets(record, earlier)) throw e
      pending = null
      return SendOutcome(false, record.txid)
    }
    // From here on nothing may say that the transaction has not left.
    pending = null
    val isSent = try { ledger.send(review.draft.kind, signed) == record.txid } catch (e: Throwable) { false }
    if (isSent) runCatching { files.writeSends(earlier + record.settled(SendState.SENT)) }
    runCatching { updateView(ledger) }
    return SendOutcome(isSent, record.txid)
  }

  /**
   * A write can fail after the note is in place. The coins may go free only without the note, or [retry] could send this
   * payment after the user has made another one.
   */
  private fun forgets(record: SendRecord, earlier: List<SendRecord>): Boolean {
    fun isNoted() = files.readSends().any { it.txid == record.txid }
    return try {
      if (isNoted()) runCatching { files.writeSends(earlier) }
      !isNoted()
    } catch (e: WalletFailure) {
      false
    }
  }

  /** ATTEMPTED unless something proves the outcome. Time alone proves nothing. */
  private fun repeat(ledger: Ledger, send: SendRecord): SendState {
    val signed = send.signed ?: return SendState.ATTEMPTED
    val facts = ledger.inspect(signed)
    if (facts.txid != send.txid) return SendState.ATTEMPTED
    val chain = chainServer(requireState().servers.esploraUrl)
    val isAsset = send.kind == DraftKind.ASSET
    if (chain.find(send.txid) != ChainPresence.MISSING) {
      // rgb-lib still has to learn that an asset has left.
      if (!isAsset || isDelivered(ledger, send.txid)) return SendState.SENT
    } else if (facts.inputs.any { isSpentElsewhere(chain, it.outpoint, send.txid) }) {
      return if (isAsset) giveUp(ledger, send.txid) else SendState.FAILED
    }
    val outcome = ledger.sendAgain(send.kind, signed)
    return when {
      outcome == Repeat.SENT || isAsset && isDelivered(ledger, send.txid) -> SendState.SENT
      outcome == Repeat.WITHDRAWN || outcome == Repeat.NEVER_DELIVERED && isProxyMemoryGood(send) -> giveUp(ledger, send.txid)
      !isAsset && chain.find(send.txid) != ChainPresence.MISSING -> SendState.SENT
      else -> SendState.ATTEMPTED
    }
  }

  private fun isDelivered(ledger: Ledger, txid: String) =
    ledger.transfers().any { !it.isIncoming && it.txid == txid && (it.state == TransferState.WAITING || it.state == TransferState.SETTLED) }

  /** Deep enough that a reorganisation of the chain does not bring our transaction back. */
  private fun isSpentElsewhere(chain: ChainServer, outpoint: String, txid: String): Boolean =
    chain.spenderOf(outpoint)?.let { it.txid != txid && it.confirmations >= FINAL_CONFIRMATIONS } ?: false

  /** A proxy keeps a transfer for a day after its end. Later, not knowing it proves nothing. */
  private fun isProxyMemoryGood(send: SendRecord) = send.expiresAt != null && now() / 1000 < send.expiresAt + PROXY_MEMORY_S

  /** rgb-lib can refuse, and then the doubt stays. */
  private fun giveUp(ledger: Ledger, txid: String): SendState {
    val batch = ledger.transfers().find { !it.isIncoming && it.txid == txid }?.batch ?: return SendState.ATTEMPTED
    ledger.release(HeldDraft(txid, batch))
    return SendState.FAILED
  }

  private fun dropPending() {
    val review = pending ?: return
    pending = null
    // What cannot be freed now is found by freeOrphans at the next connection.
    if (runCatching { ledger?.release(HeldDraft(review.facts.txid, review.draft.batch)) }.isFailure) isOnline = false
  }

  /** Coins kept aside for reviews that no longer exist. Those of an attempted send stay locked. */
  private fun freeOrphans(ledger: Ledger) {
    val sends = files.readSends().filter { it.state != SendState.FAILED }.map { it.txid }.toSet() + setOfNotNull(pending?.facts?.txid)
    ledger.heldDrafts().filter { it.txid !in sends }.forEach { runCatching { ledger.release(it) } }
  }

  /** Looks for the sends of this phone on the chain and among the transfers. It never sends anything. */
  private fun settleDoubts(ledger: Ledger) {
    val sends = files.readSends()
    if (sends.none { it.state == SendState.ATTEMPTED || it.signed != null }) return
    val chain = chainServer(requireState().servers.esploraUrl)
    val settled = sends.map { if (it.kind == DraftKind.ASSET) settleAsset(ledger, it) else settleBitcoin(chain, it) }
    if (settled != sends) files.writeSends(settled)
  }

  /** An asset on the chain that rgb-lib still holds as a draft stays in doubt: only [retry] completes its transfer. */
  private fun settleAsset(ledger: Ledger, send: SendRecord) =
    if (send.state == SendState.ATTEMPTED && isDelivered(ledger, send.txid)) send.settled(SendState.SENT) else send

  /** A payment that the servers accepted and later dropped is in doubt again, and can be sent again as it is. */
  private fun settleBitcoin(chain: ChainServer, send: SendRecord): SendRecord {
    if (send.state != SendState.ATTEMPTED && send.signed == null) return send
    val presence = try { chain.find(send.txid) } catch (e: WalletFailure) { return send }
    return when {
      presence == ChainPresence.CONFIRMED -> send.copy(state = SendState.SENT, signed = null)
      presence == ChainPresence.WAITING -> send.settled(SendState.SENT)
      // A server can take a moment to show what it has just accepted.
      now() - send.at < INDEXING_MS -> send
      else -> send.copy(state = SendState.ATTEMPTED)
    }
  }

  private fun rateOf(ledger: Ledger, feeRate: FeeRate): ULong {
    val rate = ledger.feeRate(feeRate.blocks).coerceAtLeast(1uL)
    if (rate > ReviewChecks.MAX_FEE_RATE) fail(WalletErrorCode.FEE_TOO_HIGH)
    return rate
  }

  // Data

  private fun requireServers(servers: WalletServers) {
    network.check(servers)
    network.check(chainServer(servers.esploraUrl))
  }

  private fun requireState() = files.readState() ?: fail(WalletErrorCode.NO_WALLET)
  private fun requireUsableState() = requireState().also { if (it.isBlocked) fail(WalletErrorCode.BACKUP_OUTDATED, BLOCKED) }
  private fun ledgerFolder(name: String) = files.folder(name).resolve(LEDGER)

  private fun openLedger(): Ledger = ledger ?: requireState().let { state ->
    val folder = ledgerFolder(state.folder)
    val wasUsed = state.refreshedAt != null || state.origin == Origin.COPY
    if (wasUsed && !library.hasData(folder, state.keys)) fail(WalletErrorCode.WALLET_DAMAGED, "asset data")
    library.open(folder, state.keys).also { ledger = it }
  }

  private fun closeLedger() {
    runCatching { ledger?.close() }
    ledger = null
    isOnline = false
    pending = null
    lastView = null
  }

  /**
   * The network and the coins are checked once for each opening. Coins that do not match the data block its use, and
   * only a check asked for with [unblocks] can end that. The data stays as it is.
   */
  private fun connect(unblocks: Boolean = false): Ledger {
    val state = if (unblocks) requireState() else requireUsableState()
    val ledger = openLedger()
    if (isOnline) return ledger
    requireServers(state.servers)
    try {
      ledger.connect(state.servers.esploraUrl)
    } catch (e: WalletFailure) {
      if (e.code != WalletErrorCode.BACKUP_OUTDATED) throw e
      files.writeState(state.copy(isBlocked = true))
      fail(WalletErrorCode.BACKUP_OUTDATED, BLOCKED)
    }
    files.writeState(state.copy(isBlocked = false, isMissingAssets = findsUnknownCoins(ledger, state)))
    freeOrphans(ledger)
    isOnline = true
    return ledger
  }

  private fun requireAssets(ledger: Ledger) {
    if (findsUnknownCoins(ledger, requireState())) fail(WalletErrorCode.BACKUP_OUTDATED, "assets are not in this data")
  }

  /**
   * After a restore, sats on the asset keychain that no transfer or reserve of this data explains may carry assets
   * that rgb-lib would spend as plain sats. Bitcoin sends never touch that keychain, so only assets are blocked.
   */
  private fun findsUnknownCoins(ledger: Ledger, state: EngineState): Boolean {
    if (state.origin == Origin.CREATED) return false
    val explained = reservesOf(ledger) + ledger.transfers().mapNotNull { it.txid }
    return ledger.coloredCoins().any { !it.hasAssets && it.txid !in explained }
  }

  private fun reservesOf(ledger: Ledger): List<String> =
    ledger.transactions().filter { it.kind == TransactionKind.RESERVE }.map { it.txid }

  /** Names what a copy must hold to bring the assets back: assets, invoices waiting for them, and reserves. */
  private fun digestOf(ledger: Ledger): String? {
    val transfers = ledger.transfers().filter { it.state != TransferState.FAILED && it.state != TransferState.PREPARED }
    val assets = ledger.assets()
    if (transfers.isEmpty() && assets.isEmpty()) return null
    val parts = assets.map { it.id }.sorted() + transfers.map { "${it.id} ${it.txid}" }.sorted() + reservesOf(ledger).sorted()
    return MessageDigest.getInstance("SHA-256").digest(parts.joinToString("\n").toByteArray()).joinToString("") { "%02x".format(it) }
  }

  private fun infoOf(asset: LedgerAsset) = AssetInfo(
    asset.id, asset.ticker, asset.name, asset.precision,
    if (catalog.isRecognised(asset.id)) AssetInfo.KALEIDOSWAP_TEST else AssetInfo.UNKNOWN,
    asset.issued, (asset.createdAt * 1000).takeIf { asset.createdAt in 1..MAX_DATE_S }
  )

  private fun updateView(ledger: Ledger): WalletView {
    val state = requireUsableState()
    val transactions = ledger.transactions()
    val assets = ledger.assets()
    val transfers = ledger.transfers()
    val seen = transactions.associate { it.txid to (state.firstSeen[it.txid] ?: now()) }
    val walletId = state.walletId ?: newWalletId()
    if (seen != state.firstSeen || walletId != state.walletId) files.writeState(state.copy(firstSeen = seen, walletId = walletId))
    val digest = digestOf(ledger)
    contents = digest
    isCopyOutdated = digest != null && digest != state.copyDigest
    val history = History(transactions, transfers, files.readSends(), assets.associate { it.id to infoOf(it) }, seen)
    return WalletView(balancesOf(ledger, transactions, assets), history.movements()).also {
      lastView = it
      onChange()
    }
  }

  private fun balancesOf(ledger: Ledger, transactions: List<LedgerTransaction>, assets: List<LedgerAsset>): List<AssetBalance> {
    val funds = ledger.funds()
    val incoming = transactions.filter { it.kind == TransactionKind.INCOMING && it.confirmedAt == null }
      .map { it.received.minusOrZero(it.sent) }.sumOrNull() ?: 0uL
    return listOf(AssetBalance(AssetInfo.bitcoin, funds.spendable.minusOrZero(incoming), incoming, funds.colored)) +
      assets.map { AssetBalance(infoOf(it), it.spendable, it.future.minusOrZero(it.settled), 0uL) }
  }

  private suspend fun <T> exclusive(turn: Turn = Turn.BRIEF, block: suspend () -> T): T = turns.take(turn) {
    withContext(Dispatchers.IO) {
      try { block() } catch (e: Throwable) { throw e.withoutSecrets() }
    }
  }

  companion object {
    const val REVIEW_LIFE_MS = 120_000L
    const val CARRIER_SATS = 1_000uL
    const val RESERVE_SATS = 10_000uL
    const val RESERVE_COUNT = 2u
    /** Below this a coin may not pay for a transfer, so it does not count as a reserve. */
    const val MIN_RESERVE_SATS = 2_000uL
    /** The last date that JavaScript can hold. */
    private const val MAX_DATE_S = 8_640_000_000_000L
    private const val INVOICE_LIFE_S = 24 * 3600L
    private const val TRANSFER_LIFE_S = 3600L
    /** rgb-lib asks for ten minutes between the end of a transfer and the end of its invoice. */
    private const val INVOICE_MARGIN_S = 660L
    private const val FINAL_CONFIRMATIONS = 6
    private const val INDEXING_MS = 60_000L
    private const val PROXY_MEMORY_S = 23 * 3600L
    private const val FAILED_FOR_GOOD = "failed for good"
    private const val BLOCKED = "the coins on the chain do not match the data"
    private const val LEDGER = "ledger"
    private const val SIGNER = "signer"
  }
}

/** An encrypted copy that the user does not have yet. [digest] names the assets inside. */
internal class MadeCopy(val folder: String, val at: Long, val digest: String?)

internal data class UnpackedCopy(val folder: String, val fingerprint: String)
