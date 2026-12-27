package expo.modules.bitcodewallet.vault

import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import org.junit.Assert.assertEquals
import org.junit.Assume.assumeTrue
import org.junit.Before
import org.junit.FixMethodOrder
import org.junit.Test
import org.junit.runner.RunWith
import org.junit.runners.MethodSorters

/**
 * The phrase has to survive the end of the process and a restart of the phone, so this class runs twice:
 * "am instrument -e restart store", then "adb reboot" and an unlock with the PIN, then "-e restart open".
 * Without the argument it does nothing. The second run removes the wallet and the PIN.
 */
@RunWith(AndroidJUnit4::class)
@FixMethodOrder(MethodSorters.NAME_ASCENDING)
class RestartTest {
  private val vault = WalletVault.androidVault(Device.context)

  @Before fun onlyOnAnEmulator() = Device.requireEmulator()

  @Test fun storesThePhrase() {
    assumeRun("store")
    Device.setPin()
    Screens(vault).restore()
    assertEquals(VaultState.READY, vault.state())
  }

  @Test fun opensThePhrase() {
    assumeRun("open")
    assertEquals(VaultState.READY, vault.state())
    assertEquals(TEST_PHRASE, Screens(vault).readPhrase())
    Device.wipeVault()
    Device.clearPin()
  }

  private fun assumeRun(name: String) = assumeTrue(InstrumentationRegistry.getArguments().getString("restart") == name)
}
