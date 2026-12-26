package expo.modules.bitcodewallet.engine

import expo.modules.bitcodewallet.WalletErrorCode
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.async
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.yield
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Test

class TurnsTest {
  private val turns = Turns()

  @Test fun `the next operation waits for one that ends on its own`() = runBlocking {
    val order = mutableListOf<String>()
    val end = CompletableDeferred<Unit>()
    val refresh = async { turns.take(Turn.BRIEF) { end.await(); order += "refresh" } }
    yield()
    val confirm = async { turns.take(Turn.PROMPTING) { order += "confirm" } }
    yield()
    assertFalse(confirm.isCompleted)
    end.complete(Unit)
    refresh.await()
    confirm.await()
    assertEquals(listOf("refresh", "confirm"), order)
  }

  @Test fun `nothing waits for a prompt`() = runBlocking {
    val finger = CompletableDeferred<Unit>()
    val confirm = async { turns.take(Turn.PROMPTING) { finger.await() } }
    yield()
    for (turn in Turn.entries) assertFails(WalletErrorCode.WALLET_BUSY) { runBlocking { turns.take(turn) {} } }
    finger.complete(Unit)
    confirm.await()
  }

  @Test fun `a failure gives the turn back`() = runBlocking {
    assertFails(WalletErrorCode.STORAGE_FAILED) { runBlocking { turns.take(Turn.PROMPTING) { fail(WalletErrorCode.STORAGE_FAILED) } } }
    assertEquals(1, turns.take(Turn.BRIEF) { 1 })
  }
}
