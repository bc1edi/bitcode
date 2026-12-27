package expo.modules.bitcodewallet.vault

import android.app.Activity
import android.content.Intent

class RootActivity : Activity() {
  /** Android ignores a start from the background in the same way: no error and no screen. */
  var ignoresStarts = false

  override fun startActivity(intent: Intent) {
    if (!ignoresStarts) super.startActivity(intent)
  }
}
