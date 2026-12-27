package expo.modules.bitcodewallet.engine

import expo.modules.bitcodewallet.WalletErrorCode
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.async
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.yield
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class RetryTest {
  private val phone = Phone()
  private val library = phone.library

  /** A send whose answer never came. */
  private fun doubt(): String {
    library.onSend = { fail(WalletErrorCode.SERVER_UNREACHABLE) }
    val outcome = phone.confirm(phone.prepare().id)
    library.onSend = {}
    assertFalse(outcome.isSent)
    return outcome.txid
  }

  private fun assetDoubt(): String {
    library.tokens = 5_000_000uL
    library.colored = 11_000uL
    library.coins = listOf(ColoredCoin("a", 1_000uL, true))
    phone.refresh()
    library.onSend = { fail(WalletErrorCode.SERVER_UNREACHABLE) }
    val txid = phone.confirm(phone.prepare("1", TOKEN, "rgb:invoice").id).txid
    library.onSend = {}
    library.transfers = listOf(LedgerTransfer(7, 1, TOKEN, false, 1uL, TransferState.PREPARED, txid, 1))
    phone.refresh()
    return txid
  }

  private fun stateOf(txid: String) = phone.view().movements.single { it.txid == txid }.state

  @Test fun `the same transaction leaves, also after a restart`() {
    val txid = doubt()
    phone.restart()
    assertEquals(SendOutcome(true, txid), phone.retry(txid))
    assertEquals(MovementState.PENDING, stateOf(txid))
    assertEquals(SendOutcome(true, txid), phone.retry(txid) { throw AssertionError("asked again") })
    assertEquals(1, library.sent.size)
  }

  @Test fun `a payment dropped by the servers is in doubt again until its first block`() {
    val txid = phone.confirm(phone.prepare().id).txid
    library.transactions = listOf(LedgerTransaction(txid, TransactionKind.SEND, 0uL, 1_284uL, 284uL, null))
    fun refreshed(presence: ChainPresence?): MovementState {
      phone.chain.transactions = presence?.let { mapOf(txid to it) }.orEmpty()
      phone.refresh()
      return stateOf(txid)
    }
    assertEquals(MovementState.PENDING, refreshed(null))
    phone.time += 60_000
    assertEquals(MovementState.PENDING, refreshed(ChainPresence.WAITING))
    assertEquals(MovementState.UNCERTAIN, refreshed(null))
    phone.restart()
    assertEquals(SendOutcome(true, txid), phone.retry(txid))
    assertEquals(2, library.sent.size)
    assertEquals(MovementState.PENDING, refreshed(ChainPresence.WAITING))
    assertTrue(phone.root.resolve("sends.json").readText().contains("signed"))
    refreshed(ChainPresence.CONFIRMED)
    assertFalse(phone.root.resolve("sends.json").readText().contains("signed"))
    assertEquals(MovementState.PENDING, refreshed(null))
  }

  @Test fun `a double tap sends once`() = runBlocking {
    val txid = doubt()
    val finger = CompletableDeferred<Unit>()
    val first = async { phone.core.retry(txid) { finger.await() } }
    yield()
    assertFails(WalletErrorCode.WALLET_BUSY) { phone.retry(txid) }
    finger.complete(Unit)
    assertTrue(first.await().isSent)
    assertEquals(1, library.sent.size)
  }

  @Test fun `without the fingerprint or the server the doubt stays`() {
    val txid = doubt()
    assertFails(WalletErrorCode.AUTH_CANCELLED) { phone.retry(txid) { fail(WalletErrorCode.AUTH_CANCELLED) } }
    phone.chain.isReachable = false
    assertFalse(phone.retry(txid).isSent)
    phone.restart()
    assertFalse(phone.retry(txid).isSent)
    phone.chain.isReachable = true
    library.repeat = Repeat.UNKNOWN
    assertFalse(phone.retry(txid).isSent)
    assertEquals(MovementState.UNCERTAIN, stateOf(txid))
    assertEquals(1, library.held.size)
    assertTrue(library.sent.isEmpty())
  }

  @Test fun `what the chain already has is not sent again`() {
    val txid = doubt()
    phone.chain.transactions = mapOf(txid to ChainPresence.CONFIRMED)
    assertTrue(phone.retry(txid).isSent)
    assertTrue(library.sent.isEmpty())
  }

  @Test fun `only a deep spend by another transaction frees the coins`() {
    val txid = doubt()
    library.repeat = Repeat.UNKNOWN
    val coin = "in:1"
    for (spender in listOf(Spender("other", 5), Spender(txid, 100))) {
      phone.chain.spenders = mapOf(coin to spender)
      assertFalse(phone.retry(txid).isSent)
      assertEquals(1, library.held.size)
    }
    phone.chain.spenders = mapOf(coin to Spender("other", 6))
    assertFails(WalletErrorCode.SERVER_REFUSED) { phone.retry(txid) }
    assertEquals(MovementState.FAILED, stateOf(txid))
    assertTrue(library.held.isEmpty())
    assertFails(WalletErrorCode.SERVER_REFUSED) { phone.retry(txid) }
  }

  @Test fun `coins that could not be freed are freed at the next connection`() {
    val txid = doubt()
    phone.chain.spenders = mapOf("in:1" to Spender("other", 6))
    library.isReleaseRefused = true
    assertFails(WalletErrorCode.SERVER_REFUSED) { phone.retry(txid) }
    assertEquals(1, library.held.size)
    library.isReleaseRefused = false
    phone.refresh()
    assertTrue(library.held.isEmpty())
  }

  @Test fun `an asset in doubt is completed by rgb-lib and never expires by itself`() {
    val txid = assetDoubt()
    assertEquals(false, library.closesExpired)
    phone.chain.transactions = mapOf(txid to ChainPresence.CONFIRMED)
    phone.refresh()
    assertEquals(MovementState.UNCERTAIN, stateOf(txid))
    assertTrue(phone.retry("transfer-7").isSent)
    assertEquals(1, library.sent.size)
    phone.refresh()
    assertEquals(true, library.closesExpired)
  }

  @Test fun `an asset withdrawn from the proxy has failed`() {
    val txid = assetDoubt()
    library.repeat = Repeat.WITHDRAWN
    library.isReleaseRefused = true
    assertFalse(phone.retry(txid).isSent)
    library.isReleaseRefused = false
    assertFails(WalletErrorCode.SERVER_REFUSED) { phone.retry(txid) }
    assertEquals(MovementState.FAILED, stateOf(txid))
    assertTrue(library.held.isEmpty())
  }

  @Test fun `a proxy that does not know an asset is believed only for a day`() {
    val txid = assetDoubt()
    library.repeat = Repeat.NEVER_DELIVERED
    phone.time += 25 * 3_600_000L
    assertFalse(phone.retry(txid).isSent)
    assertEquals(MovementState.UNCERTAIN, stateOf(txid))
    phone.time -= 5 * 3_600_000L
    assertFails(WalletErrorCode.SERVER_REFUSED) { phone.retry(txid) }
  }

  @Test fun `an unknown movement is not a doubt`() {
    assertFails(WalletErrorCode.REVIEW_NOT_FOUND) { phone.retry("transfer-99") }
  }
}
