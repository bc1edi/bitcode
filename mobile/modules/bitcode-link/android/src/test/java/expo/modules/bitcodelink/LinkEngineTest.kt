package expo.modules.bitcodelink

import java.util.concurrent.CopyOnWriteArrayList
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.runBlocking
import okhttp3.tls.HeldCertificate
import org.json.JSONArray
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

class LinkEngineTest {
  private val code = "d1v5EQVbRlsPNKzb8Sujng"
  private val texts = NotificationTexts("s", "u", "c", "r", "a", "n")
  private val inBackground = StreamOptions(true, texts)
  private val inForeground = StreamOptions(false, texts)
  private val computer = FakeComputer()
  private val keys = MemoryKeys()
  private val state = MemoryFiles()
  private val sealed = MemoryFiles()
  private val platform = RecordingPlatform()
  private var engine = newEngine()

  private fun newEngine(silenceMs: Long = 60_000) = LinkEngine(
    keys, state, sealed,
    DesktopHttp("1.2.0", connectTimeoutMs = 500, streamOpenTimeoutMs = 1_000, silenceMs = silenceMs, isAllowedHost = ::isTestHost), platform,
    { System.nanoTime() / 1_000_000 }, ::isTestHost
  )

  private fun isTestHost(host: String) = host.startsWith("127.0.0.") || isPrivateIPv4(host)

  private fun request(hosts: List<String> = listOf("127.0.0.1"), fingerprint: String = computer.fingerprint) =
    PairingRequest(hosts, computer.server.port, fingerprint, code, "Pixel")

  private suspend fun link() {
    engine.beginPairing(request())
    assertEquals("approved", engine.pairingStatus().state)
  }

  private fun eventually(what: String, check: () -> Boolean) {
    val end = System.nanoTime() + 8_000_000_000
    while (!check()) {
      if (System.nanoTime() > end) throw AssertionError("$what: ${platform.statuses} ${computer.paths()} ${platform.logs}")
      Thread.sleep(20)
    }
  }

  private fun codeOf(block: suspend () -> Unit): String = runBlocking {
    try { block() } catch (e: LinkFailure) { return@runBlocking e.code }
    throw AssertionError("No failure")
  }

  private suspend fun codeOfOrNull(block: suspend () -> Unit): String? =
    try { block(); null } catch (e: LinkFailure) { e.code }

  private fun chat(run: String, pending: Int = 0) = JSONObject()
    .put("chatId", "chat-1")
    .put("pending", JSONArray().apply { if (pending > 0) put(JSONObject().put("kind", "command").put("count", pending)) })
    .put("lastRun", JSONObject().put("runId", run).put("outcome", "success"))

  private fun event(sequence: Int, name: String, data: String) = "id: 9f2c4e6a8b0d1f35.$sequence\nevent: $name\ndata: $data\n\n"
  private fun closing(reason: String) = "event: closing\ndata: {\"reason\":\"$reason\"}\n\n"
  private fun streams() = computer.requests.filter { it.path!!.startsWith("/api/v1/events") }

  // On Android an exception that no one handles closes the app.
  private val unhandled = CopyOnWriteArrayList<Throwable>()
  private val previousHandler = Thread.getDefaultUncaughtExceptionHandler()

  @Before
  fun recordUnhandledExceptions() = Thread.setDefaultUncaughtExceptionHandler { _, e -> unhandled += e }

  @After
  fun stop() {
    runBlocking { engine.stopStream() }
    computer.server.shutdown()
    Thread.setDefaultUncaughtExceptionHandler(previousHandler)
    assertEquals(emptyList<Throwable>(), unhandled)
  }

  @Test
  fun pairingSignsAndSavesTheLink() = runBlocking {
    val started = engine.beginPairing(request())
    val body = JSONObject(computer.requests.single().body.readUtf8())
    val statement = Statements.pairing(computer.fingerprint, code, body.getString("publicKey"))
    assertEquals(Statements.verificationNumber(statement), started.verificationNumber)
    assertEquals("android/1.2.0", computer.requests.single().getHeader("Bitcode-App"))
    assertNull(engine.getLink())
    assertEquals("approved", engine.pairingStatus().state)
    assertEquals(LinkStatus("stopped"), engine.status)
    assertEquals(deviceIdOf(keys.publicKey(keys.aliases().single())), engine.getLink()!!.deviceId)
    assertFalse(state.texts.values.any { it.contains(code) })
  }

