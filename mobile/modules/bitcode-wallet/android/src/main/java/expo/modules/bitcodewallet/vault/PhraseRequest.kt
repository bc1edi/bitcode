package expo.modules.bitcodewallet.vault

import android.content.Context
import android.content.Intent
import expo.modules.bitcodewallet.WalletErrorCode
import expo.modules.bitcodewallet.WalletFailure
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

/** What a phrase screen is open for. It stays in memory: the Intent carries nothing. */
internal class PhraseRequest(
  val task: Task,
  val style: ScreenStyle,
  val vault: SeedVault,
  val onPhrase: (Phrase) -> Unit = {}
) {
  enum class Task {
    CREATE, RESTORE, SHOW,
    /** The phrase of the wallet on the phone, after its key is lost. */
    RECOVER
  }

  private val visit = ScreenVisit()

  fun attach(closeScreen: () -> Unit) = visit.arrive(closeScreen)

  /** Called once the screen has gone and its work has ended. */
  fun settle(reachedPhrase: Boolean, failure: Throwable?) = visit.end(outcomeOf(reachedPhrase, failure))

  suspend fun runOn(context: Context) = withContext(Dispatchers.Main) {
    pending = this@PhraseRequest
    try {
      visit.run { context.startActivity(Intent(context, PhraseActivity::class.java)) }
    } finally {
      pending = null
    }
  }

  companion object {
    /** The vault runs one request at a time, so one place is enough. Main thread only. */
    private var pending: PhraseRequest? = null

    fun current(): PhraseRequest? = pending

    /**
     * With the phrase reached the wallet exists, so the caller reads its state again, whatever failed later.
     * Leaving before is a cancellation.
     */
    fun outcomeOf(reachedPhrase: Boolean, failure: Throwable?): Throwable? =
      if (reachedPhrase) null else failure ?: WalletFailure(WalletErrorCode.AUTH_CANCELLED)
  }
}
