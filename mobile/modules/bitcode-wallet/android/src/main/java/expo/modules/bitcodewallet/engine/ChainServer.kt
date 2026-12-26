package expo.modules.bitcodewallet.engine

import expo.modules.bitcodewallet.WalletErrorCode
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URI
import java.net.URL
import org.json.JSONException
import org.json.JSONObject

internal enum class ChainPresence { MISSING, WAITING, CONFIRMED }

/** The few questions the engine asks the Esplora server on its own, to check what rgb-lib does not. */
internal interface ChainServer {
  /** Null when the server has no block at that height. */
  fun blockHash(height: Int): String?
  fun find(txid: String): ChainPresence
  /** The transaction that spends the coin, once in a block. */
  fun spenderOf(outpoint: String): Spender?
}

internal data class Spender(val txid: String, val confirmations: Int)

/**
 * What makes a network this one. All Signets share the first block, so it takes later blocks to tell Mutinynet from
 * the public Signet.
 */
internal class Network(
  private val blocks: Map<Int, String>,
  private val addressPrefix: String,
  private val esploraScheme: String,
  private val proxyScheme: String
) {
  fun check(servers: WalletServers) {
    checkUrl(servers.esploraUrl, esploraScheme)
    checkProxy(servers.rgbProxyUrl)
  }

  fun checkProxy(url: String) = checkUrl(url, proxyScheme)

  fun check(server: ChainServer) {
    if (blocks.any { (height, hash) -> server.blockHash(height) != hash }) fail(WalletErrorCode.WRONG_NETWORK, "blocks")
  }

  /** Returns the address in the form rgb-lib writes it. */
  fun normalizeAddress(text: String): String {
    val address = if (text == text.uppercase()) text.lowercase() else text
    val prefix = SEGWIT_PREFIX.matchAt(address, 0)?.groupValues?.get(1)
    val isForeign = if (prefix != null) prefix != addressPrefix else address.startsWith("1") || address.startsWith("3")
    if (isForeign) fail(WalletErrorCode.WRONG_NETWORK, "address")
    return address
  }

  private fun checkUrl(url: String, scheme: String) {
    if (!url.startsWith("$scheme://")) fail(WalletErrorCode.SERVER_NOT_HTTPS)
    val parts = try { URI(url) } catch (e: java.net.URISyntaxException) { fail(WalletErrorCode.SERVER_URL_INVALID) }
    if (parts.host.isNullOrEmpty() || parts.userInfo != null || parts.query != null || parts.fragment != null) {
      fail(WalletErrorCode.SERVER_URL_INVALID)
    }
  }

  companion object {
    private val SEGWIT_PREFIX = Regex("(bc|tb|bcrt)1")

    val mutinynet = Network(
      blocks = mapOf(
        1 to "000002855893a0a9b24eaffc5efc770558a326fee4fc10c9da22fc19cd2954f9",
        1_000_000 to "000001b77388d54284cbca8d3bfd2bf2c9337086a485dbd784c453d8bdf17d0d"
      ),
      addressPrefix = "tb", esploraScheme = "https", proxyScheme = "rpcs"
    )
  }
}

internal class HttpAnswer(val status: Int, val body: String)

/** Reads a short text. Redirects are refused, because they could lead away from the server the user has chosen. */
internal fun httpGet(url: String, connectMs: Int = 15_000, readMs: Int = 20_000): HttpAnswer {
  val connection = URL(url).openConnection() as HttpURLConnection
  try {
    connection.connectTimeout = connectMs
    connection.readTimeout = readMs
    connection.instanceFollowRedirects = false
    connection.setRequestProperty("Accept", "application/json, text/plain")
    val status = connection.responseCode
    val stream = (if (status < 400) connection.inputStream else connection.errorStream) ?: return HttpAnswer(status, "")
    val bytes = java.io.ByteArrayOutputStream()
    stream.use {
      val chunk = ByteArray(8192)
      while (true) {
        val length = it.read(chunk)
        if (length < 0) break
        bytes.write(chunk, 0, length)
        if (bytes.size() > MAX_ANSWER_BYTES) fail(WalletErrorCode.SERVER_REFUSED, "long answer")
      }
    }
    return HttpAnswer(status, bytes.toString("UTF-8"))
  } catch (e: IOException) {
    fail(WalletErrorCode.SERVER_UNREACHABLE, e.javaClass.simpleName)
  } finally {
    connection.disconnect()
  }
}

private const val MAX_ANSWER_BYTES = 1024 * 1024

internal class EsploraServer(baseUrl: String, private val get: (String) -> HttpAnswer = { httpGet(it) }) : ChainServer {
  private val base = baseUrl.trimEnd('/')

  override fun blockHash(height: Int): String? {
    val answer = get("$base/block-height/$height")
    if (answer.status == 404) return null
    val hash = answer.body.trim()
    if (answer.status != 200 || !HASH.matches(hash)) refused()
    return hash
  }

  /** The path that ends in /status answers 200 also for transactions that do not exist. */
  override fun find(txid: String): ChainPresence {
    val answer = get("$base/tx/$txid")
    if (answer.status == 404) return ChainPresence.MISSING
    if (answer.status != 200) refused()
    try {
      val transaction = JSONObject(answer.body)
      if (transaction.getString("txid") != txid) refused()
      return if (transaction.getJSONObject("status").getBoolean("confirmed")) ChainPresence.CONFIRMED else ChainPresence.WAITING
    } catch (e: JSONException) {
      refused()
    }
  }

  override fun spenderOf(outpoint: String): Spender? {
    val (txid, vout) = outpoint.split(':')
    val answer = get("$base/tx/$txid/outspend/$vout")
    if (answer.status == 404) return null
    if (answer.status != 200) refused()
    try {
      val spend = JSONObject(answer.body)
      if (!spend.getBoolean("spent") || !spend.getJSONObject("status").getBoolean("confirmed")) return null
      val spender = spend.getString("txid")
      if (!HASH.matches(spender)) refused()
      val tip = get("$base/blocks/tip/height")
      val height = tip.body.trim().toIntOrNull()
      if (tip.status != 200 || height == null) refused()
      return Spender(spender, height - spend.getJSONObject("status").getInt("block_height") + 1)
    } catch (e: JSONException) {
      refused()
    }
  }

  private fun refused(): Nothing = fail(WalletErrorCode.SERVER_REFUSED, "esplora")

  private companion object {
    val HASH = Regex("[0-9a-f]{64}")
  }
}
