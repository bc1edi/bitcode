package expo.modules.bitcodewallet.engine

import android.os.Build
import android.util.Base64
import androidx.test.platform.app.InstrumentationRegistry
import expo.modules.bitcodewallet.WalletErrorCode
import expo.modules.bitcodewallet.vault.VaultStorage
import java.io.File
import java.net.InetAddress
import java.net.ServerSocket
import java.net.Socket
import java.util.Collections
import kotlin.concurrent.thread
import java.net.HttpURLConnection
import java.net.URL
import kotlinx.coroutines.runBlocking
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertTrue
import org.rgbtools.AssetFilter
import org.rgbtools.AssetSchema
import org.rgbtools.Assignment
import org.rgbtools.BitcoinNetwork
import org.rgbtools.DatabaseType
import org.rgbtools.IndexerConfig
import org.rgbtools.Invoice as RgbInvoice
import org.rgbtools.OnlineOptions
import org.rgbtools.ReceiveAmountPolicy
import org.rgbtools.Recipient
import org.rgbtools.SinglesigKeys
import org.rgbtools.SyncKeychain
import org.rgbtools.SyncOptions
import org.rgbtools.SyncStrategy
import org.rgbtools.TransferScope
import org.rgbtools.TransferStatus
import org.rgbtools.Wallet
import org.rgbtools.WalletData
import org.rgbtools.WitnessData
import org.rgbtools.WitnessVersion
import org.rgbtools.generateKeys

/** A throwaway chain on the computer that runs the emulator. It exists only here, never in the app. */
internal object Regtest {
  const val HOST = "10.0.2.2"
  const val ESPLORA = "http://$HOST:13002"
  const val PROXY = "rpc://$HOST:3000/json-rpc"
  val servers = WalletServers("own", ESPLORA, PROXY)
  val network = Network(mapOf(0 to "0f9188f13cb7b2c71f2a335e3a4fc328bf5beb436012afca590b1a11466e2206"), "bcrt", "http", "rpc")

  /** Since Android 17 an app needs it to reach the computer that runs the emulator. */
  fun allowTheLocalNetwork() {
    if (Build.VERSION.SDK_INT < 37) return
    val instrumentation = InstrumentationRegistry.getInstrumentation()
    instrumentation.uiAutomation.grantRuntimePermission(instrumentation.targetContext.packageName, "android.permission.ACCESS_LOCAL_NETWORK")
  }

  fun address() = rpc("getnewaddress") as String

  fun mine(blocks: Int = 1) {
    rpc("generatetoaddress", blocks, address())
    val height = rpc("getblockcount").toString()
    repeat(120) {
      if (httpGet("$ESPLORA/blocks/tip/height").body == height) {
        Thread.sleep(500)
        return
      }
      Thread.sleep(250)
    }
    error("Esplora is late")
  }

  /** Makes the node drop what it has not confirmed, as a busy network does with low fees. */
  fun forget(txid: String) {
    rpc("setmocktime", System.currentTimeMillis() / 1000 + 15 * 24 * 3600)
    try { rpc("sendtoaddress", address(), 0.001) } finally { rpc("setmocktime", 0) }
    repeat(120) {
      if (!isKnown(txid)) return
      Thread.sleep(250)
    }
    error("Still in the mempool")
  }

  fun fund(address: String) {
    rpc("sendtoaddress", address, 0.01)
    mine()
  }

  fun isKnown(txid: String) = EsploraServer(ESPLORA).find(txid) != ChainPresence.MISSING

  private fun rpc(method: String, vararg values: Any): Any {
    val connection = URL("http://$HOST:19443/wallet/miner").openConnection() as HttpURLConnection
    connection.readTimeout = 60_000
    connection.doOutput = true
    connection.setRequestProperty("Authorization", "Basic " + Base64.encodeToString("admin:passw".toByteArray(), Base64.NO_WRAP))
    val call = JSONObject(mapOf("jsonrpc" to "1.0", "id" to 1, "method" to method)).put("params", JSONArray(values.toList()))
    connection.outputStream.use { it.write(call.toString().toByteArray()) }
    return JSONObject(connection.inputStream.use { it.readBytes().toString(Charsets.UTF_8) }).get("result")
  }

  fun newFolder(name: String): File =
    File(InstrumentationRegistry.getInstrumentation().targetContext.cacheDir, "regtest/$name-${System.nanoTime()}").apply { mkdirs() }

