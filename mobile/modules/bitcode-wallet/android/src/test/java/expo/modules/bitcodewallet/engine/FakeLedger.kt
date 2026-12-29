package expo.modules.bitcodewallet.engine

import expo.modules.bitcodewallet.WalletErrorCode
import expo.modules.bitcodewallet.WalletFailure
import expo.modules.bitcodewallet.vault.VaultStorage
import java.io.File
import java.nio.file.Files
import kotlin.io.encoding.Base64
import kotlin.io.encoding.ExperimentalEncodingApi
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.fail as failTest

internal const val OTHER_ADDRESS = "tb1qw508d6qejxtdg4y5r3zarvary0c5xw7kxpjzsx"
internal const val TOKEN = "rgb:rHl0WnFw-o_q5Ms6-iBo5mbV-v4V_Wmg-_UY93Ya-fQLQ7Vo"
internal const val NAMESAKE = "rgb:cSK9hbSI-_RG_rV4-GdsOfvq-aDquUGm-ASVMH90-It~k75g"
internal const val BLINDED = "tb:utxob:recipient"
internal const val WITNESS = "tb:wvout:Bf518D9k-YfBHUKE-ZWSDJdG-qaKyUbK-ZoexsaE-tAhue89-KloWFxQ"
internal const val WITNESS_SCRIPT = "5120fe75f03f6461f04750a1195920c9746a9a2b251b299a1ec6c684b4086e7bcf4a"
internal val tokenInfo = AssetInfo(TOKEN, "USDT", "Tether USD", 6, AssetInfo.KALEIDOSWAP_TEST)
internal val publicServers = WalletServers("public", "https://mutinynet.example/api", "rpcs://proxy.example/json-rpc")

/** The bytes of a PSBT with one input and, when signed, its final witness. */
@OptIn(ExperimentalEncodingApi::class)
internal fun psbtOf(seed: Int, witness: ByteArray? = null): String {
  val transaction = byteArrayOf(2, 0, 0, 0, 1) + ByteArray(36) { seed.toByte() }
  fun entry(key: Int, value: ByteArray) = byteArrayOf(1, key.toByte(), value.size.toByte()) + value
  val input = entry(0x01, byteArrayOf(1)) + (witness?.let { entry(0x08, it) } ?: byteArrayOf())
  val magic = byteArrayOf(0x70, 0x73, 0x62, 0x74, 0xff.toByte())
  return Base64.encode(magic + entry(0, transaction) + byteArrayOf(0) + input + byteArrayOf(0, 0))
}

internal val signature = byteArrayOf(1, 64) + ByteArray(64) { 7 }

internal fun txidOf(seed: Int) = "%064x".format(seed)

/** Stands for the network, the proxy and the files of rgb-lib. */
internal class FakeLibrary : LedgerLibrary {
  var sats = 100_000uL
  var colored = 0uL
  var tokens = 0uL
  var tokenId = TOKEN
  var coins = listOf<ColoredCoin>()
  var transactions = listOf<LedgerTransaction>()
  var transfers = listOf<LedgerTransfer>()
  var rate = 2uL
  var changeFacts: (PsbtFacts) -> PsbtFacts = { it }
  var changeMoves: (List<AssetMove>) -> List<AssetMove> = { it }
  var signs: (Int) -> String = { psbtOf(it, signature) }
  var connectFailure: WalletFailure? = null
  var onSend: (Int) -> Unit = {}
  var invoice = Invoice(BLINDED, TOKEN, null, true, true, null, listOf("rpcs://proxy.example/json-rpc"))
  var copyFailure: WalletFailure? = null
  /** When set, no other password opens a copy. */
  var copyPassword: String? = null
  var unpacked: String? = null
  val sent = mutableListOf<Int>()
  val held = linkedMapOf<Int, DraftKind>()
  var isOpen = false
  var closesExpired: Boolean? = null
  var repeat: Repeat? = null
  var isReleaseRefused = false
  var isBlindRefused = false
  private var seed = 0
  /** rgb-lib reads them from the transaction itself, so they outlive a restart. */
  private val facts = HashMap<Int, PsbtFacts>()

  override fun publicKeys(phrase: String) = PublicKeys("vanilla", "colored", if (phrase == "other") "bbbbbbbb" else "aaaaaaaa")

