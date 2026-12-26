package expo.modules.bitcodewallet.vault

import android.content.ContextWrapper
import android.content.Intent
import android.widget.Button
import expo.modules.bitcodewallet.R
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Deferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertTrue

/** A public test vector, never a real wallet. */
internal const val TEST_PHRASE = "legal winner thank year wave sausage worth useful legal winner thank yellow"

/** Drives the phrase screens like a user. */
internal class Screens(private val vault: SeedVault) {
  val style = ScreenStyle("en", isDark = false)

  fun openApp(): RootActivity {
    val name = "${Device.context.packageName}/${RootActivity::class.java.name}"
    Device.shell("am start -a ${Intent.ACTION_MAIN} -c ${Intent.CATEGORY_LAUNCHER} -n $name")
    Device.waitUntil("the app") { Device.resumed() is RootActivity }
    return Device.resumed() as RootActivity
  }

  fun open(task: PhraseRequest.Task): Deferred<Result<Unit>> =
    CoroutineScope(Dispatchers.Default).async { runCatching { PhraseRequest(task, style, vault).runOn(Launcher) } }

  fun waitForScreen(): PhraseActivity {
    Device.waitUntil("the phrase screen") { Device.resumed() is PhraseActivity }
    return Device.resumed() as PhraseActivity
  }

  /** Any visible activity can host the prompt: here a warning that nobody accepts. */
  fun openHost(): PhraseActivity {
    open(PhraseRequest.Task.SHOW)
    return waitForScreen()
  }

  fun type(screen: PhraseActivity, phrase: String) = Device.onMain {
    val fields = Device.views(screen.window.decorView).filterIsInstance<WordField>().sortedBy { it.position }
    fields.zip(phrase.split(' ')).forEach { (word, text) -> word.field.setText(text) }
  }

  fun press(screen: PhraseActivity) = Device.onMain {
    val button = screen.findViewById<Button>(R.id.bitcode_wallet_button)
    assertTrue(button.isEnabled)
    button.performClick()
  }

  fun wordCells(screen: PhraseActivity) =
    Device.onMain { Device.views(screen.window.decorView).filterIsInstance<WordCell>() }

  fun restore() {
    val request = open(PhraseRequest.Task.RESTORE)
    val screen = waitForScreen()
    type(screen, TEST_PHRASE)
    press(screen)
    Device.answerPrompt()
    runBlocking { request.await() }.getOrThrow()
  }

  fun readPhrase(): String = runBlocking {
    val host = openHost()
    val reading = async(Dispatchers.Default) {
      vault.open(UnlockReason.SHOW, DeviceUnlocker(host, style)) { phrase -> phrase.use { it.useAsString { text -> text } } }
    }
    Device.answerPrompt()
    reading.await()
  }

  private object Launcher : ContextWrapper(Device.context) {
    override fun startActivity(intent: Intent) = super.startActivity(intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
  }
}
