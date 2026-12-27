package expo.modules.bitcodewallet.engine

import android.widget.TextView
import androidx.test.ext.junit.runners.AndroidJUnit4
import expo.modules.bitcodewallet.R
import expo.modules.bitcodewallet.WalletErrorCode
import expo.modules.bitcodewallet.WalletFailure
import expo.modules.bitcodewallet.vault.Device
import expo.modules.bitcodewallet.vault.KeystoreVaultKeys
import expo.modules.bitcodewallet.vault.PhraseActivity
import expo.modules.bitcodewallet.vault.RootActivity
import expo.modules.bitcodewallet.vault.Screens
import expo.modules.bitcodewallet.vault.TEST_PHRASE
import expo.modules.bitcodewallet.vault.VaultStorage
import expo.modules.bitcodewallet.vault.WalletVault
import java.io.File
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Deferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.runBlocking
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith

/** The real vault and Keystore with the engine on regtest. The key is really deleted. */
@RunWith(AndroidJUnit4::class)
class RecoveryTest {
  private val screens = Screens(WalletVault.androidVault(Device.context))
  private val open = mutableListOf<AutoCloseable>()
  private lateinit var root: RootActivity

  @Before fun openTheApp() {
    Device.requireEmulator()
    Regtest.allowTheLocalNetwork()
    Device.setPin()
    Device.wipeVault()
    root = screens.openApp()
  }

  @After fun closeTheApp() {
    open.asReversed().forEach { it.close() }
    Device.onMain { root.finishAndRemoveTask() }
    Device.wipeVault()
    Device.clearPin()
  }

  @Test fun anAssetIsStillSpendableAfterItsKeyIsLost() {
    val other = Counterparty().also { open += it }
    val phone = TestPhone(known = { listOf(other.asset) }).also { open += it }
    val storage = VaultStorage(File(phone.root, "host"), WalletHost::syncDirectory)
    val catalog = TokenCatalog(storage, { listOf(other.asset) })
    val host = WalletHost(Device.context, WalletVault.get(Device.context), catalog, TokenVerifications(storage, System::currentTimeMillis), CopyKeys(storage, KeystoreSealer())) { phone.core }
    host.style = screens.style

    val restoring = start { host.restore(root, Regtest.servers) }
    submit(phone.phrase)
    restoring.value()
    phone.fund()
    other.pay(phone.invoice(other.asset.id, "9000000"), 9_000_000uL)
    settle(phone, other)
    phone.reserve()
    phone.library.cut = CutLibrary.Cut.BEFORE
    val sending = phone.prepare("1000000", other.blindedInvoice(1_000_000uL), other.asset.id)
    val doubt = start { host.confirm(root, sending.id) }
    Device.answerPrompt()
    assertFalse(doubt.value().isSent)
    phone.library.cut = CutLibrary.Cut.NONE
    val before = runBlocking { host.status() }

    KeystoreVaultKeys().run { aliases().forEach(::delete) }
    assertEquals("key_lost", phase(host))

    val wrong = start { host.restore(root, Regtest.servers) }
    val screen = submit(TEST_PHRASE, answersPrompt = false)
    val note = screens.style.applyTo(Device.context).getString(R.string.bitcode_wallet_other_wallet)
    Device.waitUntil("the note") { Device.onMain { Device.views(screen.window.decorView).any { (it as? TextView)?.text?.toString() == note } } }
    Device.onMain(screen::finish)
    assertEquals(WalletErrorCode.PHRASE_INVALID, (runBlocking { wrong.await() }.exceptionOrNull() as? WalletFailure)?.code)
    assertEquals("key_lost", phase(host))

    val recovering = start { host.restore(root, Regtest.servers) }
    submit(phone.phrase)
    recovering.value()
    assertEquals(before, runBlocking { host.status() })

    val retrying = start { host.retry(root, phone.doubt().id) }
    Device.answerPrompt()
    assertTrue(retrying.value().isSent)
    settle(phone, other)
    val review = phone.prepare("2000000", other.blindedInvoice(2_000_000uL), other.asset.id)
    val confirming = start { host.confirm(root, review.id) }
    Device.answerPrompt()
    assertTrue(confirming.value().isSent)
    settle(phone, other)
    assertEquals(6_000_000uL, phone.tokens(other.asset)?.spendable)
    assertEquals(994_000_000uL, other.balance())
  }

  private fun submit(phrase: String, answersPrompt: Boolean = true): PhraseActivity {
    val screen = screens.waitForScreen()
    screens.type(screen, phrase)
    screens.press(screen)
    if (answersPrompt) Device.answerPrompt()
    return screen
  }

  private fun phase(host: WalletHost) = runBlocking { host.status() }["phase"]
  private fun <T> start(block: suspend () -> T): Deferred<Result<T>> = CoroutineScope(Dispatchers.Default).async { runCatching { block() } }
  private fun <T> Deferred<Result<T>>.value(): T = runBlocking { await() }.getOrThrow()
}
