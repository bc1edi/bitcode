package expo.modules.bitcodewallet.vault

import expo.modules.bitcodewallet.WalletErrorCode
import expo.modules.bitcodewallet.WalletFailure
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull

/**
 * One visit to a native screen, from the request to its end. Android refuses to open a screen for an app in the
 * background without telling anyone, so a screen that does not [arrive] in time counts as cancelled. Main thread only.
 */
internal class ScreenVisit(private val arrivalMs: Long = ARRIVAL_MS, private val stayMs: Long? = null) {
  private val arrival = CompletableDeferred<Unit>()
  private val outcome = CompletableDeferred<Unit>()
  private lateinit var close: () -> Unit

  /** After [closeScreen] the screen has to call [end], even if the caller has gone. */
  fun arrive(closeScreen: () -> Unit) {
    close = closeScreen
    arrival.complete(Unit)
  }

  /** Only the first call counts. */
  fun end(failure: Throwable?) {
    if (failure == null) outcome.complete(Unit) else outcome.completeExceptionally(failure)
  }

  suspend fun run(open: () -> Unit) {
    try {
      open()
      withTimeoutOrNull(arrivalMs) { arrival.await() } ?: throw cancelled("the screen did not open")
      if (stayMs == null) outcome.await()
      else withTimeoutOrNull(stayMs) { outcome.await() } ?: throw cancelled("timeout")
    } finally {
      // The screen may still be writing the vault: nothing else starts before it has ended.
      if (arrival.isCompleted) withContext(NonCancellable) { close(); outcome.join() }
    }
  }

  private fun cancelled(detail: String) = WalletFailure(WalletErrorCode.AUTH_CANCELLED, detail)

  companion object {
    const val ARRIVAL_MS = 5_000L
  }
}
