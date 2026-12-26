package expo.modules.bitcodewallet.engine

import android.app.Activity
import android.app.Instrumentation
import android.content.Intent
import android.net.Uri
import android.view.WindowManager
import android.widget.Button
import android.widget.EditText
import androidx.test.ext.junit.runners.AndroidJUnit4
import expo.modules.bitcodewallet.R
import expo.modules.bitcodewallet.WalletErrorCode
import expo.modules.bitcodewallet.WalletFailure
import expo.modules.bitcodewallet.vault.Device
import expo.modules.bitcodewallet.vault.RootActivity
import expo.modules.bitcodewallet.vault.Screens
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
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.rgbtools.BitcoinNetwork
import org.rgbtools.WitnessVersion
import org.rgbtools.generateKeys

/** Vault, screens and engine together, on the public Mutinynet servers and with an empty wallet made for the test. */
@RunWith(AndroidJUnit4::class)
class WalletHostTest {
  private val host = WalletHost.get(Device.context)
  private val screens = Screens(WalletVault.androidVault(Device.context))
  private val servers = WalletServers("public", "https://mutinynet.com/api", "rpcs://proxy.iriswallet.com/1.0/json-rpc")
  private val phrase = generateKeys(BitcoinNetwork.SIGNET_CUSTOM, WitnessVersion.TAPROOT).mnemonic
  private val document = File(Device.context.cacheDir, "picked.copy")
  private val picker = Picker(Uri.fromFile(document))
  private lateinit var root: RootActivity

  @Before fun openTheApp() {
    Device.requireEmulator()
    Device.setPin()
    wipe()
    val name = "${Device.context.packageName}/${RootActivity::class.java.name}"
    Device.shell("am start -a ${Intent.ACTION_MAIN} -c ${Intent.CATEGORY_LAUNCHER} -n $name")
    Device.waitUntil("the app") { Device.resumed() is RootActivity }
    root = Device.resumed() as RootActivity
    host.style = screens.style
    Device.instrumentation.addMonitor(picker)
  }

  @After fun closeTheApp() {
    Device.instrumentation.removeMonitor(picker)
    Device.onMain { root.finishAndRemoveTask() }
    wipe()
    Device.clearPin()
  }

  @Test fun aWalletIsRestoredCopiedErasedAndImported() {
    val restoring = start { host.restore(root, servers) }
    typePhrase()
    restoring.value()
    assertEquals("ready", phase())
    val (address, invoice) = runBlocking {
      val core = host.ready(root)
      core.refresh()
      assertFails(WalletErrorCode.ASSET_UNKNOWN) { core.receive("rgb:unknown", null) }
      val token = TestAssets.download().first { it.ticker == "USDT" }
      core.receive(BITCOIN, null).text to core.receive(token.id, "1000000").text
    }
    assertTrue(address.startsWith("tb1p"))
    assertTrue(invoice.startsWith("rgb:"))

    val exporting = start { host.exportCopy(root) }
    val screen = waitForCopyScreen()
    assertNotEquals(0, screen.window.attributes.flags and WindowManager.LayoutParams.FLAG_SECURE)
    type(screen, "password", "passwort")
    assertFalse(exporting.isCompleted)
    type(screen, "password", "password")
    assertFalse(exporting.value().isOutdated)
    assertTrue(document.length() > 0)
    assertNoTemporaryFiles()

    val erasing = start { host.erase(root) }
    Device.answerPrompt()
    erasing.value()
    assertEquals("none", phase())
    assertNull(File(Device.context.noBackupFilesDir, "bitcode-wallet-engine").list()?.firstOrNull())

    val wrong = start { host.importCopy(root, servers) }
    type(waitForCopyScreen(), "not this one")
    assertEquals(WalletErrorCode.BACKUP_PASSWORD_WRONG, wrong.code())
    assertNoTemporaryFiles()

    val importing = start { host.importCopy(root, servers) }
    type(waitForCopyScreen(), "password")
    typePhrase()
    importing.value()
    assertEquals("ready", phase())
    assertEquals(0uL, runBlocking { host.view() }.balances[0].spendable)
  }

  @Test fun closingThePasswordScreenCancelsAndKeepsNoFile() {
    val restoring = start { host.restore(root, servers) }
    typePhrase()
    restoring.value()
    val exporting = start { host.exportCopy(root) }
    val screen = waitForCopyScreen()
    Device.onMain(screen::finish)
    assertEquals(WalletErrorCode.AUTH_CANCELLED, exporting.code())
    assertFalse(document.exists())
    assertNoTemporaryFiles()
  }

  private fun typePhrase() {
    val screen = screens.waitForScreen()
    screens.type(screen, phrase)
    screens.press(screen)
    Device.answerPrompt()
  }

  private fun waitForCopyScreen(): CopyActivity {
    Device.waitUntil("the password screen") { Device.resumed() is CopyActivity }
    return Device.resumed() as CopyActivity
  }

  private fun type(screen: CopyActivity, vararg passwords: String) = Device.onMain {
    val fields = Device.views(screen.window.decorView).filterIsInstance<EditText>()
    assertEquals(passwords.size, fields.size)
    fields.zip(passwords).forEach { (field, password) -> field.setText(password) }
    screen.findViewById<Button>(R.id.bitcode_wallet_button).performClick()
  }

  private fun phase() = runBlocking { host.status() }["phase"]
  private fun assertNoTemporaryFiles() = assertFalse(File(Device.context.cacheDir, "bitcode-wallet-copy").exists())

  private fun wipe() {
    Device.wipeVault()
    File(Device.context.noBackupFilesDir, "bitcode-wallet-engine").deleteRecursively()
    document.delete()
  }

  private fun <T> start(block: suspend () -> T): Deferred<Result<T>> = CoroutineScope(Dispatchers.Default).async { runCatching { block() } }
  private fun <T> Deferred<Result<T>>.value(): T = runBlocking { await() }.getOrThrow()
  private fun <T> Deferred<Result<T>>.code() = (runBlocking { await() }.exceptionOrNull() as? WalletFailure)?.code

  private suspend fun assertFails(code: WalletErrorCode, block: suspend () -> Unit) =
    assertEquals(code, (runCatching { block() }.exceptionOrNull() as? WalletFailure)?.code)

  /** Answers for the file picker of the system, which belongs to another app. */
  private class Picker(private val document: Uri) : Instrumentation.ActivityMonitor() {
    override fun onStartActivity(intent: Intent): Instrumentation.ActivityResult? {
      if (intent.action != Intent.ACTION_CREATE_DOCUMENT && intent.action != Intent.ACTION_OPEN_DOCUMENT) return null
      return Instrumentation.ActivityResult(Activity.RESULT_OK, Intent().setData(document))
    }
  }
}
