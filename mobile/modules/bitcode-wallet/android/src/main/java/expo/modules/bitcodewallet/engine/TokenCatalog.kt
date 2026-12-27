package expo.modules.bitcodewallet.engine

import expo.modules.bitcodewallet.WalletFailure
import expo.modules.bitcodewallet.vault.VaultStorage
import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject

/**
 * Every contract that a valid list has ever named, and which of them the latest list trades. The service can issue
 * a token again under a new contract, so a contract stays known, with the data of its first appearance.
 *
 * Only the contracts written here are recognised. A list comes from the network, so it can name a token but never
 * vouch for it.
 *
 * It holds public data only and outlives the wallet: a copy restored later may carry an old token.
 */
internal class TokenCatalog(
  private val storage: VaultStorage, private val download: () -> List<AssetInfo>, private val downloadNow: () -> List<AssetInfo> = download
) {
  private class Saved(val known: List<AssetInfo>, val active: List<String>)

  fun find(id: String): AssetInfo? = knownOf(read()).find { it.id == id }

  fun isRecognised(id: String) = BUILT_IN.any { it.id == id }

  /** Fails like the download, and then changes nothing. */
  fun refresh() {
    merge(download())
  }

  /**
   * What can be received before owning it. The first is always a recognised USDT, whatever the list says. The network
   * is asked only when no list was ever saved.
   */
  fun receivable(): List<AssetInfo> {
    val saved = read() ?: try {
      merge(downloadNow())
    } catch (e: WalletFailure) {
      null
    }
    val known = knownOf(saved)
    val active = saved?.active.orEmpty().mapNotNull { id -> known.find { it.id == id } }
    val (recognised, others) = active.partition { isRecognised(it.id) }
    return recognised.ifEmpty { listOf(CURRENT_USDT) } + others
  }

  @Synchronized
  private fun merge(list: List<AssetInfo>): Saved {
    val merged = Saved(knownOf(read()).plus(list).distinctBy { it.id }, list.map { it.id })
    storage.write(FILE, JSONObject()
      .put("known", JSONArray(merged.known.map { JSONObject(it.toMap()) })).put("active", JSONArray(merged.active))
      .toString().toByteArray())
    return merged
  }

  private fun knownOf(saved: Saved?) = (BUILT_IN + saved?.known.orEmpty().map { it.copy(source = AssetInfo.UNKNOWN) }).distinctBy { it.id }

  /** A file that cannot be understood counts as missing: the next list writes it again. */
  private fun read(): Saved? = storage.read(FILE)?.let { bytes ->
    try {
      val json = JSONObject(String(bytes))
      val known = json.getJSONArray("known")
      val active = json.getJSONArray("active")
      Saved(
        List(known.length()) {
          val asset = known.getJSONObject(it)
          AssetInfo(asset.getString("id"), asset.getString("ticker"), asset.getString("name"), asset.getInt("precision"), AssetInfo.UNKNOWN)
        },
        List(active.length(), active::getString)
      )
    } catch (e: JSONException) {
      null
    }
  }

  companion object {
    private const val FILE = "tokens.json"
    // The same contracts as Desktop and the terminal (src/rgb/tokens.mjs).
    private val CURRENT_USDT = usdt("rgb:rHl0WnFw-o_q5Ms6-iBo5mbV-v4V_Wmg-_UY93Ya-fQLQ7Vo")
    private val BUILT_IN = listOf(
      CURRENT_USDT,
      // Traded until December 2026, when the service issued its test USDT again.
      usdt("rgb:lX~ToKsO-Iup7dJ5-UM794sA-9WD21ge-VHYzBGb-E9PA_h0")
    )

    private fun usdt(id: String) = AssetInfo(id, "USDT", "Tether USD", 6, AssetInfo.KALEIDOSWAP_TEST)
  }
}
