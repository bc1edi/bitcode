package expo.modules.bitcodewallet.vault

import expo.modules.bitcodewallet.WalletErrorCode
import expo.modules.bitcodewallet.WalletFailure
import java.security.MessageDigest

/** Twelve-word English phrases of BIP39: 128 bits of entropy and a checksum of 4 bits. */
internal object Bip39 {
  const val WORD_COUNT = 12
  const val ENTROPY_BYTES = 16
  private const val BITS_PER_WORD = 11
  private const val CHECKSUM_BITS = 4
  private const val WORD_LIST = "/expo/modules/bitcodewallet/bip39-english.txt"

  val words: List<String> by lazy {
    val stream = checkNotNull(Bip39::class.java.getResourceAsStream(WORD_LIST)) { "The word list is missing" }
    stream.bufferedReader(Charsets.US_ASCII).use { it.readLines() }.also { check(it.size == 1 shl BITS_PER_WORD) }
  }

  fun phraseOf(entropy: ByteArray): Phrase {
    require(entropy.size == ENTROPY_BYTES)
    val bits = entropy + checksumOf(entropy)
    val indexes = IntArray(WORD_COUNT) { word -> readBits(bits, word * BITS_PER_WORD) }
    val text = CharArray(indexes.sumOf { words[it].length } + WORD_COUNT - 1)
    var end = 0
    indexes.forEachIndexed { position, index ->
      if (position > 0) text[end++] = ' '
      words[index].forEach { text[end++] = it }
    }
    bits.fill(0)
    indexes.fill(0)
    return Phrase(text)
  }

  /** The caller blanks the result. */
  fun entropyOf(typed: List<CharArray>): ByteArray {
    if (typed.size != WORD_COUNT) throw invalid("word count")
    val bits = ByteArray(ENTROPY_BYTES + 1)
    val entropy = ByteArray(ENTROPY_BYTES)
    try {
      typed.forEachIndexed { position, word ->
        val index = indexOf(word)
        if (index < 0) throw invalid("unknown word")
        writeBits(bits, position * BITS_PER_WORD, index)
      }
      bits.copyInto(entropy, endIndex = ENTROPY_BYTES)
      if (bits.last() != checksumOf(entropy)) {
        entropy.fill(0)
        throw invalid("checksum")
      }
      return entropy
    } finally {
      bits.fill(0)
    }
  }

  /** Negative when the word is not in the list. It compares characters, so the word never becomes a String. */
  fun indexOf(word: CharArray): Int = words.binarySearch { compare(it, word) }

  /** Accepts capitals and spaces around the word, as keyboards add them. The caller blanks the result. */
  fun normalize(typed: CharArray): CharArray {
    var start = 0
    var end = typed.size
    while (start < end && typed[start].isWhitespace()) start++
    while (end > start && typed[end - 1].isWhitespace()) end--
    return CharArray(end - start) { typed[start + it].lowercaseChar() }
  }

  private fun compare(listed: String, word: CharArray): Int {
    for (index in 0 until minOf(listed.length, word.size)) {
      if (listed[index] != word[index]) return listed[index].compareTo(word[index])
    }
    return listed.length - word.size
  }

  /** The checksum fills the high bits of the last byte. */
  private fun checksumOf(entropy: ByteArray): Byte {
    val hash = MessageDigest.getInstance("SHA-256").digest(entropy)
    val mask = 0xff shl (8 - CHECKSUM_BITS)
    return (hash[0].toInt() and mask).toByte()
  }

  private fun readBits(bytes: ByteArray, from: Int): Int = (from until from + BITS_PER_WORD).fold(0) { value, bit ->
    (value shl 1) or ((bytes[bit / 8].toInt() shr (7 - bit % 8)) and 1)
  }

  private fun writeBits(bytes: ByteArray, from: Int, value: Int) {
    for (offset in 0 until BITS_PER_WORD) {
      if ((value shr (BITS_PER_WORD - 1 - offset)) and 1 == 0) continue
      val bit = from + offset
      bytes[bit / 8] = (bytes[bit / 8].toInt() or (1 shl (7 - bit % 8))).toByte()
    }
  }

  private fun invalid(detail: String) = WalletFailure(WalletErrorCode.PHRASE_INVALID, detail)
}
