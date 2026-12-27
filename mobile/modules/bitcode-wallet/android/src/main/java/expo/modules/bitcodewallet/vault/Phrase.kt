package expo.modules.bitcodewallet.vault

private val BLANK = Char(0)

internal fun CharArray.blank() = fill(BLANK)

/** The twelve words, separated by single spaces, in memory that [close] blanks. */
internal class Phrase(private val text: CharArray) : AutoCloseable {
  private var isOpen = true

  /** The caller blanks the copy. */
  @Synchronized
  fun copyWord(index: Int): CharArray {
    val (start, end) = boundsOf(index)
    return text.copyOfRange(start, end)
  }

  @Synchronized
  fun wordMatches(index: Int, typed: CharArray): Boolean {
    val (start, end) = boundsOf(index)
    return typed.size == end - start && typed.indices.all { typed[it] == text[start + it] }
  }

  /**
   * For libraries that accept only a String, which nobody can blank: it stays in memory until the garbage
   * collector reuses the space. Never keep it after [block].
   */
  @Synchronized
  fun <T> useAsString(block: (String) -> T): T {
    checkOpen()
    return block(String(text))
  }

  @Synchronized
  override fun close() {
    text.blank()
    isOpen = false
  }

  override fun toString() = "Phrase(hidden)"

  private fun boundsOf(index: Int): Pair<Int, Int> {
    checkOpen()
    var start = 0
    repeat(index) { start = endOfWord(start) + 1 }
    return start to endOfWord(start)
  }

  private fun endOfWord(start: Int): Int {
    require(start < text.size) { "No such word" }
    var end = start
    while (end < text.size && text[end] != ' ') end++
    return end
  }

  private fun checkOpen() = check(isOpen) { "The phrase is closed" }
}

/** Hands the phrase to a screen that can disappear at any moment: what arrives after [shut] is blanked at once. */
internal class PhraseHolder {
  private var held: Phrase? = null
  private var isShut = false

  @get:Synchronized
  var hasReceived = false
    private set

  val phrase: Phrase?
    @Synchronized get() = held

  @Synchronized
  fun put(phrase: Phrase) {
    hasReceived = true
    held?.close()
    held = phrase.takeUnless { isShut }
    if (isShut) phrase.close()
  }

  @Synchronized
  fun clear() {
    held?.close()
    held = null
  }

  @Synchronized
  fun shut() {
    isShut = true
    clear()
  }
}
