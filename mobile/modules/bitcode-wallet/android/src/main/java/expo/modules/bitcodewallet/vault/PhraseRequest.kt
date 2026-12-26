package expo.modules.bitcodewallet.vault

import android.content.Context
import android.content.Intent
import expo.modules.bitcodewallet.WalletErrorCode
import expo.modules.bitcodewallet.WalletFailure
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

/** What a phrase screen is open for. It stays in memory: the Intent carries nothing. */
internal class PhraseRequest(
  val task: Task,
  val style: ScreenStyle,
  val vault: SeedVault,
  val onPhrase: (Phrase) -> Unit = {}
) {
  enum class Task { CREATE, RESTORE, SHOW }

  private val outcome = CompletableDeferred<Unit>()
  private var close: (() -> Unit)? = null

  /** Called once the screen has gone and its work has ended. Leaving before the phrase was reached is a cancellation. */
  fun settle(reachedPhrase: Boolean, failure: Throwable?) {
    when {
      failure != null -> outcome.completeExceptionally(failure)
      reachedPhrase -> outcome.complete(Unit)
      else -> outcome.completeExceptionally(WalletFailure(WalletErrorCode.AUTH_CANCELLED))
    }
  }

  fun attach(closeScreen: () -> Unit) { close = closeScreen }

  suspend fun runOn(context: Context) = withContext(Dispatchers.Main) {
    pending = this@PhraseRequest
    try {
      context.startActivity(Intent(context, PhraseActivity::class.java))
      outcome.await()
    } finally {
      pending = null
      close?.invoke()
    }
  }

  companion object {
    /** The vault runs one request at a time, so one place is enough. Main thread only. */
    private var pending: PhraseRequest? = null

    fun current(): PhraseRequest? = pending
  }
}