  @Test
  fun aRefusedPairingDeletesItsKey() = runBlocking {
    computer.pairStatus = """{"state":"denied"}"""
    engine.beginPairing(request())
    assertEquals("denied", engine.pairingStatus().state)
    assertTrue(keys.aliases().isEmpty())
    assertEquals("PAIRING_NOT_FOUND", codeOf { engine.pairingStatus() })
  }

  @Test
  fun aLostApprovalIsFoundWithASession() = runBlocking {
    engine.beginPairing(request())
    computer.pairStatus = ""
    assertEquals("approved", engine.pairingStatus().state)
    assertEquals(1, computer.sessions.get())
  }

  @Test
  fun aLostRequestThatWasNotSavedIsNotALink() = runBlocking {
    engine.beginPairing(request())
    computer.pairStatus = ""
    computer.isLinked = false
    assertEquals("PAIRING_NOT_FOUND", codeOf { engine.pairingStatus() })
    assertTrue(keys.aliases().isEmpty())
    assertNull(engine.getLink())
  }

  @Test
  fun aUsedCodeOpensASessionOnlyWithTheKeyThatUsedIt() = runBlocking {
    computer.pairError = 409 to "PAIRING_CODE_USED"
    assertEquals("PAIRING_CODE_USED", codeOf { engine.beginPairing(request()) })
    assertEquals(0, computer.sessions.get())
    computer.pairError = null
    engine.beginPairing(request())
    computer.pairError = 409 to "PAIRING_CODE_USED"
    engine.beginPairing(request())
    assertEquals("approved", engine.pairingStatus().state)
    assertEquals(1, keys.aliases().size)
  }

  @Test
  fun anotherCertificateReceivesNoRequest() {
    val other = sha256(HeldCertificate.Builder().build().certificate.encoded).toBase64Url()
    assertEquals("CERTIFICATE_CHANGED", codeOf { engine.beginPairing(request(fingerprint = other)) })
    assertEquals(0, computer.server.requestCount)
  }

  @Test
  fun publicAddressesAndOddRequestsAreRefused() {
    assertEquals("INVALID_REQUEST", codeOf { engine.beginPairing(request(listOf("8.8.8.8"))) })
    assertEquals("INVALID_REQUEST", codeOf { engine.beginPairing(request(fingerprint = computer.fingerprint + "=")) })
    runBlocking { link() }
    val before = computer.server.requestCount
    listOf("/events", "/session", "/chats?x=1", "/chats/../session", "chats", "/chats/a b").forEach {
      assertEquals("INVALID_REQUEST", codeOf { engine.request("GET", it, null) })
    }
    assertEquals("INVALID_REQUEST", codeOf { engine.setHosts(listOf("example.com")) })
    assertEquals(before, computer.server.requestCount)
  }

  @Test
  fun onlyTheWalletRoutesOfTheContractAreCalled() = runBlocking {
    link()
    val proposal = "/wallet/proposals/7b1f0c52-6a3d-4e8f-9c21-0d4e5f6a7b8c/outcome"
    val copy = "/wallet/backup?copy=c_3925a19d3768aafaf12bd48c7d69e631"
    val known = listOf("PUT" to "/wallet/state", "PUT" to "/wallet/backup", "GET" to "/wallet/backup", "GET" to copy, "GET" to "/wallet/proposals", "POST" to proposal)
    known.forEach { (method, path) ->
      assertEquals("ROUTE_NOT_FOUND", codeOf { engine.request(method, path, if (method == "GET") null else "{}") })
      assertEquals(method, computer.requests.last().method)
      assertEquals(path, computer.paths().last())
    }
    val before = computer.server.requestCount
    val refused = listOf("POST" to "/wallet/state", "PUT" to "/wallet/proposals", "PUT" to "/chats", "GET" to "/wallet/backup?copy=c_1", "GET" to "$copy&x=1", "POST" to "/wallet/proposals/x/outcome")
    refused.forEach { (method, path) -> assertEquals("INVALID_REQUEST", codeOf { engine.request(method, path, null) }) }
    assertEquals(before, computer.server.requestCount)
  }