  override fun open(directory: File, keys: PublicKeys): Ledger {
    if (isOpen) fail(WalletErrorCode.WALLET_BUSY, "WalletAlreadyOpen")
    isOpen = true
    File(directory, keys.fingerprint).mkdirs()
    return FakeLedger()
  }

  override fun hasData(directory: File, keys: PublicKeys) = File(directory, keys.fingerprint).isDirectory

  override fun sign(directory: File, keys: PublicKeys, phrase: String, psbt: String) = signs(seedOf(psbt))

  override fun unpackCopy(copy: File, password: String, directory: File): String {
    directory.mkdirs()
    File(directory, "restore_1").writeText("left over")
    copyFailure?.let { throw it }
    if (copyPassword != null && password != copyPassword) fail(WalletErrorCode.BACKUP_PASSWORD_WRONG)
    unpacked = copy.takeIf { it.isFile }?.readText()
    File(directory, "aaaaaaaa").mkdirs()
    return "aaaaaaaa"
  }

  override fun requireAddress(address: String) {
    if (!address.startsWith("tb1")) fail(WalletErrorCode.DESTINATION_INVALID)
  }

  override fun readInvoice(text: String) = invoice

  fun seedOf(psbt: String) = (0..seed).first { psbt == psbtOf(it) || psbt == psbtOf(it, signature) }

  private inner class FakeLedger : Ledger {
    private val requests = HashMap<Int, AssetDraftRequest>()

    override fun connect(esploraUrl: String) { connectFailure?.let { throw it } }
    override fun refresh(closesExpired: Boolean) { this@FakeLibrary.closesExpired = closesExpired }
    override fun newAddress() = "tb1pmine"
    override fun newInvoice(assetId: String?, amount: ULong?, expiresAt: Long, proxyUrl: String, isBlinded: Boolean): String {
      if (isBlinded && isBlindRefused) fail(WalletErrorCode.INSUFFICIENT_SATS, "InsufficientAllocationSlots")
      return "rgb:${assetId ?: "~"}/$amount/${if (isBlinded) "utxob" else "wvout"}"
    }
    override fun funds() = BitcoinFunds(sats, colored)
    override fun assets() = if (tokens == 0uL) emptyList() else listOf(LedgerAsset(tokenId, "USDT", "Tether USD", 6, tokens, tokens, tokens, 9_000_000uL, 1_798_300_000))
    override fun coloredCoins() = coins
    override fun transactions() = transactions
    override fun transfers() = transfers
    override fun feeRate(blocks: Int) = rate

    override fun draftBitcoin(address: String, sats: ULong, feeRate: ULong): Draft {
      if (sats < 330uL) fail(WalletErrorCode.AMOUNT_TOO_SMALL)
      return draft(DraftKind.BITCOIN, listOf(PsbtOutput(address, "0014", sats, false, false)), feeRate)
    }

    override fun draftReserve(sats: ULong, count: UInt, feeRate: ULong) =
      draft(DraftKind.RESERVE, List(count.toInt()) { PsbtOutput("tb1pcolored", "5120", sats, true, false) }, feeRate)

    override fun draftAsset(request: AssetDraftRequest): Draft {
      if (colored == 0uL) fail(WalletErrorCode.INSUFFICIENT_SATS)
      val carrier = if (request.carrierSats == 0uL) emptyList() else listOf(PsbtOutput("tb1p", WITNESS_SCRIPT, request.carrierSats, false, false))
      return draft(DraftKind.ASSET, listOf(PsbtOutput(null, "6a", 0uL, false, true)) + carrier, request.feeRate).also { requests[seed] = request }
    }

    private fun draft(kind: DraftKind, outputs: List<PsbtOutput>, feeRate: ULong): Draft {
      seed += 1
      val fee = feeRate * 142uL
      val change = PsbtOutput("tb1pchange", "5120cc", 50_000uL, true, false)
      val total = (outputs + change).map { it.sats }.sumOrNull()!! + fee
      facts[seed] = changeFacts(PsbtFacts(txidOf(seed), listOf(PsbtInput("in:$seed", total, true)), outputs + change, fee, 125uL))
      held[seed] = kind
      return Draft(kind, psbtOf(seed), 1.takeIf { kind == DraftKind.ASSET }, "fascia", 1uL)
    }

    override fun inspect(psbt: String) = facts.getValue(seedOf(psbt))

    override fun inspectAssets(draft: Draft): List<AssetMove> {
      val request = requests.getValue(seedOf(draft.psbt))
      val leaving = if (request.carrierSats == 0uL) AssetOutput(request.amount, null, BLINDED, false) else AssetOutput(request.amount, 1, null, false)
      return changeMoves(listOf(AssetMove(tokenId, true, listOf(tokens), listOf(leaving, AssetOutput(tokens - request.amount, 2, null, true)))))
    }

    override fun send(kind: DraftKind, signedPsbt: String): String {
      val sending = seedOf(signedPsbt)
      onSend(sending)
      sent += sending
      held -= sending
      return txidOf(sending)
    }

    override fun sendAgain(kind: DraftKind, signedPsbt: String): Repeat =
      repeat ?: try { send(kind, signedPsbt); Repeat.SENT } catch (e: WalletFailure) { Repeat.UNKNOWN }

    override fun heldDrafts() = held.map { (seed, kind) -> HeldDraft(txidOf(seed), 1.takeIf { kind == DraftKind.ASSET }) }
    override fun release(draft: HeldDraft) {
      if (isReleaseRefused) fail(WalletErrorCode.SERVER_REFUSED)
      held.keys.removeAll { txidOf(it) == draft.txid }
    }

    override fun writeCopy(file: File, password: String) = file.writeText("copy")
    override fun close() { isOpen = false }
  }
}

