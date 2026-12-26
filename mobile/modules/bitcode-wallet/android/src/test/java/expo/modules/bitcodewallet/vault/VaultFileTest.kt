package expo.modules.bitcodewallet.vault

import expo.modules.bitcodewallet.WalletErrorCode
import expo.modules.bitcodewallet.WalletFailure
import java.io.File
import java.io.IOException
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

class VaultFileTest {
  @get:Rule val folder = TemporaryFolder()
  private val file = VaultFile(KeyPolicy.EVERY_USE, ByteArray(16) { 1 }, ByteArray(12) { 2 }, ByteArray(32) { 3 })

  @Test fun `the format on disk does not change`() {
    val expected = "BCWV".toByteArray() + byteArrayOf(1, 1) + ByteArray(16) { 1 } + ByteArray(12) { 2 } + ByteArray(32) { 3 }
    assertArrayEquals(expected, file.encode())
    val decoded = VaultFile.decode(expected)
    assertEquals(KeyPolicy.EVERY_USE, decoded.policy)
    assertArrayEquals(file.id, decoded.id)
    assertArrayEquals(file.iv, decoded.iv)
    assertArrayEquals(file.sealed, decoded.sealed)
    assertEquals(KeyPolicy.SHORT_WINDOW, VaultFile.decode(expected.copyOf().also { it[5] = 2 }).policy)
  }

  @Test fun `a cut, longer, foreign or newer file is damaged`() {
    val bytes = file.encode()
    for (size in 0 until bytes.size) damaged(bytes.copyOf(size))
    damaged(bytes + 0)
    damaged(bytes.copyOf().also { it[0] = 0 })
    damaged(bytes.copyOf().also { it[4] = 2 })
    damaged(bytes.copyOf().also { it[5] = 9 })
  }

  @Test fun `a write that fails leaves the old content`() {
    var isDiskBroken = false
    val storage = VaultStorage(File(folder.root, "wallet")) { if (isDiskBroken) throw IOException() }
    assertNull(storage.read("vault.bin"))
    storage.write("vault.bin", byteArrayOf(1))
    // A directory where the temporary file should go makes the write fail before the rename.
    val obstacle = File(folder.root, "wallet/vault.bin.tmp").apply { mkdirs(); File(this, "full").createNewFile() }
    storageFailed { storage.write("vault.bin", byteArrayOf(2)) }
    assertArrayEquals(byteArrayOf(1), storage.read("vault.bin"))
    obstacle.deleteRecursively()
    isDiskBroken = true
    storageFailed { storage.write("vault.bin", byteArrayOf(2)) }
  }

  @Test fun `a new directory is made durable in its parent`() {
    val synced = mutableListOf<File>()
    VaultStorage(File(folder.root, "wallet")) { synced += it }.write("vault.bin", byteArrayOf(1))
    assertEquals(listOf(File(folder.root, "wallet"), folder.root), synced)
  }

  @Test fun `a file that cannot be read is not a missing file`() {
    File(folder.root, "vault.bin").mkdirs()
    storageFailed { VaultStorage(folder.root) {}.read("vault.bin") }
  }

  @Test fun `deleting twice works and leaves nothing`() {
    val storage = VaultStorage(folder.root) {}
    storage.write("vault.bin", byteArrayOf(1))
    File(folder.root, "vault.bin.tmp").writeBytes(byteArrayOf(1))
    storage.delete("vault.bin")
    storage.delete("vault.bin")
    assertFalse(folder.root.listFiles().orEmpty().any())
  }

  private fun damaged(bytes: ByteArray) =
    assertEquals(WalletErrorCode.WALLET_DAMAGED, assertThrows(WalletFailure::class.java) { VaultFile.decode(bytes) }.code)

  private fun storageFailed(block: () -> Unit) =
    assertEquals(WalletErrorCode.STORAGE_FAILED, assertThrows(WalletFailure::class.java) { block() }.code)
}
