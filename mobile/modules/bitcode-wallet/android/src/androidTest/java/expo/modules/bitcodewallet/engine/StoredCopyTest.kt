package expo.modules.bitcodewallet.engine

import android.widget.Button
import android.widget.EditText
import androidx.test.ext.junit.runners.AndroidJUnit4
import expo.modules.bitcodewallet.R
import expo.modules.bitcodewallet.WalletErrorCode
import expo.modules.bitcodewallet.WalletFailure
import expo.modules.bitcodewallet.vault.Device
import expo.modules.bitcodewallet.vault.RootActivity
import expo.modules.bitcodewallet.vault.Screens
import expo.modules.bitcodewallet.vault.VaultStorage
import expo.modules.bitcodewallet.vault.WalletVault
import java.io.File
import java.security.KeyStore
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
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith

private const val COPY_ALIAS = "bitcode-copies"

/** The copies for the computer with the real Keystore, vault and rgb-lib, on regtest and with wallets made for the test. */
@RunWith(AndroidJUnit4::class)
class StoredCopyTest {
  private val screens = Screens(WalletVault.androidVault(Device.context))
  private val open = mutableListOf<AutoCloseable>()
  private lateinit var root: RootActivity

  @Before fun openTheApp() {
    Device.requireEmulator()
    Regtest.allowTheLocalNetwork()
    Device.setPin()
    Device.wipeVault()
    KeystoreSealer().forget()
    root = screens.openApp()
  }

  @After fun closeTheApp() {
    open.asReversed().forEach { it.close() }
    Device.onMain { root.finishAndRemoveTask() }
    KeystoreSealer().forget()
    Device.wipeVault()
    Device.clearPin()
  }

  @Test fun aCopyMadeWithoutAskingBringsTheAssetBack() {
    val other = Counterparty().also { open += it }
    val phone = TestPhone(known = { listOf(other.asset) }).also { open += it }
    val host = hostOf(phone)
    val restoring = start { host.restore(root, Regtest.servers) }
    typePhrase(phone.phrase)
    restoring.value()
    phone.fund()
    other.pay(phone.invoice(other.asset.id, "9000000"), 9_000_000uL)
    settle(phone, other)

    assertEquals(WalletErrorCode.COPY_KEY_MISSING, start { host.makeStoredCopy() }.code())
    val choosing = start { host.chooseCopyPassword(root) }
    type("password", "password")
    choosing.value()
    keyStaysInKeystore(phone)

    val early = makeCopy(host)
    phone.reserve()
    assertTrue(phone.confirm(phone.prepare("1000000", other.blindedInvoice(1_000_000uL), other.asset.id).id).isSent)
    settle(phone, other)
    val late = makeCopy(host)
    assertNotEquals(early["contents"], late["contents"])
    assertNotEquals(early["sha256"], late["sha256"])

    erase(host)
    assertNull(keystore().getKey(COPY_ALIAS, null))
    assertNull(keysOf(phone).read())

    val second = TestPhone(phone.phrase) { listOf(other.asset) }.also { open += it }
    val secondHost = hostOf(second)
    val data = late["data"] as String
    val hash = late["sha256"] as String
    assertEquals(WalletErrorCode.BACKUP_INVALID, start { secondHost.importStored(root, Regtest.servers, data, early["sha256"] as String) }.code())
    val wrong = start { secondHost.importStored(root, Regtest.servers, data, hash) }
    type("not this one")
    assertEquals(WalletErrorCode.BACKUP_PASSWORD_WRONG, wrong.code())
    assertEquals("none", phase(secondHost))

    val importing = start { secondHost.importStored(root, Regtest.servers, data, hash) }
    type("password")
    typePhrase(phone.phrase)
    importing.value()
    assertEquals("ready", phase(secondHost))
    assertEquals(8_000_000uL, second.tokens(other.asset)?.spendable)
    second.refresh()
    assertTrue(second.confirm(second.prepare("2000000", other.blindedInvoice(2_000_000uL), other.asset.id).id).isSent)
    settle(second, other)
    assertEquals(6_000_000uL, second.tokens(other.asset)?.spendable)
    assertEquals(994_000_000uL, other.balance())

    erase(secondHost)
    val third = TestPhone(phone.phrase) { listOf(other.asset) }.also { open += it }
    val thirdHost = hostOf(third)
    val outdated = start { thirdHost.importStored(root, Regtest.servers, early["data"] as String, early["sha256"] as String) }
    type("password")
    typePhrase(phone.phrase)
    assertEquals(WalletErrorCode.BACKUP_OUTDATED, outdated.code())
    assertEquals("blocked", phase(thirdHost))
  }

