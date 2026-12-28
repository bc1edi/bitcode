package expo.modules.bitcodewallet.engine

import androidx.test.ext.junit.runners.AndroidJUnit4
import expo.modules.bitcodewallet.WalletErrorCode
import expo.modules.bitcodewallet.WalletFailure
import java.io.File
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.runBlocking
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith

/** The engine on the real rgb-lib, with real transactions. It needs the containers named in the README. */
@RunWith(AndroidJUnit4::class)
class RegtestTest {
  private val open = mutableListOf<AutoCloseable>()

  @Before fun allowTheLocalNetwork() = Regtest.allowTheLocalNetwork()

  @After fun close() = open.asReversed().forEach { it.close() }

  private fun <T : AutoCloseable> T.closing() = also { open += it }

  private fun assertFails(code: WalletErrorCode, block: () -> Unit) {
    val failure = runCatching(block).exceptionOrNull()
    assertEquals(code, (failure as? WalletFailure)?.code ?: failure)
  }

  @Test fun bitcoinLeavesOnceAndAsReviewed() {
    val phone = TestPhone().closing().start()
    assertTrue(phone.address().startsWith("bcrt1p"))
    assertFails(WalletErrorCode.INSUFFICIENT_FUNDS) { phone.prepare("1000", Regtest.address()) }
    phone.fund()
    assertEquals(1_000_000uL, phone.sats().spendable)

    assertFails(WalletErrorCode.AMOUNT_TOO_SMALL) { phone.prepare("100", Regtest.address()) }
    assertFails(WalletErrorCode.INSUFFICIENT_FUNDS) { phone.prepare("1000000", Regtest.address()) }
    assertFails(WalletErrorCode.WRONG_NETWORK) { phone.prepare("1000", "tb1qw508d6qejxtdg4y5r3zarvary0c5xw7kxpjzsx") }
    val address = Regtest.address()
    val mistyped = address.dropLast(1) + if (address.last() == 'q') "p" else "q"
    assertFails(WalletErrorCode.DESTINATION_INVALID) { phone.prepare("1000", mistyped) }

    val replaced = phone.prepare("5000", Regtest.address())
    val review = phone.prepare("20000", Regtest.address())
    assertFails(WalletErrorCode.REVIEW_NOT_FOUND) { phone.confirm(replaced.id) }
    assertEquals(1_000_000uL, review.amount + review.costs.fee + review.costs.change)
    val outcome = phone.confirm(review.id)
    assertTrue(outcome.isSent && Regtest.isKnown(outcome.txid))
    assertFails(WalletErrorCode.REVIEW_NOT_FOUND) { phone.confirm(review.id) }
    Regtest.mine()
    phone.refresh()
    assertEquals(review.costs.change, phone.sats().spendable)
    val movement = phone.view().movements.first { !it.isIncoming }
    assertEquals(listOf<Any?>(20_000uL, review.costs.fee, MovementState.CONFIRMED), listOf(movement.amount, movement.feeSats, movement.state))
  }

  @Test fun aCutBeforeTheNetworkIsADoubtAndIsNeverRepeated() {
    val phone = TestPhone().closing().start().fund()
    phone.library.cut = CutLibrary.Cut.BEFORE
    val outcome = phone.confirm(phone.prepare("20000", Regtest.address()).id)
    assertFalse(outcome.isSent)
    phone.library.cut = CutLibrary.Cut.NONE
    phone.restart()
    phone.refresh()
    assertEquals(MovementState.UNCERTAIN, phone.view().movements.first { !it.isIncoming }.state)
    assertFalse(Regtest.isKnown(outcome.txid))
    // Its coins stay locked, so a second payment cannot double the first.
    assertFails(WalletErrorCode.INSUFFICIENT_FUNDS) { phone.prepare("20000", Regtest.address()) }
  }

  @Test fun aCutAfterTheNetworkIsSettledByTheChain() {
    val phone = TestPhone().closing().start().fund()
    phone.library.cut = CutLibrary.Cut.AFTER
    val outcome = phone.confirm(phone.prepare("20000", Regtest.address()).id)
    assertFalse(outcome.isSent)
    phone.refresh()
    assertEquals(MovementState.PENDING, phone.view().movements.first { it.txid == outcome.txid }.state)
  }

