package expo.modules.bitcodelink

import java.io.IOException
import java.security.KeyPair
import java.security.KeyPairGenerator
import java.security.ProviderException
import java.security.Signature
import java.security.spec.ECGenParameterSpec
import java.util.concurrent.ConcurrentLinkedQueue
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger
import okhttp3.Protocol
import okhttp3.mockwebserver.Dispatcher
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import okhttp3.mockwebserver.RecordedRequest
import okhttp3.mockwebserver.SocketPolicy
import okhttp3.tls.HandshakeCertificates
import okhttp3.tls.HeldCertificate

internal class MemoryFiles : TextFiles {
  val texts = HashMap<String, String>()
  /** A full disk refuses writes and still deletes. */
  @Volatile var isFull = false
  @Volatile var refusesClear = false
  @Synchronized override fun read(name: String) = texts[name]
  @Synchronized override fun write(name: String, text: String) {
    if (isFull) throw IOException("No space left")
    texts[name] = text
  }
  @Synchronized override fun delete(name: String) { texts.remove(name) }
  @Synchronized override fun clear() {
    if (refusesClear) throw IOException("Cannot delete a file")
    texts.clear()
  }
}

internal class MemoryKeys : DeviceKeys {
  private val pairs = LinkedHashMap<String, KeyPair>()
  private var created = 0
  @Volatile var isBroken = false

  @Synchronized override fun create(): String = "key-${created++}".also {
    pairs[it] = KeyPairGenerator.getInstance("EC").apply { initialize(ECGenParameterSpec("secp256r1")) }.generateKeyPair()
  }
  override fun publicKey(alias: String): ByteArray = pairs.getValue(alias).public.encoded
  override fun sign(alias: String, statement: ByteArray): ByteArray? {
    if (isBroken) throw ProviderException("Keystore operation failed")
    return pairs[alias]?.let { Signature.getInstance("SHA256withECDSA").run { initSign(it.private); update(statement); sign() } }
  }
  @Synchronized override fun delete(alias: String) { pairs.remove(alias) }
  @Synchronized override fun aliases() = pairs.keys.toList()
}

internal class RecordingPlatform : LinkPlatform {
  val statuses = CopyOnWriteArrayList<LinkStatus>()
  val events = CopyOnWriteArrayList<SseEvent>()
  val notices = CopyOnWriteArrayList<Notice>()
  val logs = CopyOnWriteArrayList<String>()
  @Volatile var serviceOptions: StreamOptions? = null
  override fun onStatus(status: LinkStatus) { statuses += status }
  override fun onStreamEvent(event: SseEvent) { events += event }
  override fun onNotice(notice: Notice) { notices += notice }
  override fun clearNotices() = Unit
  override fun setService(options: StreamOptions?) { serviceOptions = options }
  override fun log(message: String) { logs += message }
}

/** A computer that answers like Desktop. Each stream sends the next text of [streams] and stays open unless it ends with "closing". */
internal class FakeComputer : Dispatcher() {
  private val certificate = HeldCertificate.Builder().build()
  val fingerprint = sha256(certificate.certificate.encoded).toBase64Url()
  val requests = CopyOnWriteArrayList<RecordedRequest>()
  val streams = ConcurrentLinkedQueue<String>()
  val sessions = AtomicInteger()
  @Volatile var pairStatus = """{"state":"approved","deviceId":"d_1"}"""
  @Volatile var pairError: Pair<Int, String>? = null
  @Volatile var isLinked = true
  @Volatile var isMute = false
  /** Pause between the hello of a stream and the rest of it. */
  @Volatile var pauseMs = 0L
  @Volatile var token = ""
  @Volatile var chats = """{"cursor":"9f2c4e6a8b0d1f35.41","chats":[],"truncated":false}"""
  @Volatile var hello = """{"protocol":1,"desktopVersion":"1.2.0","pingMs":25000}"""
  val server = MockWebServer().apply {
    protocols = listOf(Protocol.HTTP_1_1)
    useHttps(HandshakeCertificates.Builder().heldCertificate(certificate).build().sslSocketFactory(), false)
    dispatcher = this@FakeComputer
    start()
  }

  fun paths() = requests.map { it.path!!.removePrefix("/api/v1") }

  override fun dispatch(request: RecordedRequest): MockResponse {
    requests += request
    return when (val path = request.path!!.removePrefix("/api/v1").substringBefore('?')) {
      "/pair" -> pairError?.let { (status, code) -> error(status, code) }
        ?: json("""{"pairingId":"C6l5WFdhqSRak43NC9JCOA","state":"waiting","expiresInMs":120000,"pollAfterMs":1000}""", 202)
      "/pair/status" -> if (pairStatus.isEmpty()) error(404, "PAIRING_NOT_FOUND") else json(pairStatus)
      "/challenge" -> if (!isLinked) error(403, "DEVICE_NOT_LINKED")
        else json("""{"challenge":"HnWFnU2D2v4knx0xP0UDiEQsNNHGTWBDy8ARhJjz1-4","expiresAt":1798056060000,"expiresInMs":60000}""")
      "/session" -> {
        val number = sessions.incrementAndGet().toByte()
        token = ByteArray(32) { number }.toBase64Url()
        json("""{"token":"$token","expiresInMs":3600000,"desktopVersion":"1.2.0"}""")
      }
      else -> if (request.getHeader("Authorization") != "Bearer $token") error(401, "TOKEN_INVALID") else data(path)
    }
  }

  private fun data(path: String): MockResponse = when (path) {
    "/chats" -> json(chats)
    "/events" -> if (isMute) MockResponse().setSocketPolicy(SocketPolicy.NO_RESPONSE) else {
      val greeting = "event: hello\ndata: $hello\n\n"
      val text = greeting + streams.poll().orEmpty()
      val response = MockResponse().setHeader("Content-Type", "text/event-stream; charset=utf-8").setBody(text)
      if (pauseMs > 0) response.throttleBody(greeting.length.toLong(), pauseMs, TimeUnit.MILLISECONDS)
      // A length that never arrives keeps the connection open.
      if (text.contains("event: closing")) response.setSocketPolicy(SocketPolicy.DISCONNECT_AT_END)
      else response.setHeader("Content-Length", 1_000_000)
    }
    "/projects" -> MockResponse().setResponseCode(302).setHeader("Location", "/api/v1/chats")
    else -> error(404, "ROUTE_NOT_FOUND")
  }

  private fun json(body: String, status: Int = 200) =
    MockResponse().setResponseCode(status).setHeader("Content-Type", "application/json; charset=utf-8").setBody(body)

  private fun error(status: Int, code: String) = json("""{"error":{"code":"$code","message":"m"}}""", status)

}
