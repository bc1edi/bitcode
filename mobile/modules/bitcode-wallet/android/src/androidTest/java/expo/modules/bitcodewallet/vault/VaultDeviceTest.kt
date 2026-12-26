package expo.modules.bitcodewallet.vault

import android.os.Build
import android.security.keystore.KeyInfo
import android.view.WindowManager
import androidx.test.ext.junit.runners.AndroidJUnit4
import expo.modules.bitcodewallet.R
import expo.modules.bitcodewallet.WalletErrorCode
import expo.modules.bitcodewallet.WalletFailure
import java.io.File
import java.security.KeyStore
import javax.crypto.SecretKey
import javax.crypto.SecretKeyFactory
import kotlinx.coroutines.runBlocking
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith

/** Real Keystore, system prompt and window. The phrases are test vectors. */
@RunWith(AndroidJUnit4::class)
class VaultDeviceTest {
  private val vault = WalletVault.androidVault(Device.context)
  private val screens = Screens(vault)
  private val style = screens.style

  @Before fun startClean() {
    Device.requireEmulator()
    Device.setPin()
    Device.wipeVault()
  }

  @After fun leaveNoPin() {
    Device.resumed()?.let { Device.onMain(it::finish) }
    Device.wipeVault()
    Device.clearPin()
  }

  @Test fun theKeyNeedsTheUserAndCannotBeExported() {
    val keys = KeystoreVaultKeys()
    val alias = SeedVault.KEY_PREFIX + "test"
    val policy = keys.create(alias)
    val key = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }.getKey(alias, null) as SecretKey
    assertNull(key.encoded)
    val info = SecretKeyFactory.getInstance(key.algorithm, "AndroidKeyStore").getKeySpec(key, KeyInfo::class.java) as KeyInfo
    assertTrue(info.isUserAuthenticationRequired)
    assertEquals(if (Build.VERSION.SDK_INT >= 30) KeyPolicy.EVERY_USE else KeyPolicy.SHORT_WINDOW, policy)
    if (Build.VERSION.SDK_INT >= 30) {
      assertTrue(runCatching { keys.sealingCipher(alias).doFinal(ByteArray(16)) }.isFailure)
    }
  }

  @Test fun aNewInstanceOpensTheSamePhrase() {
    screens.restore()
    assertEquals(VaultState.READY, WalletVault.androidVault(Device.context).state())
    assertEquals(TEST_PHRASE, screens.readPhrase())
  }

  @Test fun removingTheScreenLockIsReportedAndTheFileStays() {
    screens.restore()
    val before = File(Device.vaultDirectory, SeedVault.VAULT).readBytes()
    Device.clearPin()
    assertEquals(VaultState.KEY_INVALIDATED, vault.state())
    Device.setPin()
    assertEquals(VaultState.KEY_INVALIDATED, vault.state())
    assertTrue(before.contentEquals(File(Device.vaultDirectory, SeedVault.VAULT).readBytes()))
  }

  @Test fun withoutAScreenLockNothingIsCreated() {
    Device.clearPin()
    val failure = runBlocking {
      runCatching { vault.create(DeviceUnlocker(screens.openHost(), style), {}, Phrase::close) }.exceptionOrNull() as WalletFailure
    }
    assertEquals(WalletErrorCode.SCREEN_LOCK_REQUIRED, failure.code)
    assertEquals(VaultState.NONE, vault.state())
  }

  @Test fun theWordsAreOnASecureWindowAndHiddenFromAccessibility() {
    val request = screens.open(PhraseRequest.Task.CREATE)
    val screen = screens.waitForScreen()
    assertNotEquals(0, screen.window.attributes.flags and WindowManager.LayoutParams.FLAG_SECURE)
    screens.press(screen)
    Device.answerPrompt()
    Device.waitUntil("the words") { screens.wordCells(screen).size == 12 }
    val cells = screens.wordCells(screen)
    Device.onMain {
      cells.forEachIndexed { index, cell ->
        val label = style.applyTo(Device.context).getString(R.string.bitcode_wallet_word_hidden, index + 1)
        assertEquals(label, cell.createAccessibilityNodeInfo().contentDescription)
        Device.views(cell).filterIsInstance<SecretWordView>().forEach { assertNull(it.createAccessibilityNodeInfo().text) }
      }
    }
    assertEquals(VaultState.UNCONFIRMED, vault.state(probeKey = false))
    // Leaving the app closes the words.
    Device.shell("input keyevent KEYCODE_HOME")
    Device.waitUntil("the screen closes") { Device.onMain { screen.isDestroyed } }
    runBlocking { request.await() }
  }

  @Test fun recreatingTheScreenShowsNoPhrase() {
    screens.open(PhraseRequest.Task.RESTORE)
    val screen = screens.waitForScreen()
    screens.type(screen, TEST_PHRASE)
    Device.onMain(screen::recreate)
    Device.waitUntil("the recreated screen closes") { Device.onMain { screen.isDestroyed } && Device.resumed() !is PhraseActivity }
    assertEquals(VaultState.NONE, vault.state())
  }
}