  @Test
  fun theHelloNamesTheFeaturesAndADisconnectionForgetsThem() = runBlocking {
    link()
    computer.hello = """{"protocol":1,"desktopVersion":"1.4.0","pingMs":25000,"features":["wallet.read",7,"wallet.propose"]}"""
    computer.streams += closing("shutdown")
    engine.startStream(inForeground)
    eventually("features") { platform.statuses.any { it.features == listOf("wallet.read", "wallet.propose") } }
    eventually("disconnection") { platform.statuses.last().phase != "connected" }
    assertTrue(platform.statuses.last().features.isEmpty())
  }

  @Test
  fun aProposalIsAnnouncedWithoutTheScreen() = runBlocking {
    link()
    val id = "7b1f0c52-6a3d-4e8f-9c21-0d4e5f6a7b8c"
    computer.streams += event(42, "wallet.proposal", """{"proposalId":"$id","state":"open"}""") +
      event(43, "wallet.proposal", """{"proposalId":"$id","state":"closed"}""")
    engine.startStream(inBackground)
    eventually("notices") { platform.notices.size == 2 }
    assertEquals(listOf(Notice(id, NoticeKind.PROPOSAL_OPEN), Notice(id, NoticeKind.PROPOSAL_CLOSED)), platform.notices.toList())
  }

  @Test
  fun theNextAddressIsTriedWhenOneDoesNotAnswer() = runBlocking {
    // The server listens on 127.0.0.1 only.
    engine.beginPairing(request(listOf("127.0.0.9", "127.0.0.1")))
    assertEquals("approved", engine.pairingStatus().state)
    assertEquals(200, engine.request("GET", "/chats", null).status)
  }

  @Test
  fun requestsWaitForOneSession() = runBlocking {
    link()
    List(8) { async { engine.request("GET", "/chats", null) } }.awaitAll().forEach { assertEquals(200, it.status) }
    assertEquals(1, computer.sessions.get())
    computer.token = "refused"
    List(8) { async { engine.request("GET", "/chats", null) } }.awaitAll().forEach { assertEquals(200, it.status) }
    assertEquals(2, computer.sessions.get())
  }

  @Test
  fun redirectsAreNotFollowed() = runBlocking {
    link()
    assertEquals("ROUTE_NOT_FOUND", codeOf { engine.request("GET", "/projects", null) })
    assertFalse(computer.paths().contains("/chats"))
  }

  @Test
  fun aHugeAnswerIsRefused() = runBlocking {
    link()
    computer.chats = "{\"x\":\"" + "x".repeat(8 * 1024 * 1024) + "\"}"
    assertEquals("TOO_LARGE", codeOf { engine.request("GET", "/chats", null) })
  }

  @Test
  fun revocationDeletesEverythingAndStaysVisible() = runBlocking {
    link()
    sealed.write("list", "secret")
    computer.streams += event(41, "resync", "{}") + closing("revoked")
    engine.startStream(inBackground)
    eventually("removed") { engine.status == LinkStatus("blocked", "not_linked") }
    assertTrue(keys.aliases().isEmpty())
    assertTrue(sealed.texts.isEmpty())
    assertNull(platform.serviceOptions)
    assertEquals("NOT_LINKED", codeOf { engine.request("GET", "/chats", null) })

    engine = newEngine()
    assertEquals(LinkStatus("blocked", "not_linked"), engine.status)
    assertEquals(listOf("127.0.0.1"), engine.getLink()!!.hosts)
    engine.unlink()
    assertNull(engine.getLink())
    assertEquals(LinkStatus("unlinked"), engine.status)
  }

  @Test
  fun aPhoneRemovedWhileOfflineLearnsItFromTheChallenge() = runBlocking {
    link()
    computer.isLinked = false
    assertEquals("DEVICE_NOT_LINKED", codeOf { engine.request("GET", "/chats", null) })
    assertEquals(LinkStatus("blocked", "not_linked"), engine.status)
    assertTrue(keys.aliases().isEmpty())
  }

