package expo.modules.bitcodewallet.vault

import expo.modules.bitcodewallet.WalletErrorCode
import expo.modules.bitcodewallet.WalletFailure
import java.security.MessageDigest
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

/** The 128-bit cases of the official vectors: github.com/trezor/python-mnemonic, vectors.json. */
private val VECTORS = mapOf(
  "00000000000000000000000000000000" to "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about",
  "7f7f7f7f7f7f7f7f7f7f7f7f7f7f7f7f" to "legal winner thank year wave sausage worth useful legal winner thank yellow",
  "80808080808080808080808080808080" to "letter advice cage absurd amount doctor acoustic avoid letter advice cage above",
  "ffffffffffffffffffffffffffffffff" to "zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo wrong",
  "9e885d952ad362caeb4efe34a8e91bd2" to "ozone drill grab fiber curtain grace pudding thank cruise elder eight picnic",
  "c0ba5a8e914111210f2bd131f3d5e08d" to "scheme spot photo card baby mountain device kick cradle pact join borrow",
  "23db8160a31d3e0dca3688ed941adbf3" to "cat swing flag economy stadium alone churn speed unique patch report train",
  "f30f8c1da665478f49b001d94c5fc452" to "vessel ladder alter error federal sibling chat ability sun glass valve picture"
)

internal fun wordsOf(phrase: String) = phrase.split(' ').map(String::toCharArray)

class Bip39Test {
  @Test fun `the word list is the official one`() {
    val list = Bip39.words.joinToString("") { "$it\n" }.toByteArray()
    assertEquals("2f5eed53a4727b4bf8880d8f3f199efc90e58503646d9ff8eff3a2ed3b24dbda", hex(MessageDigest.getInstance("SHA-256").digest(list)))
    assertEquals(Bip39.words.sorted(), Bip39.words)
  }

  @Test fun `entropy becomes the phrase of the official vectors`() = VECTORS.forEach { (entropy, phrase) ->
    assertEquals(phrase, Bip39.phraseOf(bytes(entropy)).useAsString { it })
  }

  @Test fun `the phrase of the official vectors becomes its entropy`() = VECTORS.forEach { (entropy, phrase) ->
    assertArrayEquals(bytes(entropy), Bip39.entropyOf(wordsOf(phrase)))
  }

  @Test fun `a wrong checksum, order, word or length is refused`() {
    val phrase = VECTORS.getValue("9e885d952ad362caeb4efe34a8e91bd2")
    refused("checksum", phrase.replace("picnic", "picture"))
    refused("checksum", phrase.replace("ozone drill", "drill ozone"))
    refused("unknown word", phrase.replace("fiber", "fibre"))
    refused("unknown word", phrase.replace("fiber", ""))
    refused("word count", phrase.substringBeforeLast(' '))
    refused("word count", "$phrase picnic")
  }

  @Test fun `every last word has exactly the checksums it should`() {
    val start = List(11) { "abandon".toCharArray() }
    val accepted = Bip39.words.count { word -> runCatching { Bip39.entropyOf(start + word.toCharArray()) }.isSuccess }
    assertEquals(128, accepted)
  }

  @Test fun `words are found by their exact letters`() {
    Bip39.words.forEachIndexed { index, word -> assertEquals(index, Bip39.indexOf(word.toCharArray())) }
    listOf("", "a", "aban", "abandonn", "zooo", "Zoo").forEach { assertTrue(it, Bip39.indexOf(it.toCharArray()) < 0) }
  }

  @Test fun `capitals and spaces from the keyboard are accepted`() {
    assertEquals("abandon", String(Bip39.normalize(" Abandon ".toCharArray())))
    assertEquals("", String(Bip39.normalize("  ".toCharArray())))
  }

  @Test fun `a closed phrase is blank and unusable`() {
    val memory = "zoo wrong".toCharArray()
    val phrase = Phrase(memory)
    assertEquals("wrong", String(phrase.copyWord(1)))
    assertTrue(phrase.wordMatches(0, "zoo".toCharArray()))
    assertFalse(phrase.wordMatches(0, "zo".toCharArray()))
    phrase.close()
    assertTrue(memory.all { it.code == 0 })
    assertThrows(IllegalStateException::class.java) { phrase.copyWord(0) }
    assertThrows(IllegalStateException::class.java) { phrase.useAsString { it } }
    assertEquals("Phrase(hidden)", phrase.toString())
  }

  private fun refused(detail: String, phrase: String) {
    val failure = assertThrows(WalletFailure::class.java) { Bip39.entropyOf(wordsOf(phrase)) }
    assertEquals(WalletErrorCode.PHRASE_INVALID, failure.code)
    assertEquals(detail, failure.detail)
  }

  private fun bytes(hex: String) = hex.chunked(2).map { it.toInt(16).toByte() }.toByteArray()
  private fun hex(bytes: ByteArray) = bytes.joinToString("") { "%02x".format(it) }
}
