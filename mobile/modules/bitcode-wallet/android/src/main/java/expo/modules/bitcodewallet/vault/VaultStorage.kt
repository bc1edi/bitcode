package expo.modules.bitcodewallet.vault

import expo.modules.bitcodewallet.WalletErrorCode
import expo.modules.bitcodewallet.WalletFailure
import java.io.File
import java.io.FileInputStream
import java.io.FileNotFoundException
import java.io.FileOutputStream
import java.io.IOException

/**
 * Files written whole or not at all: after a power cut a reader finds the old content or the new one.
 * [syncDirectory] makes a change of names durable.
 */
internal class VaultStorage(private val directory: File, private val syncDirectory: (File) -> Unit) {
  /** Null only when the file does not exist. A file that cannot be read is a failure, never a missing wallet. */
  @Synchronized
  fun read(name: String): ByteArray? {
    val file = File(directory, name)
    return try {
      FileInputStream(file).use { it.readBytes() }
    } catch (e: IOException) {
      if (e is FileNotFoundException && !file.exists()) null else throw failed("read")
    }
  }

  @Synchronized
  fun write(name: String, bytes: ByteArray) {
    val target = File(directory, name)
    val temporary = File(directory, "$name.tmp")
    try {
      if (!directory.isDirectory && !directory.mkdirs()) throw failed("directory")
      FileOutputStream(temporary).use { it.write(bytes); it.fd.sync() }
      if (!temporary.renameTo(target)) throw failed("rename")
      syncDirectory(directory)
      // Without this a power cut can lose the directory itself, when it is new.
      directory.parentFile?.let(syncDirectory)
    } catch (e: IOException) {
      throw failed("write")
    } finally {
      temporary.delete()
    }
    if (read(name)?.contentEquals(bytes) != true) throw failed("read back")
  }

  @Synchronized
  fun delete(name: String) {
    val file = File(directory, name)
    File(directory, "$name.tmp").delete()
    if (!file.delete() && file.exists()) throw failed("delete")
    try {
      if (directory.isDirectory) syncDirectory(directory)
    } catch (e: IOException) {
      throw failed("delete")
    }
  }

  private fun failed(detail: String) = WalletFailure(WalletErrorCode.STORAGE_FAILED, detail)
}