  @Test
  fun anInterruptedEraseEndsAtTheNextStart() = runBlocking {
    link()
    sealed.write("list", "secret")
    LinkStore(state).beginErase(byComputer = true)
    engine = newEngine()
    assertTrue(sealed.texts.isEmpty())
    assertTrue(keys.aliases().isEmpty())
    assertFalse(LinkStore(state).isErasing)
  }

  @Test
  fun unlinkingWithAFullDiskStillDeletesEverything() = runBlocking {
    link()
    sealed.write("list", "secret")
    state.isFull = true
    engine.unlink()
    assertTrue(keys.aliases().isEmpty())
    assertTrue(sealed.texts.isEmpty())
    assertEquals(LinkStatus("unlinked"), engine.status)
    engine = newEngine()
    assertNull(engine.getLink())
  }

  @Test
  fun unlinkingSaysWhenDataIsLeftAndCanBeRepeated() = runBlocking {
    link()
    sealed.write("list", "secret")
    sealed.refusesClear = true
    assertEquals("STORAGE_FAILED", codeOf { engine.unlink() })
    assertTrue(keys.aliases().isEmpty())
    assertNull(engine.getLink())
    sealed.refusesClear = false
    engine.unlink()
    assertTrue(sealed.texts.isEmpty())
  }

  @Test
  fun revocationWithAFullDiskStillDeletesEverything() = runBlocking {
    link()
    sealed.write("list", "secret")
    engine.startStream(inBackground)
    eventually("connected") { engine.status.phase == "connected" }
    state.isFull = true
    computer.streams += closing("revoked")
    engine.watchChat("chat-1")
    eventually("removed or lost") { engine.status == LinkStatus("blocked", "not_linked") || unhandled.isNotEmpty() }
    assertTrue(keys.aliases().isEmpty())
    assertTrue(sealed.texts.isEmpty())
    assertNull(platform.serviceOptions)
  }

  @Test
  fun aNewLinkFirstEndsAnInterruptedErase() = runBlocking {
    link()
    sealed.write("list", "secret")
    sealed.refusesClear = true
    codeOfOrNull { engine.unlink() }
    engine.beginPairing(request())
    assertEquals("STORAGE_FAILED", codeOfOrNull { engine.pairingStatus() })
    assertNull(engine.getLink())
    sealed.refusesClear = false
    assertEquals("approved", engine.pairingStatus().state)
    assertNull(sealed.read("list"))
  }

  @Test
  fun aKeyThatCannotSignNowIsRetriedAndDeletesNothing() = runBlocking {
    link()
    sealed.write("list", "secret")
    keys.isBroken = true
    engine.startStream(inBackground)
    eventually("unavailable or lost") { engine.status == LinkStatus("offline", "unavailable") || unhandled.isNotEmpty() }
    assertEquals("UNAVAILABLE", codeOf { engine.request("GET", "/chats", null) })
    assertEquals("secret", sealed.read("list"))
    keys.isBroken = false
    eventually("connected") { engine.status.phase == "connected" }
  }

  @Test
  fun aKeyThatCannotSignNowLetsPairingBeRepeated() = runBlocking {
    keys.isBroken = true
    assertEquals("UNAVAILABLE", codeOf { engine.beginPairing(request()) })
    keys.isBroken = false
    link()
  }

  @Test
  fun anUnreachableComputerDeletesNothing() = runBlocking {
    link()
    sealed.write("list", "secret")
    computer.server.shutdown()
    engine.startStream(inForeground)
    eventually("offline") { engine.status == LinkStatus("offline", "unreachable") }
    assertEquals("secret", sealed.read("list"))
    assertEquals(1, keys.aliases().size)
  }

  @Test
  fun aQuietStreamOutlivesTheTimeAllowedToOpenIt() = runBlocking {
    computer.pauseMs = 2_500
    computer.streams += event(42, "chat.removed", """{"chatId":"chat-1"}""")
    link()
    engine.startStream(inForeground)
    eventually("late event") { platform.events.any { it.name == "chat.removed" } }
    assertEquals(1, streams().size)
  }

  @Test
  fun aSilentStreamIsReopened() = runBlocking {
    engine = newEngine(silenceMs = 500)
    link()
    engine.startStream(inForeground)
    eventually("second stream") { streams().size == 2 }
  }