  fun hours(count: Long): ULong = (System.currentTimeMillis() / 1000 + count * 3600).toULong()
}

/** Another person's wallet, straight on rgb-lib. It issues the asset of the tests. */
internal class Counterparty : AutoCloseable {
  private val keys = generateKeys(BitcoinNetwork.REGTEST, WitnessVersion.TAPROOT)
  private val wallet = Wallet(
    WalletData(Regtest.newFolder("other").path, BitcoinNetwork.REGTEST, DatabaseType.SQLITE, 1u, listOf(AssetSchema.NIA), false, false, false),
    SinglesigKeys(keys.accountXpubVanilla, keys.accountXpubColored, null, keys.masterFingerprint, keys.mnemonic, WitnessVersion.TAPROOT)
  )
  private val online = wallet.goOnline(OnlineOptions(IndexerConfig.Esplora(Regtest.ESPLORA), false, 20u, 0u, emptyMap(), emptyMap()))
  val asset: AssetInfo

  init {
    Regtest.fund(wallet.getAddress())
    wallet.sync(online, SyncOptions(SyncKeychain.Vanilla(20u), SyncStrategy.FULL_SYNC))
    wallet.createUtxos(online, false, 6u, 5_000u, 2uL, false)
    Regtest.mine()
    val issued = wallet.issueAssetNia("TUSD", "Test dollar", 6u, listOf(1_000_000_000uL))
    asset = AssetInfo(issued.assetId, "TUSD", "Test dollar", 6, AssetInfo.KALEIDOSWAP_TEST, 1_000_000_000uL, issued.timestamp * 1000)
  }

  fun pay(invoice: String, amount: ULong) {
    val data = RgbInvoice(invoice).use { it.invoiceData() }
    // A blinded recipient already has the sats.
    val witness = WitnessData(1_000uL, null).takeIf { WitnessRecipient.scriptOf(data.recipientId) != null }
    val recipient = Recipient(
      data.recipientId, witness, Assignment.Fungible(amount), data.transportEndpoints, data.publicKey, data.encryption,
      data.expirationTimestamp
    )
    wallet.send(online, mapOf(asset.id to listOf(recipient)), false, 2uL, 1u, Regtest.hours(1), Regtest.PROXY)
  }

  fun blindedInvoice(amount: ULong? = null) = wallet.blindReceive(
    online, asset.id, assignment(amount), ReceiveAmountPolicy.WHATEVER, Regtest.hours(24), listOf(Regtest.PROXY), 1u, null, null
  ).invoice

  fun witnessInvoice(amount: ULong? = null) = wallet.witnessReceive(
    online, asset.id, assignment(amount), ReceiveAmountPolicy.WHATEVER, Regtest.hours(24), listOf(Regtest.PROXY), 1u, null, null, null
  ).invoice

  private fun assignment(amount: ULong?) = amount?.let { Assignment.Fungible(it) } ?: Assignment.Any

  fun balance(): ULong = wallet.getAssetBalance(asset.id).settled
  fun refresh() { wallet.refresh(online, null, emptyList(), false) }

  /** An invoice that nobody has paid has no transaction and stays open. */
  fun isSettled() = wallet.listTransfers(AssetFilter.Id(asset.id), TransferScope.All).filter { it.txid != null }
    .all { it.status == TransferStatus.SETTLED || it.status == TransferStatus.FAILED }

  fun states() = wallet.listTransfers(AssetFilter.Id(asset.id), TransferScope.All).map { "${it.kind} ${it.status}" }

  override fun close() = wallet.close()
}

/** A server that can go down for real: it passes everything on to another one. */
internal class Relay(private val port: Int) : AutoCloseable {
  private val door = ServerSocket(0, 50, InetAddress.getByName("127.0.0.1"))
  private val sockets = Collections.synchronizedList(mutableListOf<Socket>())
  val address = "127.0.0.1:${door.localPort}"

  @Volatile var isDown = false
    set(value) {
      field = value
      if (value) closeSockets()
    }

  init { thread(isDaemon = true) { runCatching { while (true) pass(door.accept()) } } }

  private fun pass(client: Socket) {
    if (isDown) return client.close()
    val server = Socket(Regtest.HOST, port)
    sockets += listOf(client, server)
    for ((from, to) in listOf(client to server, server to client)) thread(isDaemon = true) {
      runCatching { from.getInputStream().copyTo(to.getOutputStream()) }
      from.close()
      to.close()
    }
  }

