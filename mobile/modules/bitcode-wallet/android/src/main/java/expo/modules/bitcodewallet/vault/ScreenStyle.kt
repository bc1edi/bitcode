package expo.modules.bitcodewallet.vault

import android.content.Context
import android.content.res.Configuration
import java.util.Locale

/** The language and the theme chosen in the app, which can differ from those of the phone. Null follows the phone. */
internal class ScreenStyle(private val language: String? = null, private val isDark: Boolean? = null) {
  fun applyTo(base: Context): Context {
    val configuration = Configuration(base.resources.configuration)
    language?.let { configuration.setLocale(Locale.forLanguageTag(it)) }
    isDark?.let {
      val night = if (it) Configuration.UI_MODE_NIGHT_YES else Configuration.UI_MODE_NIGHT_NO
      configuration.uiMode = (configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK.inv()) or night
    }
    return base.createConfigurationContext(configuration)
  }
}