internal class FakeChain : ChainServer {
  var blocks = mapOf(1 to "good")
  var transactions = mapOf<String, ChainPresence>()
  var isReachable = true

  override fun blockHash(height: Int): String? {
    if (!isReachable) fail(WalletErrorCode.SERVER_UNREACHABLE)
    return blocks[height]
  }

  var spenders = mapOf<String, Spender>()

  override fun spenderOf(outpoint: String): Spender? {
    if (!isReachable) fail(WalletErrorCode.SERVER_UNREACHABLE)
    return spenders[outpoint]
  }

  override fun find(txid: String): ChainPresence {
    if (!isReachable) fail(WalletErrorCode.SERVER_UNREACHABLE)
    return transactions[txid] ?: ChainPresence.MISSING
  }
}

/** A phone: its disk outlives the engine, which [restart] builds again as after a crash. */
internal class Phone(origin: Origin = Origin.CREATED) {
  val root: File = Files.createTempDirectory("wallet-engine").toFile()
  val library = FakeLibrary()
  val chain = FakeChain()
  var time = 1_800_000_000_000L
  var listed = listOf(tokenInfo)
  /** Runs when a new file is already in place. */
  var onSync = {}
  val catalog = TokenCatalog(VaultStorage(File(root, "catalog")) {}, { listed })
  var core = build()
    private set

  init {
    if (origin == Origin.COPY) core.startFrom(runBlocking { core.unpack(File("copy"), "password") }, "phrase", publicServers)
    else core.start("phrase", publicServers, origin)
  }

  private fun build(): WalletCore {
    var ids = System.nanoTime()
    return WalletCore(
      EngineFiles(root) { onSync() }, library,
      Network(mapOf(1 to "good"), "tb", "https", "rpcs"), { chain }, catalog, { time }, { "%016x".format(ids++) }
    )
  }

  fun restart() {
    library.isOpen = false
    core = build()
  }

  fun prepare(amount: String = "1000", assetId: String = BITCOIN, destination: String = OTHER_ADDRESS) =
    runBlocking { core.prepareSend(SendRequest(assetId, destination, amount, FeeRate.NORMAL)) }

  fun confirm(id: String) = runBlocking { core.confirm(id) { sign -> sign("phrase") } }
  fun retry(id: String, approve: suspend () -> Unit = {}) = runBlocking { core.retry(id, approve) }
  fun exportCopy() = runBlocking { core.copySaved(core.makeCopy(root.resolve("temporary"), "password")) }
  fun refresh() = runBlocking { core.refresh() }
  fun view() = runBlocking { core.view() }
}

internal fun assertFails(code: WalletErrorCode, block: () -> Unit) {
  try {
    block()
  } catch (e: WalletFailure) {
    assertEquals(code, e.code)
    return
  }
  failTest("Expected $code")
}
