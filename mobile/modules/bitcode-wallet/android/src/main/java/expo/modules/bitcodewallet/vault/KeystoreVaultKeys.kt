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
internal class KeystoreVaultKeys : VaultKeys {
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

  override fun delete(alias: String) = keystore().deleteEntry(alias)

  override fun aliases(): List<String> = keystore().aliases().toList().filter { it.startsWith(SeedVault.KEY_PREFIX) }

  private fun ready(alias: String, init: Cipher.(SecretKey) -> Unit): Cipher = try {
    val key = keystore().getKey(alias, null) as? SecretKey ?: throw invalidated("missing")
    Cipher.getInstance(TRANSFORMATION).apply { init(key) }
  } catch (e: KeyPermanentlyInvalidatedException) {
    throw invalidated("invalidated")
  } catch (e: UnrecoverableKeyException) {
    // Keystore wraps the invalidation here, and also failures that pass: only the first means a lost key.
    if (e.cause is KeyPermanentlyInvalidatedException) throw invalidated("invalidated")
    throw WalletFailure(WalletErrorCode.STORAGE_FAILED, "Keystore")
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

  private fun invalidated(detail: String) = WalletFailure(WalletErrorCode.KEY_INVALIDATED, detail)

  private fun keystore(): KeyStore = KeyStore.getInstance(KEYSTORE).apply { load(null) }

  private companion object {
    const val KEYSTORE = "AndroidKeyStore"
    const val TRANSFORMATION = "AES/GCM/NoPadding"
    const val TAG_BITS = 128
    const val WINDOW_SECONDS = 5
  }
}
