package expo.modules.bitcodewallet.vault

import expo.modules.bitcodewallet.WalletErrorCode
import expo.modules.bitcodewallet.WalletFailure

/** How Keystore ties the key to the user. The file records it: a phone can move from Android 10 to 11 with its key. */
internal enum class KeyPolicy(val code: Byte) {
  /** One authentication opens one operation. */
  EVERY_USE(1),
  /** The key works for a few seconds after an authentication. Android 7 to 10. */
  SHORT_WINDOW(2)
}

/**
 * Bytes on disk: "BCWV", format, key policy, vault id (16), IV (12), entropy sealed with AES-256-GCM (16 + 16).
 * Everything before the IV is authenticated as additional data.
 */
internal class VaultFile(val policy: KeyPolicy, val id: ByteArray, val iv: ByteArray, val sealed: ByteArray) {
  fun encode(): ByteArray = header(policy, id) + iv + sealed

  companion object {
    const val ID_BYTES = 16
    const val IV_BYTES = 12
    const val SEALED_BYTES = Bip39.ENTROPY_BYTES + 16
    private const val FORMAT: Byte = 1
    private val MAGIC = "BCWV".toByteArray(Charsets.US_ASCII)
    private val HEADER_BYTES = MAGIC.size + 2 + ID_BYTES

    fun header(policy: KeyPolicy, id: ByteArray): ByteArray {
      require(id.size == ID_BYTES)
      return MAGIC + FORMAT + policy.code + id
    }

    fun decode(bytes: ByteArray): VaultFile {
      if (bytes.size <= MAGIC.size || !bytes.copyOf(MAGIC.size).contentEquals(MAGIC)) throw damaged("not a vault")
      if (bytes[MAGIC.size] != FORMAT) throw damaged("unknown format")
      if (bytes.size != HEADER_BYTES + IV_BYTES + SEALED_BYTES) throw damaged("length")
      val policy = KeyPolicy.entries.find { it.code == bytes[MAGIC.size + 1] } ?: throw damaged("key policy")
      return VaultFile(
        policy,
        id = bytes.copyOfRange(HEADER_BYTES - ID_BYTES, HEADER_BYTES),
        iv = bytes.copyOfRange(HEADER_BYTES, HEADER_BYTES + IV_BYTES),
        sealed = bytes.copyOfRange(HEADER_BYTES + IV_BYTES, bytes.size)
      )
    }

    private fun damaged(detail: String) = WalletFailure(WalletErrorCode.WALLET_DAMAGED, detail)
  }
}
