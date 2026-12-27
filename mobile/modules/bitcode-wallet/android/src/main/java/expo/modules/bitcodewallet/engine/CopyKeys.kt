package expo.modules.bitcodewallet.engine

import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import expo.modules.bitcodewallet.WalletErrorCode
import expo.modules.bitcodewallet.vault.VaultStorage
import java.io.File
import java.io.FileInputStream
import java.security.GeneralSecurityException
import java.security.KeyStore
import java.security.MessageDigest
import java.security.ProviderException
import java.security.SecureRandom
import java.text.Normalizer
import javax.crypto.AEADBadTagException
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.Mac
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.SecretKeySpec
import kotlin.io.encoding.Base64
import kotlin.io.encoding.ExperimentalEncodingApi
import kotlin.experimental.xor

@OptIn(ExperimentalEncodingApi::class)
internal object Base64Url {
  private val format = Base64.UrlSafe.withPadding(Base64.PaddingOption.ABSENT)

  fun encode(bytes: ByteArray): String = format.encode(bytes)
  /** Null when [text] is not the canonical form of some bytes. */
  fun decode(text: String): ByteArray? = try { format.decode(text).takeIf { encode(it) == text } } catch (e: IllegalArgumentException) { null }
}

internal fun randomBytes(size: Int): ByteArray = ByteArray(size).also(SecureRandom()::nextBytes)

/** What encrypts the copies kept on the computer: a key made from a password that nobody keeps. */
internal class CopyKey(val salt: ByteArray, val secret: ByteArray) {
  /** rgb-lib takes a password, adds a salt and a nonce of its own to every copy, and encrypts with them. */
  val password: String get() = Base64Url.encode(secret)

  companion object {
    const val SALT_BYTES = 16
    const val SECRET_BYTES = 32
    const val ITERATIONS = 210_000

    fun derive(password: String, salt: ByteArray = randomBytes(SALT_BYTES), iterations: Int = ITERATIONS): CopyKey {
      val text = Normalizer.normalize(password, Normalizer.Form.NFKC).toByteArray()
      return CopyKey(salt, pbkdf2(text, salt, iterations).copyOf(SECRET_BYTES))
    }

    /** The first block of PBKDF2-HMAC-SHA512, written here because Android offers it only from version 8. */
    private fun pbkdf2(password: ByteArray, salt: ByteArray, iterations: Int): ByteArray {
      val mac = Mac.getInstance("HmacSHA512").apply { init(SecretKeySpec(password, "HmacSHA512")) }
      var last = mac.doFinal(salt + byteArrayOf(0, 0, 0, 1))
      val block = last.copyOf()
      repeat(iterations - 1) {
        last = mac.doFinal(last)
        for (index in block.indices) block[index] = block[index] xor last[index]
      }
      return block
    }
  }
}

/** A copy made with a [CopyKey]: the salt that turns the password into the key again, then the copy of rgb-lib. */
internal object StoredCopies {
  private val MAGIC = "bitcode-copy-1\n".toByteArray()

  /** Before encoding, as in docs/mobile-protocol.md. */
  const val MAX_BYTES = 5 * 1024 * 1024

  fun wrap(key: CopyKey, copy: ByteArray): ByteArray = MAGIC + key.salt + copy

  /** The salt of a copy made with a key, or null for one encrypted with the password itself. */
  fun saltOf(file: File): ByteArray? {
    if (!file.isFile) return null
    val head = ByteArray(MAGIC.size + CopyKey.SALT_BYTES)
    val size = FileInputStream(file).use { input ->
      var read = 0
      while (read < head.size) read += input.read(head, read, head.size - read).takeIf { it > 0 } ?: break
      read
    }
    return if (size == head.size && head.copyOf(MAGIC.size).contentEquals(MAGIC)) head.copyOfRange(MAGIC.size, head.size) else null
  }

  fun unwrap(file: File, target: File) = FileInputStream(file).use { input ->
    val start = (MAGIC.size + CopyKey.SALT_BYTES).toLong()
    input.channel.position(start)
    target.outputStream().use { input.copyTo(it) }
  }

  fun hashOf(bytes: ByteArray): String = Base64Url.encode(MessageDigest.getInstance("SHA-256").digest(bytes))
}

/** Encrypts a few bytes with a key that does not leave its store. */
internal interface Sealer {
  /** Replaces the key, so nothing sealed earlier can be opened. */
  fun seal(bytes: ByteArray): ByteArray
  /** Null when the key or the bytes are lost for good. */
  fun open(sealed: ByteArray): ByteArray?
  fun forget()
}

/** The user is not asked: copies are made while the phone is in a pocket. The key still never leaves Keystore. */
internal class KeystoreSealer : Sealer {
  override fun seal(bytes: ByteArray): ByteArray = guarded {
    val spec = KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
      .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
      .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
      .setKeySize(256)
      .build()
    val key = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, KEYSTORE).apply { init(spec) }.generateKey()
    val cipher = Cipher.getInstance(TRANSFORMATION).apply { init(Cipher.ENCRYPT_MODE, key) }
    cipher.iv + cipher.doFinal(bytes)
  }

  override fun open(sealed: ByteArray): ByteArray? = guarded {
    val key = keystore().getKey(ALIAS, null) as? SecretKey
    if (key == null || sealed.size <= IV_BYTES) return@guarded null
    val cipher = Cipher.getInstance(TRANSFORMATION).apply { init(Cipher.DECRYPT_MODE, key, GCMParameterSpec(TAG_BITS, sealed, 0, IV_BYTES)) }
    try { cipher.doFinal(sealed, IV_BYTES, sealed.size - IV_BYTES) } catch (e: AEADBadTagException) { null }
  }

  override fun forget() = guarded { keystore().deleteEntry(ALIAS) }

  private fun keystore() = KeyStore.getInstance(KEYSTORE).apply { load(null) }

  private fun <T> guarded(block: () -> T): T = try { block() } catch (e: GeneralSecurityException) {
    fail(WalletErrorCode.STORAGE_FAILED, "Keystore")
  } catch (e: ProviderException) {
    fail(WalletErrorCode.STORAGE_FAILED, "Keystore")
  }

  private companion object {
    // Not the prefix of the vault, which deletes the keys it does not know.
    const val ALIAS = "bitcode-copies"
    const val KEYSTORE = "AndroidKeyStore"
    const val TRANSFORMATION = "AES/GCM/NoPadding"
    const val TAG_BITS = 128
    const val IV_BYTES = 12
  }
}

/** Keeps the [CopyKey] while the copies on the computer are on. */
internal class CopyKeys(private val storage: VaultStorage, private val sealer: Sealer) {
  @Synchronized fun save(key: CopyKey) = storage.write(FILE, key.salt + sealer.seal(key.secret))

  @Synchronized fun read(): CopyKey? {
    val saved = storage.read(FILE)?.takeIf { it.size > CopyKey.SALT_BYTES } ?: return null
    val secret = sealer.open(saved.copyOfRange(CopyKey.SALT_BYTES, saved.size)) ?: return null
    return CopyKey(saved.copyOf(CopyKey.SALT_BYTES), secret)
  }

  /** The key of the store goes first: without it the file says nothing. */
  @Synchronized fun forget() {
    sealer.forget()
    storage.delete(FILE)
  }

  private companion object {
    const val FILE = "key"
  }
}
