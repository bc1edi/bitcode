package expo.modules.bitcodewallet.engine

import expo.modules.bitcodewallet.WalletErrorCode
import expo.modules.bitcodewallet.WalletFailure
import java.io.IOException
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.async
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.yield
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class SendTest {
  private val phone = Phone()
  private val library = phone.library

  private fun assertNothingLeft() {
    assertTrue(library.sent.isEmpty())
    assertTrue("coins still kept aside", library.held.isEmpty())
  }

  @Test fun `a payment is sent once and exactly as shown`() {
    val review = phone.prepare()
    assertEquals(Costs(284uL, 0uL, 50_000uL), review.costs)
    val outcome = phone.confirm(review.id)
    assertTrue(outcome.isSent)
    assertFails(WalletErrorCode.REVIEW_NOT_FOUND) { phone.confirm(review.id) }
    assertEquals(1, library.sent.size)
    assertEquals(outcome.txid, phone.view().movements.single().txid)
  }

  @Test fun `a second confirmation during the first is refused`() = runBlocking {
    val review = phone.prepare()
    val finger = CompletableDeferred<Unit>()
    val first = async { phone.core.confirm(review.id) { sign -> finger.await(); sign("phrase") } }
    yield()
    assertFails(WalletErrorCode.WALLET_BUSY) { phone.confirm(review.id) }
    finger.complete(Unit)
    assertTrue(first.await().isSent)
    assertEquals(1, library.sent.size)
  }

  @Test fun `amounts are whole and positive`() {
    for (amount in listOf("", "0", "-1", "1.5", "1e3", "01", " 1", "99999999999999999999")) {
      assertFails(WalletErrorCode.AMOUNT_INVALID) { phone.prepare(amount) }
    }
  }

  @Test fun `too little, too much and too expensive are refused`() {
    assertFails(WalletErrorCode.AMOUNT_TOO_SMALL) { phone.prepare("10") }
    assertFails(WalletErrorCode.INSUFFICIENT_FUNDS) { phone.prepare("100001") }
    library.rate = 101uL
    assertFails(WalletErrorCode.FEE_TOO_HIGH) { phone.prepare() }
    assertNothingLeft()
  }

  @Test fun `a fee above the agreed rate is refused`() {
    library.changeFacts = { facts ->
      val change = facts.outputs.last()
      facts.copy(outputs = facts.outputs.dropLast(1) + change.copy(sats = change.sats - 5_000uL), fee = facts.fee!! + 5_000uL)
    }
    assertFails(WalletErrorCode.FEE_TOO_HIGH) { phone.prepare() }
    assertNothingLeft()
  }

  @Test fun `a transaction that differs from the request is refused`() {
    val lies = listOf<(PsbtFacts) -> PsbtFacts>(
      { it.copy(outputs = listOf(it.outputs[0].copy(address = "tb1qthief"), it.outputs[1])) },
      { it.copy(outputs = listOf(it.outputs[0], it.outputs[1].copy(isMine = false))) },
      { it.copy(outputs = it.outputs + PsbtOutput(null, "6a", 0uL, false, true)) },
      { it.copy(inputs = it.inputs.map { input -> input.copy(isMine = false) }) },
      { it.copy(fee = null) },
      { it.copy(fee = 1uL) }
    )
    for (lie in lies) {
      library.changeFacts = lie
      assertFails(WalletErrorCode.REVIEW_MISMATCH) { phone.prepare() }
    }
    assertNothingLeft()
  }

  @Test fun `addresses of other networks are refused`() {
    for (address in listOf("bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq", "1BvBMSEYstWetqTFn5Au4m4GFg7xJaNVN2", "bcrt1qxyz")) {
      assertFails(WalletErrorCode.WRONG_NETWORK) { phone.prepare(destination = address) }
    }
    assertEquals(OTHER_ADDRESS, phone.prepare(destination = OTHER_ADDRESS.uppercase()).destination)
  }

  @Test fun `a server of another network is refused and changes nothing`() {
    phone.chain.blocks = mapOf(1 to "public signet")
    assertFails(WalletErrorCode.WRONG_NETWORK) { phone.prepare() }
    assertFails(WalletErrorCode.WRONG_NETWORK) { runBlocking { phone.core.setServers(publicServers.copy(esploraUrl = "https://new.example")) } }
    assertEquals(publicServers, phone.core.status().servers)
  }

  @Test fun `only encrypted servers are accepted`() {
    for (servers in listOf(publicServers.copy(esploraUrl = "http://a.example"), publicServers.copy(rgbProxyUrl = "rpc://a.example"))) {
      assertFails(WalletErrorCode.SERVER_NOT_HTTPS) { runBlocking { phone.core.chooseServers(servers) } }
    }
    assertFails(WalletErrorCode.SERVER_URL_INVALID) { runBlocking { phone.core.chooseServers(publicServers.copy(esploraUrl = "https://a:b@c.example")) } }
  }

  @Test fun `an unsigned or different transaction never leaves`() {
    val answers = listOf<(Int) -> String>({ psbtOf(it) }, { psbtOf(it + 1, signature) }, { psbtOf(it, byteArrayOf(1, 64) + ByteArray(64)) }, { "garbage" })
    for (answer in answers) {
      library.signs = answer
      val review = phone.prepare()
      assertFails(WalletErrorCode.REVIEW_MISMATCH) { phone.confirm(review.id) }
      assertFails(WalletErrorCode.REVIEW_NOT_FOUND) { phone.confirm(review.id) }
    }
    assertNothingLeft()
  }

  @Test fun `a missed fingerprint keeps the review`() {
    val review = phone.prepare()
    assertFails(WalletErrorCode.AUTH_CANCELLED) { runBlocking { phone.core.confirm(review.id) { fail(WalletErrorCode.AUTH_CANCELLED) } } }
    assertTrue(phone.confirm(review.id).isSent)
  }

  @Test fun `an unexpected error before sending does not raise a doubt`() {
    val review = phone.prepare()
    assertFails(WalletErrorCode.REVIEW_MISMATCH) { runBlocking { phone.core.confirm(review.id) { throw IllegalStateException("abandon") } } }
    assertNothingLeft()
  }

  @Test fun `a review expires, also while the fingerprint is awaited`() {
    val late = phone.prepare()
    phone.time = late.expiresAt
    assertFails(WalletErrorCode.REQUEST_EXPIRED) { phone.confirm(late.id) }
    val slow = phone.prepare()
    assertFails(WalletErrorCode.REQUEST_EXPIRED) {
      runBlocking { phone.core.confirm(slow.id) { sign -> phone.time = slow.expiresAt; sign("phrase") } }
    }
    assertNothingLeft()
  }

  @Test fun `a new review and a discard free the coins`() {
    val first = phone.prepare()
    val second = phone.prepare()
    assertEquals(1, library.held.size)
    assertFails(WalletErrorCode.REVIEW_NOT_FOUND) { phone.confirm(first.id) }
    runBlocking { phone.core.discard(second.id) }
    assertNothingLeft()
  }

  @Test fun `a connection lost before sending is not a doubt`() {
    val review = phone.prepare()
    assertFails(WalletErrorCode.SERVER_UNREACHABLE) {
      runBlocking { phone.core.confirm(review.id) { sign -> phone.chain.isReachable = false; sign("phrase") } }
    }
    assertNothingLeft()
    assertTrue(phone.view().movements.isEmpty())
  }

  @Test fun `a connection lost while sending is a doubt that only the chain settles`() {
    library.onSend = { fail(WalletErrorCode.SERVER_UNREACHABLE) }
    val outcome = phone.confirm(phone.prepare().id)
    assertFalse(outcome.isSent)
    assertEquals(MovementState.UNCERTAIN, phone.view().movements.single().state)
    phone.refresh()
    assertEquals(MovementState.UNCERTAIN, phone.view().movements.single().state)
    assertTrue(library.sent.isEmpty())
    phone.chain.transactions = mapOf(outcome.txid to ChainPresence.WAITING)
    phone.refresh()
    assertEquals(MovementState.PENDING, phone.view().movements.single().state)
  }

  @Test fun `a refusal by the server is a doubt too, because the server can lie`() {
    library.onSend = { fail(WalletErrorCode.SERVER_REFUSED) }
    assertFalse(phone.confirm(phone.prepare().id).isSent)
  }

  @Test fun `a crash between the note and the network leaves a doubt and locked coins`() {
    class PowerCut : Error()
    val review = phone.prepare()
    var isNoted = false
    library.onSend = { isNoted = phone.root.resolve("sends.json").readText().contains(txidOf(it)); throw PowerCut() }
    phone.confirm(review.id)
    assertTrue(isNoted)
    phone.restart()
    phone.refresh()
    assertEquals(MovementState.UNCERTAIN, phone.view().movements.single().state)
    assertEquals(1, library.held.size)
    assertTrue(library.sent.isEmpty())
  }

  @Test fun `without a note on disk nothing is sent`() {
    val review = phone.prepare()
    assertFails(WalletErrorCode.STORAGE_FAILED) {
      runBlocking { phone.core.confirm(review.id) { sign -> phone.root.resolve("sends.json.tmp").mkdir(); sign("phrase") } }
    }
    assertNothingLeft()
  }

  @Test fun `a note whose writing failed late is removed before the coins go free`() {
    val review = phone.prepare()
    assertFails(WalletErrorCode.STORAGE_FAILED) {
      runBlocking { phone.core.confirm(review.id) { sign -> phone.onSync = { phone.onSync = {}; throw IOException() }; sign("phrase") } }
    }
    assertNothingLeft()
    phone.restart()
    phone.refresh()
    assertTrue(phone.view().movements.isEmpty())
  }

  @Test fun `a note that cannot be removed leaves a doubt and locked coins`() {
    val review = phone.prepare()
    val obstacle = phone.root.resolve("sends.json.tmp/kept")
    val outcome = runBlocking {
      phone.core.confirm(review.id) { sign -> phone.onSync = { obstacle.mkdirs(); throw IOException() }; sign("phrase") }
    }
    assertFalse(outcome.isSent)
    phone.onSync = {}
    obstacle.parentFile!!.deleteRecursively()
    phone.restart()
    phone.refresh()
    assertEquals(MovementState.UNCERTAIN, phone.view().movements.single().state)
    assertEquals(1, library.held.size)
    assertTrue(library.sent.isEmpty())
  }

  @Test fun `a restart frees the coins of forgotten reviews`() {
    phone.prepare()
    phone.restart()
    phone.refresh()
    assertNothingLeft()
  }

  @Test fun `data already open elsewhere is busy`() {
    phone.restart()
    library.isOpen = true
    assertFails(WalletErrorCode.WALLET_BUSY) { phone.prepare() }
  }
}