  @Test fun aPaymentCutByItsServerLeavesOnceWhenAskedAgain() {
    val esplora = Relay(13002).closing()
    val phone = TestPhone().closing().start(servers = Regtest.servers.copy(esploraUrl = "http://${esplora.address}")).fund()
    phone.library.beforeSend = { esplora.isDown = true }
    val txid = phone.confirm(phone.prepare("20000", Regtest.address()).id).also { assertFalse(it.isSent) }.txid
    assertEquals(SendOutcome(false, txid), phone.retry(txid))
    esplora.isDown = false
    phone.restart()
    phone.refresh()
    assertFalse(Regtest.isKnown(txid))
    assertEquals(txid, phone.doubt().id)

    val taps = runBlocking { List(2) { async(Dispatchers.Default) { runCatching { phone.core.retry(txid) {} } } }.awaitAll() }
    assertTrue(taps.any { it.getOrNull() == SendOutcome(true, txid) })
    assertTrue(taps.all { it.isSuccess || (it.exceptionOrNull() as? WalletFailure)?.code == WalletErrorCode.WALLET_BUSY })
    assertTrue(Regtest.isKnown(txid))
    Regtest.mine()
    phone.refresh()
    assertTrue(phone.retry(txid).isSent)
    assertEquals(1, phone.view().movements.count { !it.isIncoming })
    assertEquals(MovementState.CONFIRMED, phone.view().movements.first { it.txid == txid }.state)
  }

  @Test fun aPaymentDroppedByTheNetworkCanBeSentAgain() {
    val phone = TestPhone().closing().start().fund()
    val txid = phone.confirm(phone.prepare("20000", Regtest.address()).id).also { assertTrue(it.isSent) }.txid
    phone.refresh()
    Regtest.forget(txid)
    phone.aheadMs = 61_000
    phone.restart()
    phone.refresh()
    assertEquals(txid, phone.doubt().id)
    assertFails(WalletErrorCode.INSUFFICIENT_FUNDS) { phone.prepare("990000", Regtest.address()) }
    assertEquals(SendOutcome(true, txid), phone.retry(txid))
    Regtest.mine()
    phone.refresh()
    assertEquals(MovementState.CONFIRMED, phone.view().movements.single { !it.isIncoming }.state)
  }

  @Test fun aBlockedWalletOpensAgainWithEverythingInPlace() {
    val phone = TestPhone().closing().start().fund()
    phone.restart()
    phone.library.isContradicted = true
    assertFails(WalletErrorCode.BACKUP_OUTDATED) { phone.refresh() }
    phone.library.isContradicted = false
    assertFails(WalletErrorCode.BACKUP_OUTDATED) { phone.prepare("20000", Regtest.address()) }
    runBlocking { phone.core.setServers(Regtest.servers.copy(kind = "public")) }
    assertTrue(phone.core.status().isBlocked)
    phone.refresh()
    assertFalse(phone.core.status().isBlocked)
    assertEquals(1_000_000uL, phone.sats().spendable)
    assertTrue(phone.confirm(phone.prepare("20000", Regtest.address()).id).isSent)
  }

  @Test fun aPaymentAlreadyConfirmedIsNotRepeated() {
    val phone = TestPhone().closing().start().fund()
    phone.library.cut = CutLibrary.Cut.AFTER
    val txid = phone.confirm(phone.prepare("20000", Regtest.address()).id).txid
    Regtest.mine()
    assertEquals(SendOutcome(true, txid), phone.retry(txid))
    phone.refresh()
    assertEquals(1, phone.view().movements.count { !it.isIncoming })
  }

  @Test fun aPaymentWhoseCoinsWentElsewhereFailsOnlyWhenThatIsDeep() {
    val phone = TestPhone().closing().start().fund()
    phone.library.cut = CutLibrary.Cut.BEFORE
    val txid = phone.confirm(phone.prepare("20000", Regtest.address()).id).txid
    phone.library.cut = CutLibrary.Cut.NONE
    val twin = TestPhone(phone.phrase).closing().start(Origin.PHRASE)
    twin.refresh()
    val other = twin.confirm(twin.prepare("30000", Regtest.address()).id)
    assertTrue(other.isSent)
    Regtest.mine()
    assertFalse(phone.retry(txid).isSent)
    Regtest.mine(5)
    assertFails(WalletErrorCode.SERVER_REFUSED) { phone.retry(txid) }
    phone.refresh()
    assertEquals(MovementState.FAILED, phone.view().movements.single { it.txid == txid }.state)
    assertEquals(twin.sats().spendable, phone.sats().spendable)
    assertTrue(phone.confirm(phone.prepare("40000", Regtest.address()).id).isSent)
  }

