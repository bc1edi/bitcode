package expo.modules.bitcodewallet.vault

import android.app.Activity

/** Decides the text of the system prompt, so the user knows what the fingerprint or the PIN is for. */
internal enum class UnlockReason { CREATE, RESTORE, SHOW, ERASE, SIGN, OPEN_WALLET }

/** What the engine knows about the vault. */
internal interface SeedSource {
  /**
   * Asks for the fingerprint or the PIN, runs [block] off the main thread and blanks the phrase when it ends, also
   * after an error. Each call asks again. [block] only signs or derives public keys: no network, and nothing that
   * keeps the phrase.
   *
   * [block] may throw WalletFailure. Any other exception becomes INTERNAL with the name of its class.
   * Once [block] has started it runs to its end even if the caller is cancelled, and then its result is lost:
   * what has to survive is saved inside [block].
   */
  suspend fun <T> withPhrase(activity: Activity, reason: UnlockReason, style: ScreenStyle, block: (Phrase) -> T): T
}