  @Test
  fun aStreamThatNeverAnswersIsRetried() = runBlocking {
    computer.isMute = true
    link()
    engine.startStream(inForeground)
    eventually("second try") { streams().size == 2 }
    assertTrue(platform.statuses.none { it.phase == "connected" })
  }

  @Test
  fun theStreamResumesFromWhatJavaScriptApplied() = runBlocking {
    link()
    computer.streams += event(41, "resync", "{}") + "event: ping\ndata: {}\n\n" + closing("shutdown")
    engine.startStream(inForeground)
    eventually("resync") { platform.events.any { it.name == "resync" } }
    engine.setResumeId("9f2c4e6a8b0d1f35.41")
    eventually("second stream") { streams().size == 2 }
    assertNull(streams()[0].getHeader("Last-Event-ID"))
    assertEquals("9f2c4e6a8b0d1f35.41", streams()[1].getHeader("Last-Event-ID"))
    assertEquals(listOf("hello", "resync", "closing"), platform.events.map { it.name }.take(3))
  }

  @Test
  fun watchingAChatReopensTheStreamOnce() = runBlocking {
    link()
    engine.startStream(inForeground)
    eventually("connected") { engine.status.phase == "connected" }
    engine.watchChat("chat-1")
    eventually("second stream") { platform.events.count { it.name == "hello" } == 2 }
    engine.watchChat("chat-1")
    engine.startStream(inForeground)
    Thread.sleep(200)
    assertEquals(listOf("/events", "/events?chat=chat-1"), computer.paths().filter { it.startsWith("/events") })
    assertEquals(1, computer.sessions.get())
    assertEquals(listOf("connecting", "connected"), platform.statuses.map { it.phase }.dropWhile { it != "connecting" })
    assertTrue(platform.logs.none { it.startsWith("stream lost") })
  }

  @Test
  fun aNewJavaScriptContextGetsAFullRead() = runBlocking {
    link()
    engine.startStream(inBackground)
    eventually("connected") { engine.status.phase == "connected" }
    engine.setResumeId("9f2c4e6a8b0d1f35.41")
    engine.onJavaScriptGone()
    engine.startStream(inBackground)
    eventually("second stream") { streams().size == 2 }
    assertNull(streams()[1].getHeader("Last-Event-ID"))
  }

  @Test
  fun noticesSurviveTheProcessAndNeedNoJavaScript() = runBlocking {
    link()
    computer.streams += event(41, "resync", "{}")
    computer.chats = """{"cursor":"9f2c4e6a8b0d1f35.41","chats":[${chat("r1")}],"truncated":false}"""
    engine.startStream(inBackground)
    eventually("starting point") { sealed.read(".notices").orEmpty().contains("r1") }
    assertTrue(platform.notices.isEmpty())

    val files = HashMap(state.texts)
    val notices = sealed.read(".notices")!!
    engine.stopStream()
    state.texts.putAll(files)
    sealed.write(".notices", notices)
    computer.streams += event(50, "resync", "{}") + event(51, "chat.updated", """{"chat":${chat("r2", pending = 1)}}""")
    computer.chats = """{"cursor":"9f2c4e6a8b0d1f35.50","chats":[${chat("r2")}],"truncated":false}"""
    engine = newEngine()
    assertTrue(engine.resumeInBackground())
    eventually("notices") { platform.notices.size == 2 }
    val expected = listOf(Notice("chat-1", NoticeKind.ANSWER_READY), Notice("chat-1", NoticeKind.CONFIRMATION_NEEDED))
    assertEquals(expected, platform.notices.toList())
  }

  @Test
  fun logsHaveNoSecrets() = runBlocking {
    link()
    engine.request("GET", "/chats", null)
    codeOf { engine.request("GET", "/chats/2026-chat", null) }
    val logs = platform.logs.joinToString("\n")
    listOf(computer.token, code, "2026-chat", engine.getLink()!!.deviceId, "127.0.0.1").forEach { assertFalse(it, logs.contains(it)) }
    assertTrue(logs.contains("GET /chats/:id 404 ROUTE_NOT_FOUND"))
  }
}
