package expo.modules.bitcodewallet.engine

import expo.modules.bitcodewallet.WalletErrorCode
import expo.modules.bitcodewallet.vault.VaultStorage
import java.io.File
import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject

/** Where the data comes from decides how far it can be trusted. */
internal enum class Origin { CREATED, PHRASE, COPY }

/** What the engine remembers besides the files of rgb-lib. No phrase, no private key. */
internal data class EngineState(
  val keys: PublicKeys,
  /** The folder of the rgb-lib data. A new wallet gets a new one, so nothing is ever written over old data. */
  val folder: String,
  val origin: Origin,
  val servers: WalletServers,
  val refreshedAt: Long? = null,
  /** The coins on the chain do not match the data. Cleared only by a check that succeeds. */
  val isBlocked: Boolean = false,
  val isMissingAssets: Boolean = false,
  val copyMadeAt: Long? = null,
  /** The asset data inside the last copy. */
  val copyDigest: String? = null,
  /** When a transaction was first seen, for those without a block yet. */
  val firstSeen: Map<String, Long> = emptyMap(),
  /** Tells this wallet from another one on the computer. Null in the data of an app that did not have it. */
  val walletId: String? = null
)

internal enum class SendState {
  ATTEMPTED, SENT,
  /** It can never confirm: its coins went elsewhere, or its receiver can no longer get it. */
  FAILED
}

/** One transaction the user has approved. ATTEMPTED is written before it leaves, so a crash leaves it in doubt. */
internal data class SendRecord(
  val txid: String, val kind: DraftKind, val assetId: String, val amount: ULong, val fee: ULong, val at: Long, val state: SendState,
  /** Only for assets, in seconds: when the proxy stops accepting the transfer. */
  val expiresAt: Long? = null,
  /** The signed transaction, so that only the very same one can be sent again. Bitcoin keeps it until the first block. */
  val signed: String? = null
) {
  fun settled(outcome: SendState) =
    copy(state = outcome, signed = signed.takeIf { outcome == SendState.SENT && kind != DraftKind.ASSET })
}

internal class EngineFiles(val root: File, syncDirectory: (File) -> Unit) {
  private val storage = VaultStorage(root, syncDirectory)

  fun readState(): EngineState? = storage.read(STATE)?.let { bytes -> readable { stateOf(JSONObject(String(bytes))) } }
  fun writeState(state: EngineState) = storage.write(STATE, jsonOf(state).toString().toByteArray())

  /** The servers chosen for a wallet that is still being created. */
  fun readChosenServers(): WalletServers? = storage.read(CHOSEN_SERVERS)?.let { bytes -> readable { serversOf(JSONObject(String(bytes))) } }
  fun writeChosenServers(servers: WalletServers) = storage.write(CHOSEN_SERVERS, JSONObject(servers.toMap()).toString().toByteArray())
  fun clearChosenServers() = storage.delete(CHOSEN_SERVERS)

  fun readSends(): List<SendRecord> = storage.read(SENDS)?.let { bytes ->
    readable { JSONArray(String(bytes)).objects().map(::sendOf) }
  } ?: emptyList()

  fun writeSends(sends: List<SendRecord>) = storage.write(SENDS, JSONArray(sends.map(::jsonOf)).toString().toByteArray())
  fun clearSends() = storage.delete(SENDS)

  /** Notes of JavaScript about this wallet, which end with it. */
  fun readRecords(): String? = storage.read(RECORDS)?.let { String(it) }
  fun writeRecords(text: String) = storage.write(RECORDS, text.toByteArray())
  fun clearRecords() = storage.delete(RECORDS)

  fun folder(name: String) = File(root, name)

  /** Keeps nothing of the wallet. The caller has closed it. */
  fun erase() {
    if (!root.deleteRecursively() && root.exists()) fail(WalletErrorCode.STORAGE_FAILED, "erase")
  }

  private inline fun <T> readable(block: () -> T): T = try {
    block()
  } catch (e: JSONException) {
    fail(WalletErrorCode.WALLET_DAMAGED, "engine data")
  } catch (e: IllegalArgumentException) {
    fail(WalletErrorCode.WALLET_DAMAGED, "engine data")
  }

  private fun jsonOf(state: EngineState) = JSONObject()
    .put("vanilla", state.keys.vanilla).put("colored", state.keys.colored).put("fingerprint", state.keys.fingerprint)
    .put("folder", state.folder).put("origin", state.origin.name).put("servers", JSONObject(state.servers.toMap()))
    .putOpt("refreshedAt", state.refreshedAt).put("isBlocked", state.isBlocked).put("isMissingAssets", state.isMissingAssets)
    .putOpt("copyMadeAt", state.copyMadeAt).putOpt("copyDigest", state.copyDigest)
    .putOpt("walletId", state.walletId)
    .put("firstSeen", JSONObject(state.firstSeen))

  private fun stateOf(json: JSONObject): EngineState {
    val seen = json.getJSONObject("firstSeen")
    return EngineState(
      keys = PublicKeys(json.getString("vanilla"), json.getString("colored"), json.getString("fingerprint")),
      folder = json.getString("folder").also { require(FOLDER.matches(it)) },
      origin = Origin.valueOf(json.getString("origin")),
      servers = serversOf(json.getJSONObject("servers")),
      refreshedAt = json.longOrNull("refreshedAt"),
      isBlocked = json.optBoolean("isBlocked"),
      isMissingAssets = json.getBoolean("isMissingAssets"),
      copyMadeAt = json.longOrNull("copyMadeAt"),
      copyDigest = json.textOrNull("copyDigest"),
      firstSeen = seen.keys().asSequence().associateWith(seen::getLong),
      walletId = json.textOrNull("walletId")
    )
  }

  private fun serversOf(json: JSONObject) = WalletServers(json.getString("kind"), json.getString("esploraUrl"), json.getString("rgbProxyUrl"))

  private fun jsonOf(send: SendRecord) = JSONObject()
    .put("txid", send.txid).put("kind", send.kind.name).put("assetId", send.assetId).put("amount", "${send.amount}")
    .put("fee", "${send.fee}").put("at", send.at).put("state", send.state.name).putOpt("expiresAt", send.expiresAt).putOpt("signed", send.signed)

  private fun sendOf(json: JSONObject) = SendRecord(
    json.getString("txid"), DraftKind.valueOf(json.getString("kind")), json.getString("assetId"),
    json.getString("amount").toULong(), json.getString("fee").toULong(), json.getLong("at"), SendState.valueOf(json.getString("state")),
    json.longOrNull("expiresAt"), json.textOrNull("signed")
  )

  private fun JSONArray.objects() = (0 until length()).map(::getJSONObject)
  private fun JSONObject.longOrNull(key: String) = if (has(key)) getLong(key) else null
  private fun JSONObject.textOrNull(key: String) = if (has(key)) getString(key) else null

  companion object {
    private const val STATE = "state.json"
    private const val SENDS = "sends.json"
    private const val RECORDS = "records.json"
    private const val CHOSEN_SERVERS = "servers.json"
    val FOLDER = Regex("wallet-[0-9a-f]{16}")
  }
}
