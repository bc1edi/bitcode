package expo.modules.bitcodelink

import org.json.JSONObject

internal enum class NoticeKind { ANSWER_READY, CONFIRMATION_NEEDED, CONFIRMATION_CLOSED, CHAT_OPENED, PROPOSAL_OPEN, PROPOSAL_CLOSED }

/** `subject` is a chat, or a proposal for the kinds that name one. */
internal data class Notice(val subject: String, val kind: NoticeKind)

internal data class ChatState(val chatId: String, val pending: Int, val lastRunId: String?, val lastRunSucceeded: Boolean) {
  companion object {
    fun from(chat: JSONObject): ChatState? {
      val chatId = chat.textOrNull("chatId")?.takeIf(::isChatId) ?: return null
      val lastRun = chat.optJSONObject("lastRun")
      return ChatState(
        chatId,
        chat.optJSONArray("pending")?.objects()?.sumOf { it.optInt("count") } ?: 0,
        lastRun?.textOrNull("runId"),
        lastRun?.textOrNull("outcome") == "success"
      )
    }
  }
}

/**
 * Derives notifications from chat state. An event already counted does nothing when the server sends it
 * again, because JavaScript may resume the stream from an older id than the last one seen here.
 */
internal class ChatNotices(saved: String? = null) {
  private class Held(val id: EventId, val chatId: String, val chat: ChatState?)

  private var hasStartingPoint = false
  private val lastRuns = LinkedHashMap<String, String>()
  private val waiting = LinkedHashSet<String>()
  private var lastProposal: String? = null

  /** True until the list has been read after the last resync. */
  var isStale = true
    private set
  private var last: EventId? = null
  private val held = LinkedHashMap<String, Held>()

  init {
    if (saved != null) runCatching { load(JSONObject(saved)) }
  }

  /** The list has to be read again. Events are held until [onList]. */
  fun onResync(id: EventId?) {
    isStale = true
    last = id
    held.clear()
  }

  /** [chat] is null when the chat was removed. */
  fun onEvent(id: EventId, chatId: String, chat: ChatState?): List<Notice> {
    val previous = last
    if (previous != null && previous.epoch == id.epoch && id.sequence <= previous.sequence) return emptyList()
    last = id
    if (!isStale) return apply(chatId, chat)
    held.remove(chatId)
    held[chatId] = Held(id, chatId, chat)
    return emptyList()
  }

  /** A proposal is announced once, also when its event is replayed. */
  fun onProposal(proposalId: String, isOpen: Boolean): List<Notice> {
    if (!isOpen) return listOf(Notice(proposalId, NoticeKind.PROPOSAL_CLOSED))
    if (proposalId == lastProposal) return emptyList()
    lastProposal = proposalId
    return listOf(Notice(proposalId, NoticeKind.PROPOSAL_OPEN))
  }

  /** Null when [cursor] belongs to another epoch than the stream: the list must be read again. */
  fun onList(cursor: EventId, chats: List<ChatState>, truncated: Boolean): List<Notice>? {
    val previous = last
    if (previous != null && previous.epoch != cursor.epoch) return null
    val notices = mutableListOf<Notice>()
    if (!truncated) (waiting - chats.map { it.chatId }.toSet()).forEach { notices += apply(it, null) }
    chats.forEach { notices += apply(it.chatId, it) }
    if (!hasStartingPoint) notices.clear()
    hasStartingPoint = true
    held.values.filter { it.id.sequence > cursor.sequence }.forEach { notices += apply(it.chatId, it.chat) }
    held.clear()
    isStale = false
    if (previous == null || cursor.sequence > previous.sequence) last = cursor
    return notices
  }

  fun save(): String = JSONObject()
    .put("started", hasStartingPoint)
    .put("runs", JSONObject(lastRuns as Map<*, *>))
    .put("waiting", JSONObject(waiting.associateWith { true } as Map<*, *>))
    .put("proposal", lastProposal)
    .toString()

  private fun load(saved: JSONObject) {
    saved.getJSONObject("runs").let { runs -> runs.keys().forEach { lastRuns[it] = runs.getString(it) } }
    saved.getJSONObject("waiting").keys().forEach { waiting += it }
    lastProposal = saved.textOrNull("proposal")
    hasStartingPoint = saved.getBoolean("started")
  }

  private fun apply(chatId: String, chat: ChatState?): List<Notice> = buildList {
    val isWaiting = (chat?.pending ?: 0) > 0
    if (isWaiting && waiting.add(chatId)) add(Notice(chatId, NoticeKind.CONFIRMATION_NEEDED))
    if (!isWaiting && waiting.remove(chatId)) add(Notice(chatId, NoticeKind.CONFIRMATION_CLOSED))
    val runId = chat?.lastRunId ?: return@buildList
    val isNew = lastRuns.remove(chatId) != runId
    lastRuns[chatId] = runId
    if (lastRuns.size > MAX_CHATS) lastRuns.remove(lastRuns.keys.first())
    if (isNew && chat.lastRunSucceeded) add(Notice(chatId, NoticeKind.ANSWER_READY))
  }

  private companion object {
    // Removed chats stay here, so that restoring one does not announce its old answer.
    const val MAX_CHATS = 1_000
  }
}
