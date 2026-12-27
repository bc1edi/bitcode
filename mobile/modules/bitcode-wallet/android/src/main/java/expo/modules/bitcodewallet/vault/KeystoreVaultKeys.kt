package expo.modules.bitcodewallet.vault

import android.os.Build
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyPermanentlyInvalidatedException
import android.security.keystore.KeyProperties
import android.security.keystore.UserNotAuthenticatedException
import expo.modules.bitcodewallet.WalletErrorCode
import expo.modules.bitcodewallet.WalletFailure
import java.security.KeyStore
import java.security.ProviderException
import java.security.UnrecoverableKeyException
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/** AES-256-GCM keys that Keystore refuses to use without the user, in StrongBox when the phone has it. */
internal class KeystoreVaultKeys(
  private val openKeystore: () -> KeyStore = { KeyStore.getInstance(KEYSTORE).apply { load(null) } },
  private val waitForKeystore: () -> Unit = { Thread.sleep(SECOND_LOOK_MS) }
) : VaultKeys {
  override fun create(alias: String): KeyPolicy {
    try {
      generate(alias, strongBox = Build.VERSION.SDK_INT >= 28)
    } catch (e: ProviderException) {
      generate(alias, strongBox = false)
    }
    return if (Build.VERSION.SDK_INT >= 30) KeyPolicy.EVERY_USE else KeyPolicy.SHORT_WINDOW
  }

  override fun sealingCipher(alias: String): Cipher = ready(alias) { init(Cipher.ENCRYPT_MODE, it) }

  override fun openingCipher(alias: String, iv: ByteArray): Cipher =
    ready(alias) { init(Cipher.DECRYPT_MODE, it, GCMParameterSpec(TAG_BITS, iv)) }

  override fun isUsable(alias: String): Boolean = try {
    sealingCipher(alias)
    true
  } catch (e: UserNotAuthenticatedException) {
    true
  } catch (e: WalletFailure) {
    if (e.code != WalletErrorCode.KEY_INVALIDATED) throw e
    false
  }

  override fun delete(alias: String) = openKeystore().deleteEntry(alias)

  override fun aliases(): List<String> = openKeystore().aliases().toList().filter { it.startsWith(SeedVault.KEY_PREFIX) }

  /**
   * When its service stops for a moment, Keystore before Android 12 answers as if the key did not exist. The user
   * may erase the wallet because of that answer, so a key is lost only if a second look says exactly the same.
   */
  private fun ready(alias: String, init: Cipher.(SecretKey) -> Unit): Cipher {
    val first = look(alias, init)
    if (first is Look.Ready) return first.cipher
    waitForKeystore()
    val second = look(alias, init)
    if (second is Look.Ready) return second.cipher
    if (second == first) throw WalletFailure(WalletErrorCode.KEY_INVALIDATED, (first as Look.Lost).how)
    throw unclear()
  }

  private fun look(alias: String, init: Cipher.(SecretKey) -> Unit): Look = try {
    val key = openKeystore().getKey(alias, null) as? SecretKey
    if (key == null) Look.Lost("missing") else Look.Ready(Cipher.getInstance(TRANSFORMATION).apply { init(key) })
  } catch (e: KeyPermanentlyInvalidatedException) {
    Look.Lost("invalidated")
  } catch (e: UnrecoverableKeyException) {
    // From Android 10 Keystore reports an invalidated key here without a cause. Its passing failures have one.
    if (e.cause == null || e.cause is KeyPermanentlyInvalidatedException) Look.Lost("invalidated") else throw unclear()
  }

  private sealed interface Look {
    class Ready(val cipher: Cipher) : Look
    data class Lost(val how: String) : Look
  }

  @Suppress("DEPRECATION")
  private fun generate(alias: String, strongBox: Boolean) {
    val spec = KeyGenParameterSpec.Builder(alias, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
      .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
      .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
      .setKeySize(256)
      .setUserAuthenticationRequired(true)
    if (Build.VERSION.SDK_INT >= 30) {
      // Timeout 0: every operation needs its own authentication.
      spec.setUserAuthenticationParameters(0, KeyProperties.AUTH_BIOMETRIC_STRONG or KeyProperties.AUTH_DEVICE_CREDENTIAL)
    } else {
      // Before Android 11 a key for every use accepts only fingerprints, and a new fingerprint destroys it.
      spec.setUserAuthenticationValidityDurationSeconds(WINDOW_SECONDS)
    }
    if (strongBox && Build.VERSION.SDK_INT >= 28) spec.setIsStrongBoxBacked(true)
    KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, KEYSTORE).apply { init(spec.build()) }.generateKey()
  }

  private fun unclear() = WalletFailure(WalletErrorCode.STORAGE_FAILED, "Keystore")

  private companion object {
    const val KEYSTORE = "AndroidKeyStore"
    const val TRANSFORMATION = "AES/GCM/NoPadding"
    const val TAG_BITS = 128
    const val WINDOW_SECONDS = 5
    const val SECOND_LOOK_MS = 400L
  }
}
