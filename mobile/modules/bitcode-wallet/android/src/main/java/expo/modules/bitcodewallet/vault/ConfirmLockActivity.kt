package expo.modules.bitcodewallet.vault

import android.app.Activity
import android.app.KeyguardManager
import android.content.Intent
import android.os.Bundle
import expo.modules.bitcodewallet.WalletErrorCode
import expo.modules.bitcodewallet.WalletFailure
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

/** Android 7 to 10: an invisible screen that receives the answer of the system screen for the PIN. */
internal class ConfirmLockActivity : Activity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    val request = pending
    if (request == null) {
      finish()
      return
    }
    request.visit.arrive {
      finishActivity(QUESTION)
      finish()
      request.visit.end(WalletFailure(WalletErrorCode.AUTH_CANCELLED))
    }
    // After a recreation the system screen is still open and will answer to this instance.
    if (savedInstanceState != null) return
    @Suppress("DEPRECATION")
    val question = getSystemService(KeyguardManager::class.java).createConfirmDeviceCredentialIntent(request.title, request.description)
    if (question == null) {
      request.visit.end(WalletFailure(WalletErrorCode.SCREEN_LOCK_REQUIRED))
      finish()
    } else {
      startActivityForResult(question, QUESTION)
    }
  }

  @Deprecated("Deprecated in Java")
  override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
    if (requestCode == QUESTION && resultCode == RESULT_OK) pending?.visit?.end(null)
    finish()
  }

  override fun onDestroy() {
    if (isFinishing) pending?.visit?.end(WalletFailure(WalletErrorCode.AUTH_CANCELLED))
    super.onDestroy()
  }

  private class Request(val title: String, val description: String) {
    val visit = ScreenVisit(stayMs = ANSWER_MS)
  }

  companion object {
    private const val QUESTION = 1
    private var pending: Request? = null

    suspend fun confirm(activity: Activity, title: String, description: String) = withContext(Dispatchers.Main) {
      val request = Request(title, description)
      pending = request
      try {
        request.visit.run { activity.startActivity(Intent(activity, ConfirmLockActivity::class.java)) }
      } finally {
        if (pending === request) pending = null
      }
    }
  }
}
