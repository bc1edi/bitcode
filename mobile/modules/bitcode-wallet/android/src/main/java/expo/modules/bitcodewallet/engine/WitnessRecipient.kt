package expo.modules.bitcodewallet.engine

import expo.modules.bitcodewallet.WalletErrorCode
import java.security.MessageDigest

/**
 * Reads the script inside an RGB recipient such as `tb:wvout:...`, so the output that carries the asset can be tied
 * to the invoice. The text is Baid64: 33 bytes, the kind of address and its hash, followed by a checksum of 4.
 */
internal object WitnessRecipient {
  private const val ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_~"
  private const val KIND = "wvout"
  private const val PAYLOAD_BYTES = 33
  private const val CHECKSUM_BYTES = 4

  /** The script in hexadecimal, null for a blinded recipient, which has no output of its own. */
  fun scriptOf(recipientId: String): String? {
    val parts = recipientId.split(':')
    if (parts.size != 3 || parts[1] != KIND) return null
    val bytes = decode(parts[2].substringBefore('+').replace("-", ""))
    if (bytes.size != PAYLOAD_BYTES + CHECKSUM_BYTES) invalid()
    val payload = bytes.copyOf(PAYLOAD_BYTES)
    if (!bytes.copyOfRange(PAYLOAD_BYTES, bytes.size).contentEquals(checksum(payload))) invalid()
    val hash = payload.drop(1).joinToString("") { "%02x".format(it) }
    return when (payload[0].toInt()) {
      1 -> "76a914${hash.take(40)}88ac"
      2 -> "a914${hash.take(40)}87"
      3 -> "0014${hash.take(40)}"
      4 -> "0020$hash"
      5 -> "5120$hash"
      else -> invalid()
    }
  }

  private fun decode(text: String): ByteArray {
    val bytes = ArrayList<Byte>()
    var buffer = 0
    var bits = 0
    for (letter in text) {
      val value = ALPHABET.indexOf(letter)
      if (value < 0) invalid()
      buffer = ((buffer shl 6) or value) and 0xFFFF
      bits += 6
      if (bits >= 8) {
        bits -= 8
        bytes += (buffer shr bits).toByte()
      }
    }
    return bytes.toByteArray()
  }

  private fun checksum(payload: ByteArray): ByteArray {
    val sha = MessageDigest.getInstance("SHA-256")
    sha.update(sha.digest(KIND.toByteArray()))
    val digest = sha.digest(payload)
    // The reference implementation repeats the second byte.
    return byteArrayOf(digest[0], digest[1], digest[1], digest[2])
  }

  private fun invalid(): Nothing = fail(WalletErrorCode.DESTINATION_INVALID, "recipient")
}
