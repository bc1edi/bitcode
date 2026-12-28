package expo.modules.bitcodelink

import java.security.MessageDigest
import okio.ByteString.Companion.decodeBase64
import okio.ByteString.Companion.toByteString

internal const val PROTOCOL_VERSION = 1
internal const val FINGERPRINT_BYTES = 32
internal const val PAIRING_CODE_BYTES = 16
internal const val CHALLENGE_BYTES = 32
internal const val TOKEN_BYTES = 32

private val OCTET = Regex("0|[1-9][0-9]{0,2}")
private val CHAT_ID = Regex("[A-Za-z0-9_-]{1,128}")
internal const val PROPOSAL_ID_FORMAT = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}"
private val PROPOSAL_ID = Regex(PROPOSAL_ID_FORMAT)

internal fun sha256(bytes: ByteArray): ByteArray = MessageDigest.getInstance("SHA-256").digest(bytes)

internal fun ByteArray.toBase64Url(): String = toByteString().base64Url().trimEnd('=')

/** The bytes, or null unless [text] is the canonical form of exactly [length] bytes. */
internal fun decodeBase64Url(text: String, length: Int): ByteArray? =
  text.decodeBase64()?.toByteArray()?.takeIf { it.size == length && it.toBase64Url() == text }

internal fun isPrivateIPv4(host: String): Boolean {
  val octets = host.split('.').map { part -> part.takeIf(OCTET::matches)?.toInt()?.takeIf { it <= 255 } ?: return false }
  if (octets.size != 4) return false
  val (first, second) = octets
  return first == 10 || (first == 172 && second in 16..31) || (first == 192 && second == 168)
}

internal fun isChatId(text: String): Boolean = CHAT_ID.matches(text)

internal fun isProposalId(text: String): Boolean = PROPOSAL_ID.matches(text)

internal object Statements {
  fun pairing(fingerprint: String, code: String, publicKey: String): ByteArray =
    lines("bitcode-mobile-pair", PROTOCOL_VERSION.toString(), fingerprint, code, publicKey)

  fun session(deviceId: String, fingerprint: String, challenge: String, expiresAt: Long): ByteArray =
    lines("bitcode-mobile-session", PROTOCOL_VERSION.toString(), deviceId, fingerprint, challenge, expiresAt.toString())

  fun verificationNumber(pairingStatement: ByteArray): String {
    val number = sha256(pairingStatement).take(4).fold(0L) { value, byte -> (value shl 8) or (byte.toLong() and 0xff) }
    return (number % 1_000_000).toString().padStart(6, '0')
  }

  private fun lines(vararg values: String): ByteArray = values.joinToString("") { "$it\n" }.toByteArray(Charsets.US_ASCII)
}

internal fun deviceIdOf(publicKey: ByteArray): String = "d_" + sha256(publicKey).toByteString().hex().take(32)

/** Cuts to [length] UTF-16 units without splitting a surrogate pair. */
internal fun truncateText(text: String, length: Int): String = when {
  text.length <= length -> text
  text[length - 1].isHighSurrogate() -> text.take(length - 1)
  else -> text.take(length)
}

/** `<epoch>.<sequence>`: comparable only within one epoch. */
internal data class EventId(val epoch: String, val sequence: Long) {
  companion object {
    private val FORMAT = Regex("([0-9a-f]{16})\\.(0|[1-9][0-9]{0,15})")
    fun parse(text: String?): EventId? =
      text?.let(FORMAT::matchEntire)?.destructured?.let { (epoch, sequence) -> EventId(epoch, sequence.toLong()) }
  }
}

/** The route as it may appear in logs, without ids. */
internal fun routePattern(path: String): String =
  path.substringBefore('?').replace(Regex("^/(chats|runs|wallet/proposals)/[^/]+"), "/$1/:id")
