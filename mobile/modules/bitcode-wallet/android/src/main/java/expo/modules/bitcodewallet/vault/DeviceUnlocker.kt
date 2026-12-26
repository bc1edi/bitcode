package expo.modules.bitcodewallet.vault

import android.app.Activity
import android.app.KeyguardManager
import android.hardware.biometrics.BiometricManager.Authenticators
import android.hardware.biometrics.BiometricPrompt
import android.os.Build
import android.os.CancellationSignal
import androidx.annotation.RequiresApi
import expo.modules.bitcodewallet.R
import expo.modules.bitcodewallet.WalletErrorCode
import expo.modules.bitcodewallet.WalletFailure
import javax.crypto.Cipher
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull

/**
 * Strong biometrics or the screen lock. From Android 11 the system prompt authorises exactly the operation of the
 * cipher. Before, Android cannot do that with a PIN, so the vault asks for the screen lock only and the key opens
 * for the next few seconds.
 */
internal class DeviceUnlocker(private val activity: Activity, style: ScreenStyle) : Unlocker {
  private val texts = style.applyTo(activity)

  override val hasScreenLock: Boolean get() = hasScreenLock(activity)

  override suspend fun unlock(policy: KeyPolicy, reason: UnlockReason, cipher: () -> Cipher): Cipher {
    if (policy == KeyPolicy.SHORT_WINDOW) {
      confirm(reason)
      return withContext(Dispatchers.IO) { cipher() }
    }
    if (Build.VERSION.SDK_INT < 30) throw WalletFailure(WalletErrorCode.INTERNAL, "key policy")
    val waiting = withContext(Dispatchers.IO) { cipher() }
    val result = prompt(reason, BiometricPrompt.CryptoObject(waiting))
    return result.cryptoObject?.cipher ?: throw WalletFailure(WalletErrorCode.INTERNAL, "no cipher")
  }

  override suspend fun confirm(reason: UnlockReason) {
    if (Build.VERSION.SDK_INT >= 30) {
      prompt(reason, null)
      return
    }
    val (title, description) = textsOf(reason)
    ConfirmLockActivity.confirm(activity, texts.getString(title), texts.getString(description))
  }

  @RequiresApi(30)
  private suspend fun prompt(reason: UnlockReason, crypto: BiometricPrompt.CryptoObject?) = withContext(Dispatchers.Main) {
    withTimeoutOrNull(ANSWER_MS) { ask(reason, crypto) } ?: throw WalletFailure(WalletErrorCode.AUTH_CANCELLED, "timeout")
  }

  @RequiresApi(30)
  private suspend fun ask(reason: UnlockReason, crypto: BiometricPrompt.CryptoObject?) =
    suspendCancellableCoroutine<BiometricPrompt.AuthenticationResult> { waiting ->
      val signal = CancellationSignal()
      waiting.invokeOnCancellation { signal.cancel() }
      val answer = object : BiometricPrompt.AuthenticationCallback() {
        override fun onAuthenticationSucceeded(result: BiometricPrompt.AuthenticationResult) {
          if (waiting.isActive) waiting.resume(result)
        }
        override fun onAuthenticationError(code: Int, message: CharSequence?) {
          if (waiting.isActive) waiting.resumeWithException(failureOfPrompt(code))
        }
      }
      val (title, description) = textsOf(reason)
      val prompt = BiometricPrompt.Builder(activity)
        .setTitle(texts.getString(title))
        .setDescription(texts.getString(description))
        .setAllowedAuthenticators(Authenticators.BIOMETRIC_STRONG or Authenticators.DEVICE_CREDENTIAL)
        .setConfirmationRequired(true)
        .build()
      if (crypto == null) prompt.authenticate(signal, activity.mainExecutor, answer)
      else prompt.authenticate(crypto, signal, activity.mainExecutor, answer)
    }

  private fun textsOf(reason: UnlockReason): Pair<Int, Int> = when (reason) {
    UnlockReason.CREATE -> R.string.bitcode_wallet_unlock_create to R.string.bitcode_wallet_unlock_create_why
    UnlockReason.RESTORE -> R.string.bitcode_wallet_unlock_restore to R.string.bitcode_wallet_unlock_restore_why
    UnlockReason.SHOW -> R.string.bitcode_wallet_unlock_show to R.string.bitcode_wallet_unlock_show_why
    UnlockReason.ERASE -> R.string.bitcode_wallet_unlock_erase to R.string.bitcode_wallet_unlock_erase_why
    UnlockReason.SIGN -> R.string.bitcode_wallet_unlock_sign to R.string.bitcode_wallet_unlock_sign_why
    UnlockReason.OPEN_WALLET -> R.string.bitcode_wallet_unlock_open to R.string.bitcode_wallet_unlock_open_why
  }

  companion object {
    /** A PIN, a pattern or a password. The PIN of the SIM does not count. */
    fun hasScreenLock(activity: Activity) = activity.getSystemService(KeyguardManager::class.java).isDeviceSecure
  }
}

/** A prompt nobody answers must not keep the wallet busy. */
internal const val ANSWER_MS = 120_000L

/** The numbers are the BIOMETRIC_ERROR constants of BiometricPrompt. */
internal fun failureOfPrompt(code: Int) = when (code) {
  3 -> WalletFailure(WalletErrorCode.AUTH_CANCELLED, "timeout")
  5, 10, 13 -> WalletFailure(WalletErrorCode.AUTH_CANCELLED)
  7, 9 -> WalletFailure(WalletErrorCode.AUTH_CANCELLED, "too many attempts")
  14 -> WalletFailure(WalletErrorCode.SCREEN_LOCK_REQUIRED)
  else -> WalletFailure(WalletErrorCode.INTERNAL, "biometric prompt $code")
}
