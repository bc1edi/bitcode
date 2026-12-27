package expo.modules.bitcodelink

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class ChatNoticesTest {
  private val epoch = "9f2c4e6a8b0d1f35"
  private val none = emptyList<Notice>()
  private fun id(sequence: Long) = EventId(epoch, sequence)
  private fun chat(id: String, pending: Int = 0, run: String? = null, succeeded: Boolean = true) = ChatState(id, pending, run, succeeded)
  private fun answer(id: String) = Notice(id, NoticeKind.ANSWER_READY)
  private fun confirm(id: String) = Notice(id, NoticeKind.CONFIRMATION_NEEDED)
  private fun closed(id: String) = Notice(id, NoticeKind.CONFIRMATION_CLOSED)

  private fun started(vararg chats: ChatState) = ChatNotices().apply {
    onResync(id(1))
    assertEquals(none, onList(id(1), chats.toList(), false))
  }

  @Test
  fun theExampleStreamAsksForOneConfirmationAndOneAnswer() {
    val chatId = "2026-12-23T19-40-11-204Z-a1b2c3"
    val events = Fixtures.list("streams.json").first().getJSONArray("events").objects()
    val notices = ChatNotices()
    val found = events.flatMap { event ->
      val id = EventId.parse(event.textOrNull("id")) ?: return@flatMap none
      val chat = event.getJSONObject("data").optJSONObject("chat")?.let(ChatState::from)
      when {
        event.getString("event") == "resync" -> {
          notices.onResync(id)
          notices.onList(id, listOf(chat(chatId, run = "6c1d3a52-0f0e-4d1b-9a55-1c2b3d4e5f60")), false)!!
        }
        chat != null -> notices.onEvent(id, chat.chatId, chat)
        else -> none
      }
    }
    assertEquals(listOf(confirm(chatId), closed(chatId), answer(chatId)), found)
  }

  @Test
  fun theFirstListOnlySetsTheStartingPoint() {
    val notices = started(chat("a", pending = 1, run = "r1"))
    assertEquals(none, notices.onEvent(id(2), "a", chat("a", pending = 1, run = "r1")))
    assertEquals(listOf(closed("a"), answer("a")), notices.onEvent(id(3), "a", chat("a", run = "r2")))
  }

  @Test
  fun aProposalIsAnnouncedOnceAlsoAfterARestart() {
    val open = listOf(Notice("p1", NoticeKind.PROPOSAL_OPEN))
    val notices = started()
    assertEquals(open, notices.onProposal("p1", isOpen = true))
    assertEquals(none, notices.onProposal("p1", isOpen = true))
    val restarted = ChatNotices(notices.save())
    assertEquals(none, restarted.onProposal("p1", isOpen = true))
    assertEquals(listOf(Notice("p1", NoticeKind.PROPOSAL_CLOSED)), restarted.onProposal("p1", isOpen = false))
    assertEquals(listOf(Notice("p2", NoticeKind.PROPOSAL_OPEN)), restarted.onProposal("p2", isOpen = true))
  }

  @Test
  fun onlySuccessIsAnnounced() {
    val notices = started(chat("a"))
    assertEquals(none, notices.onEvent(id(2), "a", chat("a", run = "r1", succeeded = false)))
    assertEquals(none, notices.onEvent(id(3), "a", chat("a", run = null)))
  }

  @Test
  fun repeatedEventsAreNotAnnouncedAgain() {
    val notices = started(chat("a"))
    assertEquals(listOf(confirm("a")), notices.onEvent(id(2), "a", chat("a", pending = 1)))
    assertEquals(listOf(closed("a")), notices.onEvent(id(3), "a", chat("a")))
    assertEquals(none, notices.onEvent(id(2), "a", chat("a", pending = 1)))
    assertEquals(none, notices.onEvent(id(3), "a", chat("a")))
  }

  @Test
  fun afterAResyncTheListTellsWhatWasMissed() {
    val notices = started(chat("a"), chat("b", pending = 1))
    notices.onResync(id(10))
    val list = listOf(chat("a", run = "r1"), chat("c", pending = 2))
    assertEquals(listOf(closed("b"), answer("a"), confirm("c")), notices.onList(id(10), list, false))
  }

  @Test
  fun eventsThatArriveWhileReadingCountOnce() {
    val notices = started(chat("a"), chat("b"))
    notices.onResync(id(10))
    assertEquals(none, notices.onEvent(id(11), "a", chat("a", run = "r1")))
    assertEquals(none, notices.onEvent(id(12), "b", chat("b", run = "r2")))
    assertEquals(listOf(answer("a"), answer("b")), notices.onList(id(11), listOf(chat("a", run = "r1"), chat("b")), false))
    assertEquals(none, notices.onEvent(id(12), "b", chat("b", run = "r2")))
  }

  @Test
  fun aListFromAnotherEpochIsReadAgain() {
    val notices = started(chat("a"))
    notices.onResync(id(10))
    assertNull(notices.onList(EventId("0000000000000000", 50), listOf(chat("a", run = "r1")), false))
    assertEquals(listOf(answer("a")), notices.onList(id(12), listOf(chat("a", run = "r1")), false))
  }

  @Test
  fun theProcessCanRestartWithoutRepeatingOrLosing() {
    val before = started(chat("a"))
    before.onEvent(id(2), "a", chat("a", pending = 1, run = "r1"))
    val after = ChatNotices(before.save())
    after.onResync(id(5))
    val list = listOf(chat("a", pending = 1, run = "r1"), chat("b", run = "r2"))
    assertEquals(listOf(answer("b")), after.onList(id(5), list, false))
  }

  @Test
  fun aRestoredChatDoesNotAnnounceItsOldAnswer() {
    val notices = started(chat("a", run = "r1"))
    notices.onEvent(id(2), "a", null)
    assertEquals(none, notices.onEvent(id(3), "a", chat("a", run = "r1")))
  }
}
