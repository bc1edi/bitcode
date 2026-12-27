package expo.modules.bitcodewallet.engine

import expo.modules.bitcodewallet.WalletErrorCode
import kotlin.io.encoding.Base64
import kotlin.io.encoding.ExperimentalEncodingApi

/**
 * rgb-lib returns the PSBT untouched when the seed is the wrong one, and counts zero signatures even after a good
 * one. So the check is done here, on the bytes: same transaction, and a final Taproot signature on every input.
 */
internal object SignedPsbt {
  private val MAGIC = byteArrayOf(0x70, 0x73, 0x62, 0x74, 0xff.toByte())
  private const val UNSIGNED_TRANSACTION = 0x00
  private const val FINAL_WITNESS = 0x08

  fun requireSignatureOf(unsigned: String, signed: String) {
    val before = read(unsigned)
    val after = read(signed)
    if (!before.transaction.contentEquals(after.transaction)) mismatch("another transaction")
    if (after.finalWitnesses.isEmpty() || after.finalWitnesses.any { it == null || !isKeySignature(it) }) mismatch("not signed")
  }

  private class Contents(val transaction: ByteArray, val finalWitnesses: List<ByteArray?>)

  @OptIn(ExperimentalEncodingApi::class)
  private fun read(psbt: String): Contents {
    try {
      val reader = Reader(Base64.decode(psbt))
      if (!reader.take(MAGIC.size).contentEquals(MAGIC)) mismatch("format")
      val transaction = reader.map()[UNSIGNED_TRANSACTION] ?: mismatch("format")
      // Four bytes of version come first. A PSBT never holds the transaction in its segwit form.
      val inputs = Reader(transaction).run { take(4); size() }
      return Contents(transaction, List(inputs) { reader.map()[FINAL_WITNESS] })
    } catch (e: IllegalArgumentException) {
      mismatch("format")
    } catch (e: IndexOutOfBoundsException) {
      mismatch("format")
    }
  }

  /** One element of 64 bytes, or 65 when the kind of signature is explicit. */
  private fun isKeySignature(witness: ByteArray): Boolean {
    val reader = Reader(witness)
    if (reader.size() != 1) return false
    val length = reader.size()
    return length in 64..65 && reader.take(length).any { it != 0.toByte() } && reader.isAtEnd
  }

  private class Reader(private val bytes: ByteArray) {
    private var position = 0
    val isAtEnd get() = position == bytes.size

    fun take(length: Int): ByteArray {
      if (length < 0 || length > bytes.size - position) throw IndexOutOfBoundsException()
      return bytes.copyOfRange(position, position + length).also { position += length }
    }

    /** Bitcoin's variable length integer. */
    fun size(): Int = when (val first = take(1)[0].toInt() and 0xff) {
      0xff -> throw IndexOutOfBoundsException()
      0xfe -> number(4)
      0xfd -> number(2)
      else -> first
    }

    /** The values whose key is one byte. A zero length closes the map. */
    fun map(): Map<Int, ByteArray> {
      val values = HashMap<Int, ByteArray>()
      while (true) {
        val length = size()
        if (length == 0) return values
        val key = take(length)
        val value = take(size())
        if (key.size == 1 && values.put(key[0].toInt() and 0xff, value) != null) throw IndexOutOfBoundsException()
      }
    }

    private fun number(length: Int): Int =
      take(length).foldRight(0) { byte, total -> (total shl 8) or (byte.toInt() and 0xff) }
  }

  private fun mismatch(detail: String): Nothing = fail(WalletErrorCode.REVIEW_MISMATCH, detail)
}
