package expo.modules.bitcodewallet.vault

import android.app.Activity
import android.app.Instrumentation
import android.app.KeyguardManager
import android.content.Context
import android.os.ParcelFileDescriptor
import android.os.SystemClock
import android.view.View
import android.view.ViewGroup
import java.io.File
import androidx.test.platform.app.InstrumentationRegistry
import androidx.test.runner.lifecycle.ActivityLifecycleMonitorRegistry
import androidx.test.runner.lifecycle.Stage
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue

internal const val PIN = "1234"

/** The tests set and remove the screen lock, so they run only on an emulator without one. */
internal object Device {
  val instrumentation: Instrumentation get() = InstrumentationRegistry.getInstrumentation()
  val context: Context get() = instrumentation.targetContext
  private val keyguard get() = context.getSystemService(KeyguardManager::class.java)

  val vaultDirectory get() = File(context.noBackupFilesDir, "bitcode-wallet")

  fun wipeVault() {
    val keys = KeystoreVaultKeys()
    keys.aliases().forEach(keys::delete)
    vaultDirectory.deleteRecursively()
  }

  fun shell(command: String): String {
    val output = instrumentation.uiAutomation.executeShellCommand(command)
    return ParcelFileDescriptor.AutoCloseInputStream(output).use { it.readBytes().toString(Charsets.UTF_8) }
  }

  fun requireEmulator() = assumeTrue("an emulator", shell("getprop ro.kernel.qemu").trim() == "1")

  fun setPin() {
    if (keyguard.isDeviceSecure) return
    shell("locksettings set-pin $PIN")
    waitUntil("the PIN is set") { keyguard.isDeviceSecure }
  }

  fun clearPin() {
    if (!keyguard.isDeviceSecure) return
    shell("locksettings clear --old $PIN")
    waitUntil("the PIN is removed") { !keyguard.isDeviceSecure }
  }

  /** Types the PIN in the system prompt. */
  fun answerPrompt() {
    SystemClock.sleep(PROMPT_MS)
    shell("input text $PIN")
    shell("input keyevent KEYCODE_ENTER")
  }

  fun waitUntil(what: String, condition: () -> Boolean) {
    val end = SystemClock.elapsedRealtime() + WAIT_MS
    while (!condition()) {
      assertTrue("timed out: $what", SystemClock.elapsedRealtime() < end)
      SystemClock.sleep(100)
    }
  }

  fun <T> onMain(block: () -> T): T {
    var result: Result<T>? = null
    instrumentation.runOnMainSync { result = runCatching(block) }
    return result!!.getOrThrow()
  }

  fun resumed(): Activity? = onMain {
    ActivityLifecycleMonitorRegistry.getInstance().getActivitiesInStage(Stage.RESUMED).firstOrNull()
  }

  fun views(root: View): List<View> =
    listOf(root) + if (root is ViewGroup) (0 until root.childCount).flatMap { views(root.getChildAt(it)) } else emptyList()

  private const val PROMPT_MS = 2_000L
  private const val WAIT_MS = 20_000L
}
