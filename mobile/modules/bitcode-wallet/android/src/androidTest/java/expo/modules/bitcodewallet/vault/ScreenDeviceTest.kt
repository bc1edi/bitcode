package expo.modules.bitcodewallet.vault

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Intent
import android.os.Build
import android.os.SystemClock
import android.view.MotionEvent
import android.view.View
import android.view.WindowManager
import android.view.textclassifier.TextClassifier
import androidx.test.ext.junit.runners.AndroidJUnit4
import expo.modules.bitcodewallet.WalletErrorCode
import expo.modules.bitcodewallet.WalletFailure
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Deferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.runBlocking
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith

/** The life of the phrase screens inside the task of the app. */
@RunWith(AndroidJUnit4::class)
class ScreenDeviceTest {
  private val wallet = WalletVault.get(Device.context)
  private val screens = Screens(WalletVault.androidVault(Device.context))
  private val usualIdleMs = PhraseActivity.idleMs
  private lateinit var root: RootActivity

  @Before fun openTheApp() {
    Device.requireEmulator()
    Device.setPin()
    Device.wipeVault()
    openFromIcon()
    root = Device.resumed() as RootActivity
  }

  @After fun closeTheApp() {
    PhraseActivity.idleMs = usualIdleMs
    Device.onMain { root.finishAndRemoveTask() }
    Device.wipeVault()
    Device.clearPin()
  }

  @Test fun aScreenThatDoesNotOpenFreesTheWallet() {
    root.ignoresStarts = true
    assertEquals(WalletErrorCode.AUTH_CANCELLED, codeOf(startRestore()))
    root.ignoresStarts = false
    val second = startRestore()
    screens.waitForScreen()
    openFromIcon()
    assertEquals(WalletErrorCode.AUTH_CANCELLED, codeOf(second))
  }

  @Test fun theIconClosesAHalfTypedPhraseAndFreesTheWallet() {
    val request = startRestore()
    val screen = screens.waitForScreen()
    screens.type(screen, TEST_PHRASE)
    Device.shell("input keyevent KEYCODE_HOME")
    SystemClock.sleep(PAUSE_MS)
    openFromIcon()
    Device.waitUntil("the phrase screen closes") { Device.onMain { screen.isDestroyed } }
    assertEquals(WalletErrorCode.AUTH_CANCELLED, codeOf(request))
    assertEquals(VaultState.NONE, runBlocking { wallet.state() })
  }

  @Test fun theRecentAppsKeepAHalfTypedPhrase() {
    startRestore()
    val screen = screens.waitForScreen()
    screens.type(screen, TEST_PHRASE)
    Device.shell("input keyevent KEYCODE_HOME")
    SystemClock.sleep(PAUSE_MS)
    Device.shell("input keyevent KEYCODE_APP_SWITCH")
    SystemClock.sleep(PAUSE_MS)
    Device.shell("input keyevent KEYCODE_APP_SWITCH")
    assertSame(screen, screens.waitForScreen())
    assertTrue(Device.onMain { fieldsOf(screen).all { it.length() > 0 } })
  }

  @Test fun aDoubleTappedWordReachesNeitherClassifierNorClipboard() {
    assumeTrue(Build.VERSION.SDK_INT >= 26)
    startRestore()
    val screen = screens.waitForScreen()
    screens.type(screen, TEST_PHRASE)
    val field = Device.onMain { fieldsOf(screen).first() }
    assertSame(TextClassifier.NO_OP, Device.onMain { field.textClassifier })
    doubleTap(field)
    SystemClock.sleep(PAUSE_MS)
    val clipboard = Device.context.getSystemService(ClipboardManager::class.java)
    Device.onMain {
      clipboard.setPrimaryClip(ClipData.newPlainText("test", "before"))
      field.onTextContextMenuItem(android.R.id.copy)
      assertEquals("before", clipboard.primaryClip?.getItemAt(0)?.text)
    }
  }

  @Test fun wordsNobodyLooksAtAreHidden() {
    PhraseActivity.idleMs = 3_000
    val request = CoroutineScope(Dispatchers.Default).async { runCatching { wallet.create(root, screens.style) {} } }
    val screen = screens.waitForScreen()
    screens.press(screen)
    Device.answerPrompt()
    Device.waitUntil("the words") { screens.wordCells(screen).size == Bip39.WORD_COUNT }
    Device.waitUntil("the words are hidden") { screens.wordCells(screen).isEmpty() }
    assertEquals(0, screen.window.attributes.flags and WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
    openFromIcon()
    assertEquals(VaultState.UNCONFIRMED, runBlocking { request.await() }.getOrThrow())
  }

  private fun startRestore(): Deferred<Result<VaultState>> =
    CoroutineScope(Dispatchers.Default).async { runCatching { wallet.restore(root, screens.style) {} } }

  private fun codeOf(request: Deferred<Result<VaultState>>) =
    (runBlocking { request.await() }.exceptionOrNull() as? WalletFailure)?.code

  private fun openFromIcon() {
    val packageName = Device.context.packageName
    Device.shell(
      "am start -a ${Intent.ACTION_MAIN} -c ${Intent.CATEGORY_LAUNCHER} -n $packageName/${RootActivity::class.java.name}"
    )
    Device.waitUntil("the app") { Device.resumed() is RootActivity }
  }

  private fun fieldsOf(screen: PhraseActivity) = Device.views(screen.window.decorView).filterIsInstance<SecretField>()

  private fun doubleTap(view: View) = repeat(2) {
    val place = IntArray(2)
    Device.onMain { view.getLocationOnScreen(place) }
    val x = place[0] + view.width / 4f
    val y = place[1] + view.height / 2f
    val now = SystemClock.uptimeMillis()
    listOf(MotionEvent.ACTION_DOWN, MotionEvent.ACTION_UP).forEach { action ->
      Device.instrumentation.sendPointerSync(MotionEvent.obtain(now, SystemClock.uptimeMillis(), action, x, y, 0))
    }
  }

  private companion object {
    const val PAUSE_MS = 1_500L
  }
}
