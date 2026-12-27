package expo.modules.bitcodelink

import java.io.IOException
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.CoroutineExceptionHandler
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.delay
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import org.json.JSONException
import org.json.JSONObject

/**
 * The link with the computer: key, session, event stream, reconnection and notifications.
 * All state belongs to one thread at a time; blocking work leaves it.
 */
internal class LinkEngine(
  private val keys: DeviceKeys,
  files: TextFiles,
  private val sealed: TextFiles,
  private val http: DesktopHttp,
  private val platform: LinkPlatform,
  private val clock: () -> Long,
  private val isAllowedHost: (String) -> Boolean = ::isPrivateIPv4,
  private val policy: ReconnectPolicy = ReconnectPolicy(),
  private val thread: CoroutineDispatcher = Dispatchers.IO.limitedParallelism(1)
) {
  // Without it an unexpected failure would close the app.
  private val lastResort = CoroutineExceptionHandler { _, e -> platform.log("unexpected ${e.javaClass.simpleName}") }
  private val scope = CoroutineScope(SupervisorJob() + thread + lastResort)
  private val store = LinkStore(files)
  private val sessions = SessionKeeper(http, keys, scope, clock)
  private val pairing = Pairing(http, keys, sessions, isAllowedHost, ::adopt)

  @Volatile var status = idleStatus()
    private set
  val streamOptions: StreamOptions? get() = store.stream

  private var follower: Job? = null
  private var stream: OpenStream? = null
  private var listReader: Job? = null
  private val wake = Channel<Unit>(Channel.CONFLATED)

  private var notices: ChatNotices? = null
  private var savedNotices: String? = null
  private var watchedChat: String? = null
  private var resumeId: String? = null
  private var lastByteAt = 0L
  private var refusal: LinkFailure? = null
  private var needsFullRead = true
  /** Keys of erased links that Keystore has not deleted yet. */
  private val staleKeys = mutableSetOf<String>()

  init {
    val used = store.link?.alias
    runCatching { staleKeys += keys.aliases().filter { it != used } }
    if (store.isErasing) finishErase() else deleteStaleKeys()
  }

  suspend fun beginPairing(request: PairingRequest): PairingStarted = onThread { pairing.begin(request) }
  suspend fun pairingStatus(): PairingStatus = onThread { pairing.status() }
  suspend fun cancelPairing() = onThread { pairing.cancel() }

  /** Also the link that the computer removed, until [unlink]. */
  suspend fun getLink(): Link? = onThread { store.link ?: store.removed }

  suspend fun setHosts(hosts: List<String>) = onThread {
    val link = store.link ?: throw LinkFailure(0, LinkFailure.NOT_LINKED)
    if (hosts.isEmpty() || hosts.size > MAX_HOSTS || !hosts.all(isAllowedHost)) throw LinkFailure(0, "INVALID_REQUEST")
    store.saveLink(link.copy(hosts = hosts.distinct()))
    if (follower != null && status.phase != "connected") follow()
  }

  /** The link is gone in any case. The failure says that some data is left, and another call deletes it. */
  suspend fun unlink() = onThread {
    pairing.cancel()
    if (!erase(byComputer = false)) throw LinkFailure(0, LinkFailure.STORAGE_FAILED)
  }

  suspend fun request(method: String, path: String, body: String?): Reply = onThread {
    if (!isDataRoute(method, path)) throw LinkFailure(0, "INVALID_REQUEST")
    val link = store.link ?: throw LinkFailure(0, LinkFailure.NOT_LINKED)
    refusal?.let { throw it }
    val startedAt = clock()
    try {
      withSession(link) { http.call(link, method, path, body, it) }
        .also { log(method, path, it.status.toString(), startedAt) }
    } catch (e: LinkFailure) {
      log(method, path, "${e.status} ${e.code}", startedAt)
      when (e.code) {
        "DEVICE_NOT_LINKED" -> eraseIfCurrent(link)
        "APP_TOO_OLD" -> {
          refusal = e
          if (follower != null) follow()
        }
      }
      throw e
    }
  }

  /** True when the background was just turned on: the moment to ask for the notification permission. */
  suspend fun startStream(options: StreamOptions): Boolean = onThread {
    val link = store.link ?: return@onThread false
    val previous = store.stream
    if (previous != options) store.saveStream(options)
    if (options.background) loadNotices() else forgetNotices()
    platform.setService(options.takeIf { it.background })
    val gainsNotices = options.background && previous?.background != true
    if (follower == null || needsFullRead) follow()
    else if (gainsNotices && status.phase == "connected") readList(link)
    gainsNotices
  }

  suspend fun stopStream() = onThread {
    stopFollowing()
    forgetNotices()
    platform.setService(null)
    if (store.link != null) publish(LinkStatus("stopped"))
    store.saveStream(null)
  }

  fun reconnect() = post { retryNow() }

  suspend fun watchChat(chatId: String?) = onThread {
    if (chatId != null && !isChatId(chatId)) throw LinkFailure(0, "INVALID_REQUEST")
    if (chatId != null) platform.onNotice(Notice(chatId, NoticeKind.CHAT_OPENED))
    if (chatId == watchedChat) return@onThread
    watchedChat = chatId
    if (follower != null) follow()
  }

  fun setResumeId(id: String?) = post { resumeId = id?.takeIf { EventId.parse(it) != null } }

  /** JavaScript is gone or started again: whatever it had applied is lost, and nothing shows a chat. */
  fun onJavaScriptGone() = post {
    val wasWatching = watchedChat != null
    watchedChat = null
    if (follower != null) {
      if (store.stream?.background != true) {
        stopFollowing()
        publish(LinkStatus("stopped"))
      } else if (wasWatching) {
        follow()
      }
    }
    resumeId = null
    needsFullRead = true
  }

  /** The system restarted the service after closing the process. False when there is nothing to follow. */
  suspend fun resumeInBackground(): Boolean = onThread {
    if (store.link == null || store.stream?.background != true) return@onThread false
    loadNotices()
    if (follower == null) follow()
    true
  }

  /** Android may have refused the service while the app was not visible. */
  fun onAppVisible() = post {
    retryNow()
    store.stream?.takeIf { it.background && follower != null }?.let(platform::setService)
  }

  fun onNetworkChanged() = post {
    if (follower == null) return@post
    if (status.phase == "connected") follow() else wake.trySend(Unit)
  }

  /** Runs in the order of the calls. */
  private fun post(block: () -> Unit) {
    scope.launch { block() }
  }

  private suspend fun <T> onThread(block: suspend () -> T): T = withContext(thread) { block() }

  private suspend fun <T> withSession(link: Link, call: suspend (token: String) -> T): T {
    val token = sessions.token(link)
    return try {
      call(token)
    } catch (e: LinkFailure) {
      if (e.code != "TOKEN_INVALID") throw e
      call(sessions.token(link, refused = token))
    }
  }

  private fun retryNow() {
    refusal = null
    if (follower == null) return
    if (status.phase == "connected") {
      if (clock() - lastByteAt > QUIET_MS) follow()
      return
    }
    publish(LinkStatus("connecting"))
    wake.trySend(Unit)
  }

  /** Starts the stream, or replaces it. After this no event of the previous one is delivered. */
  private fun follow() {
    val link = store.link ?: return
    stopFollowing()
    if (needsFullRead) resumeId = null
    needsFullRead = false
    if (status.phase != "connected") publish(LinkStatus("connecting"))
    follower = scope.launch {
      while (true) {
        val step = attempt(link) ?: return@launch
        listReader?.cancel()
        publish(step.status.copy(desktopVersion = status.desktopVersion))
        pause(step)
      }
    }
  }

  private fun stopFollowing() {
    listReader?.cancel()
    follower?.cancel()
    follower = null
    // A blocked read does not notice the cancellation of its coroutine.
    stream?.cancel()
    stream = null
  }

  private suspend fun pause(step: Step) {
    delay(step.minWaitMs)
    if (step.waitMs == null) wake.receive() else withTimeoutOrNull(step.waitMs - step.minWaitMs) { wake.receive() }
  }

  /** One connection from start to end. Null when there is no link to follow any more. */
  private suspend fun attempt(link: Link): Step? {
    val startedAt = clock()
    var token = ""
    try {
      refusal?.let { throw it }
      val opened = withSession(link) { token = it; http.openStream(link, watchedChat, it, resumeId) }
      stream = opened
      opened.use {
        val reader = SseReader(it.source)
        while (true) {
          val event = withContext(Dispatchers.IO) { reader.next() } ?: break
          lastByteAt = clock()
          onEvent(link, event)
          if (event.name != "closing") continue
          val reason = runCatching { JSONObject(event.data).textOrNull("reason") }.getOrNull()
          platform.log("stream closing $reason")
          if (reason == "revoked") {
            eraseIfCurrent(link)
            return null
          }
          if (reason == "token_expired") sessions.discard(token)
          // A stream replaced soon after it opened waits, so that two of them cannot chase each other.
          val isExpected = reason == "token_expired" || reason == "replaced"
          return policy.afterEnd(immediately = isExpected && clock() - startedAt > SETTLED_MS)
        }
      }
      platform.log("stream ended")
      return policy.afterEnd(immediately = false)
    } catch (e: IOException) {
      // The read of a replaced stream fails like a lost one: only the current follower may go on.
      currentCoroutineContext().ensureActive()
      platform.log("stream lost ${e.javaClass.simpleName}")
      return policy.afterEnd(immediately = false)
    } catch (e: LinkFailure) {
      currentCoroutineContext().ensureActive()
      log("GET", "/events", "${e.status} ${e.code}", startedAt)
      if (e.code == "DEVICE_NOT_LINKED") {
        eraseIfCurrent(link)
        return null
      }
      if (e.code == "CHAT_NOT_FOUND" && watchedChat != null) {
        watchedChat = null
        return policy.afterEnd(immediately = true)
      }
      if (e.code == "APP_TOO_OLD") refusal = e
      return policy.after(e)
    }
  }

  private fun onEvent(link: Link, event: SseEvent) {
    when (event.name) {
      "ping" -> return
      "hello" -> {
        policy.connected()
        wake.tryReceive()
        val hello = runCatching { JSONObject(event.data) }.getOrNull()
        val features = hello?.optJSONArray("features")?.let { names -> (0 until names.length()).mapNotNull { names.opt(it) as? String } }
        publish(LinkStatus("connected", desktopVersion = hello?.textOrNull("desktopVersion"), features = features.orEmpty()))
      }
      "resync" -> resumeId = null
    }
    platform.onStreamEvent(event)
    val tracker = notices ?: return
    when (event.name) {
      "hello" -> if (tracker.isStale) readList(link)
      "resync" -> {
        tracker.onResync(EventId.parse(event.id))
        readList(link)
      }
      "chat.updated", "chat.removed" -> {
        val id = EventId.parse(event.id) ?: return
        val data = try { JSONObject(event.data) } catch (e: JSONException) { return }
        val chat = data.optJSONObject("chat")?.let(ChatState::from)
        val chatId = chat?.chatId ?: data.textOrNull("chatId")?.takeIf(::isChatId) ?: return
        announce(tracker.onEvent(id, chatId, chat))
      }
      "wallet.proposal" -> {
        val data = try { JSONObject(event.data) } catch (e: JSONException) { return }
        val proposalId = data.textOrNull("proposalId")?.takeIf(PROPOSAL_ID::matches) ?: return
        announce(tracker.onProposal(proposalId, isOpen = data.textOrNull("state") == "open"))
      }
    }
  }

  /** Reads the list on this side, because JavaScript may be paused or absent. Retries while the stream is open. */
  private fun readList(link: Link) {
    listReader?.cancel()
    listReader = scope.launch {
      val delays = ReconnectPolicy()
      delay(LIST_DELAY_MS)
      while (true) {
        try {
          val list = JSONObject(withSession(link) { http.call(link, "GET", "/chats", null, it) }.body)
          val cursor = EventId.parse(list.textOrNull("cursor"))
          val chats = list.getJSONArray("chats").objects().mapNotNull(ChatState::from)
          val found = cursor?.let { notices?.onList(it, chats, list.optBoolean("truncated")) }
          if (found != null) return@launch announce(found)
        } catch (e: LinkFailure) {
          log("GET", "/chats", "${e.status} ${e.code}", clock())
          if (e.code == "DEVICE_NOT_LINKED") return@launch eraseIfCurrent(link)
        } catch (e: JSONException) {
          platform.log("list not readable")
        }
        delay(delays.nextDelay())
      }
    }
  }

  /** Saved before they are shown: after a crash a notification can be missing, never repeated. */
  private fun announce(found: List<Notice>) {
    val state = notices?.save() ?: return
    if (state != savedNotices) {
      try {
        sealed.write(NOTICES_FILE, state)
        savedNotices = state
      } catch (e: Exception) {
        platform.log("notices not saved ${e.javaClass.simpleName}")
      }
    }
    found.forEach(platform::onNotice)
  }

  private fun loadNotices() {
    if (notices != null) return
    savedNotices = runCatching { sealed.read(NOTICES_FILE) }.getOrNull()
    notices = ChatNotices(savedNotices)
  }

  private fun forgetNotices() {
    notices = null
    savedNotices = null
    listReader?.cancel()
    runCatching { sealed.delete(NOTICES_FILE) }
    platform.clearNotices()
  }

  private fun adopt(link: Link) {
    // Saving a link removes the mark of an interrupted erase, and the old chats would stay.
    if (store.isErasing && !finishErase()) throw LinkFailure(0, LinkFailure.STORAGE_FAILED)
    val previous = store.link
    try { store.saveLink(link) } catch (e: IOException) { throw LinkFailure(0, LinkFailure.STORAGE_FAILED) }
    previous?.let { staleKeys += it.alias }
    deleteStaleKeys()
    refusal = null
    resumeId = null
    watchedChat = null
    needsFullRead = true
    val isFollowing = follower != null
    stopFollowing()
    forgetNotices()
    publish(idleStatus())
    if (!isFollowing) return
    if (store.stream?.background == true) loadNotices()
    follow()
  }

  /** A late answer about a link that was replaced must not delete the new one. */
  private fun eraseIfCurrent(link: Link) {
    if (store.link?.alias == link.alias) erase(byComputer = true)
  }

  private fun erase(byComputer: Boolean): Boolean {
    store.link?.let { staleKeys += it.alias }
    succeeds { store.beginErase(byComputer) }
    sessions.reset()
    refusal = null
    resumeId = null
    watchedChat = null
    needsFullRead = true
    stopFollowing()
    forgetNotices()
    val isFinished = finishErase()
    platform.setService(null)
    publish(idleStatus())
    return isFinished
  }

  /** Every part is tried. On failure the mark stays, and the next start deletes what is left. */
  private fun finishErase(): Boolean {
    val areKeysDeleted = deleteStaleKeys()
    val areFilesDeleted = succeeds(sealed::clear)
    return areKeysDeleted && areFilesDeleted && succeeds(store::endErase)
  }

  private fun deleteStaleKeys(): Boolean {
    staleKeys.removeAll { alias -> succeeds { keys.delete(alias) } }
    return staleKeys.isEmpty()
  }

  private fun succeeds(erasure: () -> Unit): Boolean = try {
    erasure()
    true
  } catch (e: Exception) {
    platform.log("erase not finished ${e.javaClass.simpleName}")
    false
  }

  private fun idleStatus() = when {
    store.link != null -> LinkStatus("stopped")
    store.removed != null -> LinkStatus("blocked", "not_linked")
    else -> LinkStatus("unlinked")
  }

  private fun publish(next: LinkStatus) {
    if (next == status) return
    status = next
    platform.onStatus(next)
  }

  private fun isDataRoute(method: String, path: String) = DATA_ROUTES.any { it.matches("$method $path") }

  private fun log(method: String, path: String, result: String, startedAt: Long) =
    platform.log("$method ${routePattern(path)} $result ${clock() - startedAt}ms")

  private companion object {
    const val NOTICES_FILE = ".notices"
    const val MAX_HOSTS = 8
    const val LIST_DELAY_MS = 200L
    const val SETTLED_MS = 5_000L
    // Longer than the 25 seconds between two pings.
    const val QUIET_MS = 35_000L
    private const val PROPOSAL = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}"
    val PROPOSAL_ID = Regex(PROPOSAL)
    val DATA_ROUTES = listOf(
      Regex("GET /(projects|models|chats|chats/[A-Za-z0-9_-]{1,128})"),
      Regex("POST /(chats|chats/[A-Za-z0-9_-]{1,128}/(messages|options)|runs/[A-Za-z0-9_-]{1,128}/cancel)"),
      Regex("PUT /wallet/(state|backup)"),
      Regex("GET /wallet/(proposals|backup(\\?copy=c_[0-9a-f]{32})?)"),
      Regex("POST /wallet/proposals/$PROPOSAL/outcome")
    )
  }
}
