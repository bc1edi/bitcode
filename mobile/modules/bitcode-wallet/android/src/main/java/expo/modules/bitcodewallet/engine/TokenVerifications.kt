package expo.modules.bitcodewallet.engine

import expo.modules.bitcodewallet.WalletErrorCode
import expo.modules.bitcodewallet.WalletFailure
import expo.modules.bitcodewallet.vault.VaultStorage
import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject

internal data class TokenVerification(val assetId: String, val at: Long) {
  fun toMap() = mapOf("assetId" to assetId, "at" to at)
}

/**
 * The tokens whose full contract ID the user has compared with a published one. Only the screen of the app asks to save
 * one: nothing arrives from Desktop or from the agent. It is deleted with the wallet, because it names its tokens.
 */
internal class TokenVerifications(private val storage: VaultStorage, private val now: () -> Long) {
  /** Without a readable list every token is simply still to be verified. */
  @Synchronized
  fun all(): List<TokenVerification> = try {
    storage.read(FILE)?.let { parse(String(it)) }.orEmpty()
  } catch (e: WalletFailure) {
    emptyList()
  } catch (e: JSONException) {
    emptyList()
  }

  @Synchronized
  fun verify(assetId: String, publishedId: String): List<TokenVerification> {
    val contract = contractOf(assetId) ?: fail(WalletErrorCode.ASSET_UNKNOWN, "contract")
    if (contractOf(publishedId) != contract) fail(WalletErrorCode.ASSET_MISMATCH, "contract")
    return save(all().filter { it.assetId != assetId } + TokenVerification(assetId, now()))
  }

  @Synchronized
  fun forget(assetId: String): List<TokenVerification> {
    val known = all()
    val left = known.filter { it.assetId != assetId }
    return if (left == known) known else save(left)
  }

  private fun save(list: List<TokenVerification>): List<TokenVerification> {
    val tokens = list.map { JSONObject().put("assetId", it.assetId).put("method", COMPARED).put("at", it.at) }
    storage.write(FILE, JSONObject().put("version", VERSION).put("tokens", JSONArray(tokens)).toString().toByteArray())
    return list
  }

  private fun parse(text: String): List<TokenVerification> {
    val json = JSONObject(text)
    if (json.getInt("version") != VERSION) return emptyList()
    val tokens = json.getJSONArray("tokens")
    return (0 until tokens.length()).mapNotNull(tokens::optJSONObject)
      .filter { it.optString("method") == COMPARED && contractOf(it.optString("assetId")) != null && it.optLong("at") > 0 }
      .map { TokenVerification(it.getString("assetId"), it.getLong("at")) }.distinctBy { it.assetId }
  }

  companion object {
    private const val FILE = "verified-tokens.json"
    private const val VERSION = 1
    private const val COMPARED = "compared"
    private val CONTRACT = Regex("[A-Za-z0-9_~]{43}")
    private val SPACE = Regex("\\s+")
    private val PREFIX = Regex("^rgb:", RegexOption.IGNORE_CASE)

    /** "rgb:" and the hyphens only make an ID easier to read; every other character counts. */
    fun contractOf(text: String): String? =
      text.replace(SPACE, "").replace(PREFIX, "").replace("-", "").takeIf(CONTRACT::matches)
  }
}