  private fun closeSockets() = synchronized(sockets) {
    sockets.forEach { it.close() }
    sockets.clear()
  }

  override fun close() {
    door.close()
    closeSockets()
  }
}

/** Cuts the connection around the send. */
internal class CutLibrary(private val real: LedgerLibrary) : LedgerLibrary by real {
  enum class Cut { NONE, BEFORE, AFTER }

  var cut = Cut.NONE
  var beforeSend = {}
  var isContradicted = false
  var rate: ULong? = null

  override fun open(directory: File, keys: PublicKeys): Ledger {
    val ledger = real.open(directory, keys)
    return object : Ledger by ledger {
      override fun connect(esploraUrl: String) {
        if (isContradicted) fail(WalletErrorCode.BACKUP_OUTDATED)
        ledger.connect(esploraUrl)
      }

      override fun feeRate(blocks: Int) = rate ?: ledger.feeRate(blocks)

      override fun send(kind: DraftKind, signedPsbt: String): String {
        if (cut == Cut.BEFORE) error("cut")
        beforeSend()
        return ledger.send(kind, signedPsbt).also { if (cut == Cut.AFTER) error("cut") }
      }
    }
  }
}

/** The engine of the app, on regtest and with the phrase in memory instead of in the vault. */
internal class TestPhone(
  val phrase: String = generateKeys(BitcoinNetwork.REGTEST, WitnessVersion.TAPROOT).mnemonic, private val known: () -> List<AssetInfo> = { emptyList() }
) : AutoCloseable {
  val library = CutLibrary(RgbLibLibrary(BitcoinNetwork.REGTEST))
  val root = Regtest.newFolder("phone")
  private val catalog = TokenCatalog(VaultStorage(File(root, "catalog"), WalletHost::syncDirectory), known)
  var aheadMs = 0L
  private val openCores = mutableListOf<WalletCore>()
  var core = build()
    private set

  private fun build() = WalletCore(
    EngineFiles(root, WalletHost::syncDirectory), library, Regtest.network, { EsploraServer(it) }, catalog, { System.currentTimeMillis() + aheadMs },
    { "%016x".format(System.nanoTime()) }
  ).also { openCores += it }

  fun start(origin: Origin = Origin.CREATED, servers: WalletServers = Regtest.servers) = apply { core.start(phrase, servers, origin) }

  /** Closes the data as the end of the process does, but through the engine: rgb-lib locks its folder. */
  fun restart() {
    val servers = core.status().servers!!
    runBlocking { core.setServers(servers) }
    core = build()
  }

  fun address() = runBlocking { core.receive(BITCOIN, null) }.text
  fun receive(assetId: String, amount: String?) = runBlocking { core.receive(assetId, amount) }
  fun invoice(assetId: String, amount: String?) = receive(assetId, amount).text
  fun refresh() = runBlocking { core.refresh() }
  fun view() = runBlocking { core.view() }
  fun sats() = view().balances[0]
  fun tokens(asset: AssetInfo) = view().balances.find { it.asset.id == asset.id }

  fun prepare(amount: String, destination: String, assetId: String = BITCOIN) =
    runBlocking { core.prepareSend(SendRequest(assetId, destination, amount, FeeRate.NORMAL)) }

  fun confirm(id: String) = runBlocking { core.confirm(id) { sign -> sign(phrase) } }

  fun exportCopy(file: File) = runBlocking { core.copySaved(core.makeCopy(file, "password")) }
  fun retry(id: String) = runBlocking { core.retry(id) {} }
  fun doubt() = view().movements.single { it.state == MovementState.UNCERTAIN }

  fun fund() = apply {
    Regtest.fund(address())
    refresh()
  }

  fun reserve() {
    val review = runBlocking { core.prepareReserve(FeeRate.NORMAL) }
    assertTrue(confirm(review.id).isSent)
    Regtest.mine()
    refresh()
  }

  override fun close() {
    openCores.forEach { core -> runCatching { runBlocking { core.whileErasing { deleteData -> deleteData() } } } }
  }
}

internal fun settle(phone: TestPhone, other: Counterparty) {
  repeat(8) {
    phone.refresh()
    other.refresh()
    if (phone.view().movements.none { it.state == MovementState.PENDING } && other.isSettled()) return
    Regtest.mine()
  }
  error("Never settled: ${phone.view().movements.map { "${it.isIncoming} ${it.state} ${it.amount}" }}, other ${other.states()}")
}
