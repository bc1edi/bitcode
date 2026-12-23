package expo.modules.bitcodelink

import java.io.Closeable
import java.io.IOException
import java.net.Proxy
import java.net.Socket
import java.security.MessageDigest
import java.security.cert.CertificateException
import java.security.cert.X509Certificate
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import javax.net.ssl.HostnameVerifier
import javax.net.ssl.SSLContext
import javax.net.ssl.SSLEngine
import javax.net.ssl.SSLPeerUnverifiedException
import javax.net.ssl.TrustManager
import javax.net.ssl.X509ExtendedTrustManager
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import okhttp3.Call
import okhttp3.Callback
import okhttp3.ConnectionPool
import okhttp3.ConnectionSpec
import okhttp3.EventListener
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Protocol
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.Response
import okio.BufferedSource
import org.json.JSONException
import org.json.JSONObject
import kotlin.coroutines.resumeWithException

internal class FingerprintMismatch : CertificateException("Certificate fingerprint mismatch")

/** Accepts one certificate and nothing else. Authority, name and dates do not count, as the contract says. */
internal class FingerprintTrustManager(private val expected: ByteArray) : X509ExtendedTrustManager() {
  private fun verify(chain: Array<out X509Certificate>?) {
    val leaf = chain?.firstOrNull() ?: throw FingerprintMismatch()
    if (!MessageDigest.isEqual(sha256(leaf.encoded), expected)) throw FingerprintMismatch()
  }

  override fun checkServerTrusted(chain: Array<out X509Certificate>?, authType: String?) = verify(chain)
  override fun checkServerTrusted(chain: Array<out X509Certificate>?, authType: String?, socket: Socket?) = verify(chain)
  override fun checkServerTrusted(chain: Array<out X509Certificate>?, authType: String?, engine: SSLEngine?) = verify(chain)

  private fun refuseClient(): Nothing = throw CertificateException("Client certificates are not supported")
  override fun checkClientTrusted(chain: Array<out X509Certificate>?, authType: String?) = refuseClient()
  override fun checkClientTrusted(chain: Array<out X509Certificate>?, authType: String?, socket: Socket?) = refuseClient()
  override fun checkClientTrusted(chain: Array<out X509Certificate>?, authType: String?, engine: SSLEngine?) = refuseClient()
  override fun getAcceptedIssuers(): Array<X509Certificate> = emptyArray()
}

internal class OpenStream(private val call: Call, private val response: Response) : Closeable {
  val source: BufferedSource get() = response.body!!.source()

  /** Unlike [close], safe while another thread is reading: its read fails. */
  fun cancel() = call.cancel()
  override fun close() = response.close()
}

