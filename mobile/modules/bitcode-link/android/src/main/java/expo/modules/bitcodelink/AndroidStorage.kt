package expo.modules.bitcodelink

import android.os.Build
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyPermanentlyInvalidatedException
import android.security.keystore.KeyProperties
import android.util.AtomicFile
import java.io.File
import java.io.FileNotFoundException
import java.io.IOException
import java.security.KeyPairGenerator
import java.security.KeyStore
import java.security.PrivateKey
import java.security.ProviderException
import java.security.Signature
import java.security.spec.ECGenParameterSpec
import java.util.UUID
import javax.crypto.AEADBadTagException
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

private const val KEYSTORE = "AndroidKeyStore"

private fun keystore(): KeyStore = KeyStore.getInstance(KEYSTORE).apply { load(null) }

internal class KeystoreDeviceKeys : DeviceKeys {
  override fun create(): String {
    val alias = PREFIX + UUID.randomUUID()
    try {
      generate(alias, strongBox = Build.VERSION.SDK_INT >= 28)
    } catch (e: ProviderException) {
      generate(alias, strongBox = false)
    }
    return alias
  }

  override fun publicKey(alias: String): ByteArray = keystore().getCertificate(alias).publicKey.encoded

  override fun sign(alias: String, statement: ByteArray): ByteArray? {
    val key = keystore().getKey(alias, null) as? PrivateKey ?: return null
    return Signature.getInstance("SHA256withECDSA").run { initSign(key); update(statement); sign() }
  }

  override fun delete(alias: String) = keystore().deleteEntry(alias)

  override fun aliases(): List<String> = keystore().aliases().toList().filter { it.startsWith(PREFIX) }

  /** Without a screen-unlock condition: the background service opens sessions while the phone is locked. */
  private fun generate(alias: String, strongBox: Boolean) {
    val spec = KeyGenParameterSpec.Builder(alias, KeyProperties.PURPOSE_SIGN)
      .setAlgorithmParameterSpec(ECGenParameterSpec("secp256r1"))
      .setDigests(KeyProperties.DIGEST_SHA256)
    if (strongBox && Build.VERSION.SDK_INT >= 28) spec.setIsStrongBoxBacked(true)
    KeyPairGenerator.getInstance(KeyProperties.KEY_ALGORITHM_EC, KEYSTORE).apply { initialize(spec.build()) }.generateKeyPair()
  }

  private companion object {
    const val PREFIX = "bitcode-link-"
  }
}

internal class PlainFiles(private val directory: File) : TextFiles {
  override fun read(name: String): String? = readBytes(name)?.toString(Charsets.UTF_8)
  override fun write(name: String, text: String) = writeBytes(name, text.toByteArray())

  @Synchronized
  fun readBytes(name: String): ByteArray? = try { fileOf(name).readFully() } catch (e: FileNotFoundException) { null }

  @Synchronized
  fun writeBytes(name: String, bytes: ByteArray) {
    if (!directory.isDirectory && !directory.mkdirs()) throw IOException("Cannot create the directory")
    val file = fileOf(name)
    val output = file.startWrite()
    try {
      output.write(bytes)
      file.finishWrite(output)
    } catch (e: IOException) {
      file.failWrite(output)
      throw e
    }
  }

  @Synchronized
  override fun delete(name: String) {
    val file = fileOf(name)
    file.delete()
    if (file.baseFile.exists()) throw IOException("Cannot delete a file")
  }

  @Synchronized
  override fun clear() {
    val left = directory.listFiles().orEmpty().filter { !it.delete() && it.exists() }
    if (left.isNotEmpty()) throw IOException("Cannot delete ${left.size} files")
  }

  private fun fileOf(name: String) = AtomicFile(File(directory, name))
}

/** AES-256-GCM with a key that stays in Keystore. The name is authenticated, so files cannot be swapped. */
internal class SealedFiles(directory: File) : TextFiles {
  private val files = PlainFiles(directory)

  /** Null for a missing file, and for one that no longer opens: its key is gone or its bytes changed. */
  @Synchronized
  override fun read(name: String): String? {
    val bytes = files.readBytes(name) ?: return null
    if (bytes.size <= HEADER_BYTES || bytes[0] != FORMAT) return null
    val key = keystore().getKey(ALIAS, null) as? SecretKey ?: return null
    return try {
      val cipher = Cipher.getInstance(TRANSFORMATION)
      cipher.init(Cipher.DECRYPT_MODE, key, GCMParameterSpec(TAG_BITS, bytes, 1, IV_BYTES))
      cipher.updateAAD(name.toByteArray())
      cipher.doFinal(bytes, HEADER_BYTES, bytes.size - HEADER_BYTES).toString(Charsets.UTF_8)
    } catch (e: AEADBadTagException) {
      null
    } catch (e: KeyPermanentlyInvalidatedException) {
      null
    }
  }

  @Synchronized
  override fun write(name: String, text: String) {
    val key = keystore().getKey(ALIAS, null) as? SecretKey ?: createKey()
    val cipher = Cipher.getInstance(TRANSFORMATION).apply { init(Cipher.ENCRYPT_MODE, key) }
    check(cipher.iv.size == IV_BYTES)
    cipher.updateAAD(name.toByteArray())
    files.writeBytes(name, byteArrayOf(FORMAT) + cipher.iv + cipher.doFinal(text.toByteArray()))
  }

  @Synchronized
  override fun delete(name: String) = files.delete(name)

  /** The key goes first: without it the files are already unreadable. */
  @Synchronized
  override fun clear() {
    try { keystore().deleteEntry(ALIAS) } finally { files.clear() }
  }

  private fun createKey(): SecretKey {
    val spec = KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
      .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
      .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
      .setKeySize(256)
    return KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, KEYSTORE).apply { init(spec.build()) }.generateKey()
  }

  private companion object {
    const val ALIAS = "bitcode-sealed"
    const val TRANSFORMATION = "AES/GCM/NoPadding"
    const val FORMAT: Byte = 1
    const val IV_BYTES = 12
    const val HEADER_BYTES = 1 + IV_BYTES
    const val TAG_BITS = 128
  }
}
