package expo.modules.bitcodewallet.engine

import expo.modules.bitcodewallet.WalletErrorCode
import expo.modules.bitcodewallet.vault.VaultStorage
import java.io.File
import java.text.Normalizer
import javax.crypto.SecretKeyFactory
import javax.crypto.spec.PBEKeySpec
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

class CopyKeysTest {
  @get:Rule val folder = TemporaryFolder()

  private class FakeSealer : Sealer {
    var mask: Int? = null
    private var created = 0
    override fun seal(bytes: ByteArray): ByteArray {
      created += 41
      mask = created
      return flip(bytes)
    }
    override fun open(sealed: ByteArray) = mask?.let { flip(sealed) }
    override fun forget() { mask = null }
    private fun flip(bytes: ByteArray) = ByteArray(bytes.size) { (bytes[it].toInt() xor mask!!).toByte() }
  }

  @Test fun `the key is PBKDF2 with HMAC SHA-512`() {
    val salt = ByteArray(16) { it.toByte() }
    for (password in listOf("correct horse", "perché no 12", "x".repeat(128))) {
      val spec = PBEKeySpec(password.toCharArray(), salt, 2_000, 512)
      val expected = SecretKeyFactory.getInstance("PBKDF2WithHmacSHA512").generateSecret(spec).encoded.copyOf(32)
      assertArrayEquals(password, expected, CopyKey.derive(password, salt, 2_000).secret)
    }
  }

  @Test fun `the same password written in two ways gives one key, and another salt another key`() {
    val salt = ByteArray(16)
    val composed = Normalizer.normalize("perché no", Normalizer.Form.NFC)
    val key = CopyKey.derive(composed, salt, 10)
    assertEquals(key.password, CopyKey.derive(Normalizer.normalize(composed, Normalizer.Form.NFD), salt, 10).password)
    assertNotEquals(key.password, CopyKey.derive(composed, iterations = 10).password)
  }

  @Test fun `the key is sealed on disk and goes away for good`() {
    val sealer = FakeSealer()
    val directory = folder.newFolder()
    val keys = CopyKeys(VaultStorage(directory) {}, sealer)
    assertNull(keys.read())
    val key = CopyKey.derive("password", iterations = 10)
    keys.save(key)
    val written = directory.listFiles()!!.single().readBytes()
    assertFalse(written.toList().windowed(32).any { it == key.secret.toList() })
    assertEquals(key.password, CopyKeys(VaultStorage(directory) {}, sealer).read()!!.password)
    keys.forget()
    assertNull(keys.read())
    assertTrue(directory.listFiles()!!.isEmpty())
    keys.forget()
  }

  @Test fun `a file without its Keystore key is no key`() {
    val sealer = FakeSealer()
    val keys = CopyKeys(VaultStorage(folder.newFolder()) {}, sealer)
    keys.save(CopyKey.derive("password", iterations = 10))
    sealer.mask = null
    assertNull(keys.read())
  }

  @Test fun `only the canonical text of the bytes is decoded`() {
    val bytes = ByteArray(17) { (it * 15).toByte() }
    val text = Base64Url.encode(bytes)
    assertArrayEquals(bytes, Base64Url.decode(text))
    for (other in listOf("$text=", " $text", text.dropLast(1) + (text.last() + 1), "+/" + text.drop(2), "a")) assertNull(other, Base64Url.decode(other))
  }

  @Test fun `a stored copy opens with the password typed again and with no other`() {
    val phone = Phone()
    val key = CopyKey.derive("password")
    val made = File(folder.root, "made")
    runBlocking { phone.core.makeCopy(made, key.password) }
    val stored = File(folder.root, "stored").apply { writeBytes(StoredCopies.wrap(key, made.readBytes())) }
    assertArrayEquals(key.salt, StoredCopies.saltOf(stored))
    assertNull(StoredCopies.saltOf(made))

    val other = Phone()
    other.library.copyPassword = key.password
    assertFails(WalletErrorCode.BACKUP_PASSWORD_WRONG) { runBlocking { other.core.unpack(stored, "passw0rd") } }
    runBlocking { other.core.unpack(stored, "password") }
    assertEquals("copy", other.library.unpacked)
    assertEquals(listOf("made", "stored"), folder.root.list()!!.sorted())
  }
}
