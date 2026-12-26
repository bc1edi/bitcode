package expo.modules.bitcodewallet.vault

import expo.modules.bitcodewallet.WalletErrorCode
import expo.modules.bitcodewallet.WalletFailure
import java.io.InputStream
import java.io.OutputStream
import java.security.Key
import java.security.KeyStore
import java.security.KeyStoreSpi
import java.security.cert.Certificate
import java.util.Collections
import java.util.Date
import javax.crypto.spec.SecretKeySpec
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

private typealias Answer = () -> Key?

/** Gives one answer for each time the key is read. */
private class ScriptedKeystore(private val answers: Iterator<Answer>) : KeyStoreSpi() {
  override fun engineGetKey(alias: String, password: CharArray?): Key? = answers.next()()
  override fun engineLoad(stream: InputStream?, password: CharArray?) = Unit
  override fun engineAliases() = Collections.emptyEnumeration<String>()
  override fun engineContainsAlias(alias: String) = false
  override fun engineSize() = 0
  override fun engineIsKeyEntry(alias: String) = false
  override fun engineIsCertificateEntry(alias: String) = false
  override fun engineGetCertificateChain(alias: String): Array<Certificate>? = null
  override fun engineGetCertificate(alias: String): Certificate? = null
  override fun engineGetCertificateAlias(certificate: Certificate): String? = null
  override fun engineGetCreationDate(alias: String): Date? = null
  override fun engineDeleteEntry(alias: String) = Unit
  override fun engineStore(stream: OutputStream?, password: CharArray?) = Unit
  override fun engineSetCertificateEntry(alias: String, certificate: Certificate) = Unit
  override fun engineSetKeyEntry(alias: String, key: Key, password: CharArray?, chain: Array<Certificate>?) = Unit
  override fun engineSetKeyEntry(alias: String, key: ByteArray, chain: Array<Certificate>?) = Unit
}

class KeystoreVaultKeysTest {
  private val present: Answer = { SecretKeySpec(ByteArray(32), "AES") }
  private val missing: Answer = { null }
  private var waits = 0

  @Test fun `a key that is there is used at once`() {
    assertTrue(keysThat(present).isUsable("key"))
    assertEquals(0, waits)
  }

  @Test fun `a key missing only for a moment is not lost`() {
    assertTrue(keysThat(missing, present).isUsable("key"))
    assertEquals(1, waits)
  }

  @Test fun `a key missing twice is lost`() {
    assertFalse(keysThat(missing, missing).isUsable("key"))
    fails(WalletErrorCode.KEY_INVALIDATED, missing, missing)
  }

  private fun fails(code: WalletErrorCode, vararg answers: Answer) {
    val failure = assertThrows(WalletFailure::class.java) { keysThat(*answers).openingCipher("key", ByteArray(12)) }
    assertEquals(code, failure.code)
  }

  private fun keysThat(vararg answers: Answer): KeystoreVaultKeys {
    val script = answers.iterator()
    val open = { object : KeyStore(ScriptedKeystore(script), null, "scripted") {}.apply { load(null, null) } }
    return KeystoreVaultKeys(open, waitForKeystore = { waits++ })
  }
}
