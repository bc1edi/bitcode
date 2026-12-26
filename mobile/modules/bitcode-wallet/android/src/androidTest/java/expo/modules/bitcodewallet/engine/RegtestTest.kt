package expo.modules.bitcodewallet.engine

import android.os.Build
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import expo.modules.bitcodewallet.WalletErrorCode
import expo.modules.bitcodewallet.WalletFailure
import java.io.File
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

  /** Since Android 17 an app needs it to reach the computer that runs the emulator. */
  @Before fun allowTheLocalNetwork() {
    if (Build.VERSION.SDK_INT < 37) return
    val instrumentation = InstrumentationRegistry.getInstrumentation()
    instrumentation.uiAutomation.grantRuntimePermission(instrumentation.targetContext.packageName, "android.permission.ACCESS_LOCAL_NETWORK")
  }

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
    assertFails(WalletErrorCode.DESTINATION_INVALID) { phone.prepare("1000", Regtest.address().dropLast(1) + "q") }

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
    val phone = TestPhone(known = { listOf(other.asset) }).closing().start().fund()
    other.pay(phone.invoice(other.asset.id, "25500000"), 25_500_000uL)
    settle(phone, other)
    assertEquals(other.asset, phone.tokens(other.asset)?.asset)
    assertEquals(25_500_000uL, phone.tokens(other.asset)?.spendable)
    assertTrue(phone.core.status().backup.isOutdated)

    val early = File(phone.root, "early")
    assertFalse(runBlocking { phone.core.exportCopy(early, "password") {} }.isOutdated)

    assertFails(WalletErrorCode.INSUFFICIENT_SATS) { phone.prepare("1", other.blindedInvoice(), other.asset.id) }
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
    runBlocking { phone.core.exportCopy(late, "password") {} }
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
