package expo.modules.bitcodewallet.engine

import expo.modules.bitcodewallet.WalletErrorCode
import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream
import java.io.IOException
import java.io.InputStream
import java.io.OutputStream
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

class CopyFilesTest {
  @get:Rule val folder = TemporaryFolder()
  private val copy by lazy { folder.newFile("copy").apply { writeText("new copy") } }
  private val previous by lazy { folder.root.resolve("previous") }

  /** [room] is how much each writing can take before it fails. */
  private class FakeDocument(
    var content: String?, private vararg val room: Int, var isReadable: Boolean = true, val knownSize: Long? = null, val isLocked: Boolean = false
  ) : CopyDocument {
    private var writings = 0
    override fun size() = knownSize
    override fun read(): InputStream = if (isReadable) ByteArrayInputStream(content!!.toByteArray()) else throw SecurityException()

    override fun write(): OutputStream {
      if (isLocked) throw SecurityException()
      content = ""
      isReadable = true
      val limit = room.getOrElse(writings++) { Int.MAX_VALUE }
      return object : ByteArrayOutputStream() {
        override fun write(bytes: ByteArray, start: Int, length: Int) {
          super.write(bytes, start, minOf(length, limit))
          content = toString()
          if (length > limit) throw IOException("full")
        }
      }
    }

    override fun delete() { content = null }
  }

  private fun replace(document: CopyDocument) = CopyFiles.replace(document, copy, previous)

  @Test fun `the copy takes the place of what was there`() {
    for (content in listOf("", "old copy")) assertEquals("new copy", FakeDocument(content).also(::replace).content)
  }

  @Test fun `after a failure an older copy is back and a new file is gone`() {
    val old = FakeDocument("old copy", 3)
    assertFails(WalletErrorCode.STORAGE_FAILED) { replace(old) }
    assertEquals("old copy", old.content)
    val new = FakeDocument("", 3)
    assertFails(WalletErrorCode.STORAGE_FAILED) { replace(new) }
    assertNull(new.content)
  }

  @Test fun `an older copy that cannot be put back is not hidden`() {
    val document = FakeDocument("old copy", 3, 2)
    val failure = runCatching { replace(document) }.exceptionOrNull()
    assertEquals("STORAGE_FAILED: previous copy lost", failure?.message)
    assertEquals("ol", document.content)
  }

  @Test fun `a document that refuses to be written keeps its content`() {
    val document = FakeDocument("old copy", isLocked = true)
    assertEquals("STORAGE_FAILED: write", runCatching { replace(document) }.exceptionOrNull()?.message)
    assertEquals("old copy", document.content)
  }

  @Test fun `a file that cannot be read is left alone unless it is known to be empty`() {
    val unknown = FakeDocument("old copy", isReadable = false)
    assertFails(WalletErrorCode.STORAGE_FAILED) { replace(unknown) }
    assertEquals("old copy", unknown.content)
    assertEquals("new copy", FakeDocument("", isReadable = false, knownSize = 0).also(::replace).content)
  }
}
