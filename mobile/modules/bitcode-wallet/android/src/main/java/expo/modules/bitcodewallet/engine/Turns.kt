package expo.modules.bitcodewallet.engine

import expo.modules.bitcodewallet.WalletErrorCode
import java.util.concurrent.atomic.AtomicReference
import kotlinx.coroutines.delay

internal enum class Turn {
  /** Ends on its own, so the next operation waits for it. */
  BRIEF,
  /** Asks the user for something. A second operation is refused, or a tap could open two prompts in a row. */
  PROMPTING
}

/** One operation at a time on the data of the wallet. */
internal class Turns {
  private val current = AtomicReference<Turn?>()

  suspend fun <T> take(turn: Turn, block: suspend () -> T): T {
    val deadline = System.nanoTime() + PATIENCE_MS * 1_000_000
    while (!current.compareAndSet(null, turn)) {
      if (current.get() == Turn.PROMPTING || System.nanoTime() > deadline) fail(WalletErrorCode.WALLET_BUSY)
      delay(POLL_MS)
    }
    try { return block() } finally { current.set(null) }
  }

  private companion object {
    const val PATIENCE_MS = 60_000L
    const val POLL_MS = 50L
  }
}