  @Test fun anAssetCutByItsProxyIsDeliveredOnceWhenAskedAgain() {
    val other = Counterparty().closing()
    val proxy = Relay(3000).closing()
    val servers = Regtest.servers.copy(rgbProxyUrl = "rpc://${proxy.address}/json-rpc")
    val phone = TestPhone(known = { listOf(other.asset) }).closing().start(servers = servers).fund()
    other.pay(phone.invoice(other.asset.id, "9000000"), 9_000_000uL)
    settle(phone, other)
    phone.reserve()
    phone.library.beforeSend = { proxy.isDown = true }
    val outcome = phone.confirm(phone.prepare("1000000", other.blindedInvoice(1_000_000uL), other.asset.id).id)
    assertFalse(outcome.isSent)
    phone.library.beforeSend = {}
    proxy.isDown = false
    phone.restart()
    phone.refresh()
    assertEquals(outcome.txid, phone.doubt().txid)
    assertEquals(SendOutcome(true, outcome.txid), phone.retry(phone.doubt().id))
    assertEquals(SendOutcome(true, outcome.txid), phone.retry(outcome.txid))
    settle(phone, other)
    assertEquals(8_000_000uL, phone.tokens(other.asset)?.spendable)
    assertEquals(992_000_000uL, other.balance())
  }

  @Test fun aRequestIsBlindedOnlyWhileAnotherReserveStaysFree() {
    val other = Counterparty().closing()
    val phone = TestPhone(known = { listOf(other.asset) }).closing().start().fund()
    phone.reserve()
    val first = phone.receive(other.asset.id, "9000000")
    assertTrue(first.payerAddsSats)
    other.pay(first.text, 9_000_000uL)
    settle(phone, other)

    phone.reserve()
    val blinded = phone.receive(other.asset.id, "1000000")
    assertFalse(blinded.payerAddsSats)
    // The first request has promised one of the two reserves.
    assertTrue(phone.receive(other.asset.id, "1").payerAddsSats)
    // The other one still pays for a payment, before the request is paid.
    assertTrue(phone.confirm(phone.prepare("2000000", other.blindedInvoice(2_000_000uL), other.asset.id).id).isSent)
    settle(phone, other)
    other.pay(blinded.text, 1_000_000uL)
    settle(phone, other)
    assertEquals(8_000_000uL, phone.tokens(other.asset)?.spendable)
    val received = phone.view().movements.filter { it.isIncoming && it.asset.id == other.asset.id }
    assertEquals(listOf(1_000_000uL, 9_000_000uL), received.map { it.amount })
  }

  @Test fun aTokenStillToBeVerifiedCanBeSent() {
    val other = Counterparty().closing()
    var listed = listOf(other.asset)
    val phone = TestPhone(known = { listed }).closing().start().fund()
    other.pay(phone.invoice(other.asset.id, "9000000"), 9_000_000uL)
    settle(phone, other)
    phone.reserve()
    // As if no list had ever named it.
    listed = emptyList()
    File(phone.root, "catalog").deleteRecursively()
    phone.refresh()
    val review = phone.prepare("1000000", other.blindedInvoice(1_000_000uL), other.asset.id)
    assertEquals(other.asset, review.asset)
    assertTrue(phone.confirm(review.id).isSent)
    settle(phone, other)
    assertEquals(8_000_000uL, phone.tokens(other.asset)?.spendable)
  }

  @Test fun aForgottenReviewFreesItsCoins() {
    val phone = TestPhone().closing().start().fund()
    phone.prepare("20000", Regtest.address())
    phone.restart()
    phone.prepare("900000", Regtest.address())
  }

  @Test fun theSameDataCannotBeOpenedTwice() {
    val phone = TestPhone().closing().start()
    phone.view()
    val folder = phone.root.listFiles()!!.single { it.isDirectory }.resolve("ledger")
    assertFails(WalletErrorCode.WALLET_BUSY) { phone.library.open(folder, phone.library.publicKeys(phone.phrase)) }
  }

