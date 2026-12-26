package expo.modules.bitcodelink

import java.io.IOException
import okio.Buffer
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Test

class SseReaderTest {
  private fun reader(text: String) = SseReader(Buffer().writeUtf8(text), maxLineBytes = 1024)

  @Test
  fun readsTheExampleStream() {
    val reader = reader(Fixtures.text("stream.sse"))
    val expected = Fixtures.list("streams.json").first().getJSONArray("events").objects()
    expected.forEach {
      val event = reader.next()!!
      assertEquals(it.textOrNull("id"), event.id)
      assertEquals(it.getString("event"), event.name)
      assertEquals(it.getJSONObject("data").toString(), JSONObject(event.data).toString())
    }
    assertNull(reader.next())
  }

  @Test
  fun ignoresCommentsUnknownFieldsAndIncompleteEvents() {
    val reader = reader(": note\nretry: 5\n\nevent: ping\n\nevent: hello\ndata: {}\n\nid: 1\nevent: late\ndata: {}\n")
    assertEquals(SseEvent(null, "hello", "{}"), reader.next())
    assertNull(reader.next())
  }

  @Test
  fun refusesLongLinesAndCutLines() {
    assertThrows(IOException::class.java) { reader("event: a\ndata: " + "x".repeat(2000) + "\n\n").next() }
    assertThrows(IOException::class.java) { reader("event: a\ndata: {").next() }
  }
}