/** HTTPS calls to the computer: pinned certificate, private addresses only, no redirects, cookies, proxies or silent retries. */
internal class DesktopHttp(
  private val appVersion: String,
  private val connectTimeoutMs: Long = 4_000,
  private val streamOpenTimeoutMs: Long = 10_000,
  private val silenceMs: Long = 60_000,
  private val isAllowedHost: (String) -> Boolean = ::isPrivateIPv4
) {
  private class Pinned(val fingerprint: String, val client: OkHttpClient)
  private class Answer(val call: Call, val response: Response)

  @Volatile private var pinned: Pinned? = null
  @Volatile private var lastHost: String? = null

  suspend fun call(link: Link, method: String, path: String, body: String?, token: String?): Reply {
    val answer = connect(link, readTimeoutMs = REQUEST_TIMEOUT_MS, answerTimeoutMs = null) {
      url("$it$path")
      method(method, body?.toRequestBody(JSON))
      token?.let { value -> header("Authorization", "Bearer $value") }
    }
    return try {
      withContext(Dispatchers.IO) { answer.response.use(::readReply) }
    } catch (e: IOException) {
      throw LinkFailure(0, LinkFailure.UNREACHABLE)
    }
  }

  /** An open event stream. The caller closes it; a silence of [silenceMs] fails its reads. */
  suspend fun openStream(link: Link, chatId: String?, token: String, lastEventId: String?): OpenStream {
    val answer = connect(link, readTimeoutMs = silenceMs, answerTimeoutMs = streamOpenTimeoutMs) {
      url("$it/events" + (chatId?.let { id -> "?chat=$id" } ?: ""))
      header("Accept", "text/event-stream")
      header("Authorization", "Bearer $token")
      lastEventId?.let { id -> header("Last-Event-ID", id) }
    }
    val response = answer.response
    if (response.code == 200 && response.header("Content-Type").orEmpty().startsWith("text/event-stream")) {
      return OpenStream(answer.call, response)
    }
    try {
      withContext(Dispatchers.IO) { response.use(::readReply) }
    } catch (e: IOException) {
      throw LinkFailure(0, LinkFailure.UNREACHABLE)
    }
    throw LinkFailure(response.code, ROUTE_NOT_FOUND)
  }

  /**
   * Tries the known addresses in order. It moves on only when nothing was sent, so no request runs twice.
   * [readTimeoutMs] stays on the socket for the whole answer, so a stream limits the wait for its headers with [answerTimeoutMs].
   */
  private suspend fun connect(link: Link, readTimeoutMs: Long, answerTimeoutMs: Long?, build: Request.Builder.(String) -> Unit): Answer {
    var foundOther = false
    for (host in link.hosts.sortedByDescending { it == lastHost }) {
      if (!isAllowedHost(host)) continue
      val request = Request.Builder().apply { build("https://$host:${link.port}/api/v$PROTOCOL_VERSION") }
        .header("Bitcode-App", "android/$appVersion")
        .header("Accept-Encoding", "identity")
        .build()
      val wasSent = AtomicBoolean()
      val client = clientFor(link.fingerprint).newBuilder()
        .readTimeout(readTimeoutMs, TimeUnit.MILLISECONDS)
        .eventListener(object : EventListener() {
          override fun requestHeadersStart(call: Call) = wasSent.set(true)
        })
        .build()
      try {
        val call = client.newCall(request)
        val response = if (answerTimeoutMs == null) call.await() else withTimeoutOrNull(answerTimeoutMs) { call.await() }
        if (response != null) return Answer(call, response).also { lastHost = host }
        if (wasSent.get()) throw LinkFailure(0, LinkFailure.UNREACHABLE)
      } catch (e: IOException) {
        if (wasSent.get()) throw LinkFailure(0, LinkFailure.UNREACHABLE)
        if (e.isOtherCertificate()) foundOther = true
      }
    }
    throw LinkFailure(0, if (foundOther) LinkFailure.CERTIFICATE_CHANGED else LinkFailure.UNREACHABLE)
  }

  private fun readReply(response: Response): Reply {
    val source = response.body!!.source()
    if (source.request(MAX_REPLY_BYTES + 1)) throw LinkFailure(0, "TOO_LARGE")
    val body = source.readUtf8()
    val isJson = response.header("Content-Type").orEmpty().startsWith("application/json") && body.startsWith("{")
    if (response.isSuccessful && isJson) return Reply(response.code, body)
    val error = try { JSONObject(body).optJSONObject("error") } catch (e: JSONException) { null }
    val code = error?.textOrNull("code")?.takeIf(ERROR_CODE::matches)
    if (error == null || code == null || response.isSuccessful) throw LinkFailure(response.code, ROUTE_NOT_FOUND)
    throw LinkFailure(
      response.code,
      code,
      error.optLong("retryAfterMs", -1).takeIf { it >= 0 },
      error.textOrNull("minAppVersion")
    )
  }

  private fun clientFor(fingerprint: String): OkHttpClient {
    pinned?.takeIf { it.fingerprint == fingerprint }?.let { return it.client }
    val expected = requireNotNull(decodeBase64Url(fingerprint, FINGERPRINT_BYTES)) { "Invalid fingerprint" }
    val trust = FingerprintTrustManager(expected)
    // One SSLContext per fingerprint: a resumed TLS session skips the trust manager.
    val tls = SSLContext.getInstance("TLS").apply { init(null, arrayOf<TrustManager>(trust), null) }
    val identity = HostnameVerifier { _, session ->
      runCatching { MessageDigest.isEqual(sha256(session.peerCertificates[0].encoded), expected) }.getOrDefault(false)
    }
    val client = OkHttpClient.Builder()
      .sslSocketFactory(tls.socketFactory, trust)
      .hostnameVerifier(identity)
      .connectionSpecs(listOf(ConnectionSpec.MODERN_TLS))
      .protocols(listOf(Protocol.HTTP_1_1))
      .proxy(Proxy.NO_PROXY)
      .followRedirects(false)
      .followSslRedirects(false)
      .retryOnConnectionFailure(false)
      // Desktop closes idle connections after a few seconds. A POST must not meet one that is closing.
      .connectionPool(ConnectionPool(0, 1, TimeUnit.SECONDS))
      .connectTimeout(connectTimeoutMs, TimeUnit.MILLISECONDS)
      .build()
    pinned = Pinned(fingerprint, client)
    return client
  }

  private fun Throwable.isOtherCertificate(): Boolean =
    generateSequence(this) { it.cause }.take(10).any { it is FingerprintMismatch || it is SSLPeerUnverifiedException }

  private suspend fun Call.await(): Response = suspendCancellableCoroutine { continuation ->
    continuation.invokeOnCancellation { cancel() }
    enqueue(object : Callback {
      override fun onFailure(call: Call, e: IOException) = continuation.resumeWithException(e)
      override fun onResponse(call: Call, response: Response) = continuation.resume(response) { _, unread, _ -> unread.close() }
    })
  }

  private companion object {
    const val REQUEST_TIMEOUT_MS = 30_000L
    // A chat has at most 1,000,000 characters, and JSON can take six bytes for one of them.
    const val MAX_REPLY_BYTES = 8L * 1024 * 1024
    const val ROUTE_NOT_FOUND = "ROUTE_NOT_FOUND"
    val ERROR_CODE = Regex("[A-Z][A-Z_]{0,63}")
    val JSON = "application/json".toMediaType()
  }
}
