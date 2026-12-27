package expo.modules.bitcodewallet.engine

import expo.modules.bitcodewallet.WalletErrorCode
import expo.modules.bitcodewallet.WalletFailure
import org.json.JSONException
import org.json.JSONObject

/** The assets that the KaleidoSwap test service trades. Only the contract id tells one from a namesake. */
internal object TestAssets {
  private const val URL = "https://api.signet.kaleidoswap.com/api/v1/market/assets"
  private const val NETWORK = "signetcustom"
  private const val MAX_ASSETS = 100
  private val CONTRACT = Regex("rgb:[A-Za-z0-9_~]{8}(-[A-Za-z0-9_~]{7}){5}")
  private val TICKER = Regex("[A-Z][A-Z0-9]{0,7}")
  private val NAME = Regex("[A-Za-z0-9][A-Za-z0-9 .-]{0,39}")

  fun download(get: (String) -> HttpAnswer = { httpGet(it) }): List<AssetInfo> {
    val answer = get(URL)
    if (answer.status != 200) fail(WalletErrorCode.SERVER_REFUSED, "asset list")
    return parse(answer.body)
  }

  /** One entry out of shape refuses the whole list. */
  fun parse(body: String): List<AssetInfo> = try {
    val root = JSONObject(body)
    val list = root.getJSONArray("assets")
    if (root.get("network") != NETWORK || list.length() > MAX_ASSETS) refused()
    val assets = (0 until list.length()).map { read(list.getJSONObject(it)) }.filterNotNull()
    if (assets.distinctBy { it.id }.size != assets.size) refused()
    assets
  } catch (e: JSONException) {
    refused()
  }

  /** Null for bitcoin and for assets that are no longer traded. */
  private fun read(entry: JSONObject): AssetInfo? {
    val id = entry.get("asset_id")
    val isActive = entry.get("is_active")
    if (isActive !is Boolean) refused()
    if (id == "BTC") return null
    val ticker = entry.get("ticker")
    val name = entry.get("name")
    val precision = entry.get("precision")
    if (id !is String || !CONTRACT.matches(id) || entry.getJSONObject("protocol_ids").get("RGB") != id) refused()
    if (ticker !is String || !TICKER.matches(ticker) || name !is String || !NAME.matches(name)) refused()
    if (precision !is Int || precision !in 0..18) refused()
    return if (isActive) AssetInfo(id, ticker, name, precision, AssetInfo.KALEIDOSWAP_TEST) else null
  }

  private fun refused(): Nothing = throw WalletFailure(WalletErrorCode.SERVER_REFUSED, "asset list")
}
