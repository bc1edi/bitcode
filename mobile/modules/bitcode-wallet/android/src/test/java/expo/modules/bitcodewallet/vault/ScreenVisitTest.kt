package expo.modules.bitcodewallet.vault

import expo.modules.bitcodewallet.WalletErrorCode
import expo.modules.bitcodewallet.WalletFailure
import kotlinx.coroutines.async
import kotlinx.coroutines.delay
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.yield
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test

class ScreenVisitTest {
  private var closed = 0

  @Test fun `a screen that never opens is a cancellation and frees the wallet`() = runBlocking {
    val operations = OneAtATime()
    val failure = runCatching { operations.run { ScreenVisit(arrivalMs = 20).run {} } }.exceptionOrNull()
    assertEquals(WalletErrorCode.AUTH_CANCELLED, (failure as WalletFailure).code)
    assertEquals("free", operations.run { "free" })
  }

  @Test fun `a screen that opens can take its time`() = runBlocking {
    val visit = ScreenVisit(arrivalMs = 20)
    val running = async { visit.run { visit.arrive { closed++ } } }
    delay(60)
    assertTrue(running.isActive)
    visit.end(null)
    running.await()
    assertEquals(1, closed)
  }

  @Test fun `a question without an answer ends and closes its screen`() = runBlocking {
    val visit = ScreenVisit(stayMs = 20)
    val failure = runCatching { visit.run { visit.arrive { closed++; visit.end(null) } } }.exceptionOrNull()
    assertEquals(WalletErrorCode.AUTH_CANCELLED, (failure as WalletFailure).code)
    assertEquals(1, closed)
  }

  @Test fun `a caller that goes away waits for the screen to end`() = runBlocking {
    val operations = OneAtATime()
    val visit = ScreenVisit()
    val running = async { operations.run { visit.run { visit.arrive { closed++ } } } }
    while (!operations.isBusy) yield()
    running.cancel()
    while (closed == 0) yield()
    delay(20)
    assertTrue(operations.isBusy)
    visit.end(null)
    running.join()
    assertFalse(operations.isBusy)
  }

  @Test fun `a failure after the phrase was reached is not a failed creation`() {
    val failure = WalletFailure(WalletErrorCode.STORAGE_FAILED)
    assertNull(PhraseRequest.outcomeOf(reachedPhrase = true, failure))
    assertSame(failure, PhraseRequest.outcomeOf(reachedPhrase = false, failure))
    assertEquals(WalletErrorCode.AUTH_CANCELLED, (PhraseRequest.outcomeOf(reachedPhrase = false, null) as WalletFailure).code)
  }

  @Test fun `the failure of the screen reaches the caller`() = runBlocking {
    val visit = ScreenVisit()
    val failure = runCatching {
      visit.run { visit.arrive {}; visit.end(WalletFailure(WalletErrorCode.STORAGE_FAILED)); visit.end(null) }
    }.exceptionOrNull()
    assertEquals(WalletErrorCode.STORAGE_FAILED, (failure as WalletFailure).code)
  }
}