  /** A second reader stands for the app opened again. */
  private fun keyStaysInKeystore(phone: TestPhone) {
    assertNull(keystore().getKey(COPY_ALIAS, null).encoded)
    val key = keysOf(phone).read()!!
    assertEquals(CopyKey.derive("password", key.salt).password, key.password)
    val saved = File(phone.root, "host/key").readBytes().toString(Charsets.ISO_8859_1)
    for (secret in listOf("password", key.password, key.secret.toString(Charsets.ISO_8859_1))) assertFalse(saved.contains(secret))
  }

  private fun makeCopy(host: WalletHost): Map<String, Any?> {
    val copy = runBlocking { host.makeStoredCopy() }
    assertSame(root, Device.resumed())
    val status = runBlocking { host.status() }
    assertEquals(status["contents"], copy["contents"])
    assertEquals(status["walletId"], copy["walletId"])
    val bytes = Base64Url.decode(copy["data"] as String)!!
    assertEquals(bytes.size, copy["bytes"])
    assertEquals(StoredCopies.hashOf(bytes), copy["sha256"])
    assertFalse(File(Device.context.cacheDir, "bitcode-wallet-stored-copy").exists())
    return copy
  }

  private fun keysOf(phone: TestPhone) = CopyKeys(storageOf(phone), KeystoreSealer())
  private fun storageOf(phone: TestPhone) = VaultStorage(File(phone.root, "host"), WalletHost::syncDirectory)
  private fun keystore() = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }

  private fun hostOf(phone: TestPhone): WalletHost {
    val storage = storageOf(phone)
    return WalletHost(
      Device.context, WalletVault.get(Device.context), TokenCatalog(storage, { emptyList() }),
      TokenVerifications(storage, System::currentTimeMillis), keysOf(phone)
    ) { phone.core }.also { it.style = screens.style }
  }

  private fun erase(host: WalletHost) {
    val erasing = start { host.erase(root) }
    Device.answerPrompt()
    erasing.value()
    assertEquals("none", phase(host))
  }

  private fun typePhrase(phrase: String) {
    val screen = screens.waitForScreen()
    screens.type(screen, phrase)
    screens.press(screen)
    Device.answerPrompt()
  }

  private fun type(vararg passwords: String) {
    Device.waitUntil("the password screen") { Device.resumed() is CopyActivity }
    val screen = Device.resumed() as CopyActivity
    Device.onMain {
      val fields = Device.views(screen.window.decorView).filterIsInstance<EditText>()
      assertEquals(passwords.size, fields.size)
      fields.zip(passwords).forEach { (field, password) -> field.setText(password) }
      screen.findViewById<Button>(R.id.bitcode_wallet_button).performClick()
    }
  }

  private fun phase(host: WalletHost) = runBlocking { host.status() }["phase"]
  private fun <T> start(block: suspend () -> T): Deferred<Result<T>> = CoroutineScope(Dispatchers.Default).async { runCatching { block() } }
  private fun <T> Deferred<Result<T>>.value(): T = runBlocking { await() }.getOrThrow()
  private fun <T> Deferred<Result<T>>.code() = (runBlocking { await() }.exceptionOrNull() as? WalletFailure)?.code
}