  @Test fun anAssetArrivesLeavesAndComesBackFromItsCopy() {
    val other = Counterparty().closing()
    var listed = listOf(other.asset)
    val phone = TestPhone(known = { listed }).closing().start().fund()
    other.pay(phone.invoice(other.asset.id, "25500000"), 25_500_000uL)
    settle(phone, other)
    // The service issues the token again: the one already received can still be sent.
    listed = listOf(other.asset.copy(id = "rgb:issued-again"))
    phone.refresh()
    assertEquals(other.asset, phone.tokens(other.asset)?.asset)
    assertEquals(25_500_000uL, phone.tokens(other.asset)?.spendable)
    assertTrue(phone.core.status().backup.isOutdated)

    val early = File(phone.root, "early")
    assertFalse(phone.exportCopy(early).isOutdated)

    // At a low rate the sats that arrived with the asset can pay for it.
    phone.library.rate = 10uL
    assertFails(WalletErrorCode.INSUFFICIENT_SATS) { phone.prepare("1", other.blindedInvoice(), other.asset.id) }
    phone.library.rate = null
    phone.reserve()
    assertFails(WalletErrorCode.REVIEW_MISMATCH) { phone.prepare("2", other.blindedInvoice(3uL), other.asset.id) }
    assertFails(WalletErrorCode.INSUFFICIENT_FUNDS) { phone.prepare("25500001", other.blindedInvoice(), other.asset.id) }

    val blinded = phone.prepare("5000000", other.blindedInvoice(5_000_000uL), other.asset.id)
    assertEquals(0uL, blinded.costs.carrier)
    assertTrue(phone.confirm(blinded.id).isSent)
    settle(phone, other)
    assertEquals(20_500_000uL, phone.tokens(other.asset)?.spendable)

    val witness = phone.prepare("500000", other.witnessInvoice(), other.asset.id)
    assertEquals(1_000uL, witness.costs.carrier)
    assertTrue(phone.confirm(witness.id).isSent)
    settle(phone, other)
    assertEquals(20_000_000uL, phone.tokens(other.asset)?.spendable)
    assertEquals(980_000_000uL, other.balance())
    assertTrue(phone.core.status().backup.isOutdated)

    val late = File(phone.root, "late")
    phone.exportCopy(late)
    assertFalse(late.readBytes().toString(Charsets.ISO_8859_1).contains(phone.phrase))
    copies(phone, other, early, late)
    onlyThePhrase(phone, other)
  }

  private fun copies(phone: TestPhone, other: Counterparty, early: File, late: File) {
    val old = TestPhone(phone.phrase) { listOf(other.asset) }.closing()
    val before = old.root.list()!!.toSet()
    assertFails(WalletErrorCode.BACKUP_PASSWORD_WRONG) { runBlocking { old.core.unpack(late, "wrong") } }
    val broken = File(phone.root, "broken").apply { writeBytes(late.readBytes().also { it[it.size / 2] = (it[it.size / 2] + 1).toByte() }) }
    val failure = runCatching { runBlocking { old.core.unpack(broken, "password") } }.exceptionOrNull() as WalletFailure
    assertTrue(failure.code == WalletErrorCode.BACKUP_INVALID || failure.code == WalletErrorCode.BACKUP_PASSWORD_WRONG)
    assertEquals(before, old.root.list()!!.toSet())

    old.core.startFrom(runBlocking { old.core.unpack(early, "password") }, phone.phrase, Regtest.servers)
    assertFails(WalletErrorCode.BACKUP_OUTDATED) { runBlocking { old.core.verifyImported() } }
    assertTrue(old.core.status().isBlocked)
    assertFails(WalletErrorCode.BACKUP_OUTDATED) { old.prepare("1000", Regtest.address()) }

    val good = TestPhone(phone.phrase) { listOf(other.asset) }.closing()
    good.core.startFrom(runBlocking { good.core.unpack(late, "password") }, phone.phrase, Regtest.servers)
    good.refresh()
    assertEquals(20_000_000uL, good.tokens(other.asset)?.spendable)
    assertFalse(good.core.status().isMissingAssets)
  }

  private fun onlyThePhrase(phone: TestPhone, other: Counterparty) {
    val restored = TestPhone(phone.phrase) { listOf(other.asset) }.closing().start(Origin.PHRASE)
    restored.refresh()
    assertTrue(restored.core.status().isMissingAssets)
    assertEquals(phone.sats().spendable, restored.sats().spendable)
    assertFails(WalletErrorCode.BACKUP_OUTDATED) { restored.invoice(other.asset.id, "1") }
    assertTrue(restored.confirm(restored.prepare("10000", Regtest.address()).id).isSent)
    Regtest.mine()
    // The first wallet still has its asset: the payment did not touch the sats that carry it.
    phone.refresh()
    assertEquals(20_000_000uL, phone.tokens(other.asset)?.spendable)
  }
}
