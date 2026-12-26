package expo.modules.bitcodewallet.engine

import android.content.ContentResolver
import android.net.Uri
import android.provider.DocumentsContract
import android.provider.OpenableColumns
import expo.modules.bitcodewallet.WalletErrorCode
import expo.modules.bitcodewallet.WalletFailure
import java.io.File
import java.io.FileOutputStream
import java.io.IOException
import java.io.InputStream
import java.io.OutputStream
import java.security.MessageDigest

/** The file the user chose. It belongs to another app, which can fail in its own ways. */
internal interface CopyDocument {
  /** Null when the other app does not say it. */
  fun size(): Long?
  fun read(): InputStream
  /** Empties the file at once. */
  fun write(): OutputStream
  fun delete()
}

internal class PickedDocument(private val resolver: ContentResolver, private val uri: Uri) : CopyDocument {
  override fun size(): Long? = resolver.query(uri, arrayOf(OpenableColumns.SIZE), null, null, null)?.use { row ->
    if (row.moveToFirst() && !row.isNull(0)) row.getLong(0) else null
  }

  override fun read(): InputStream = resolver.openInputStream(uri) ?: throw IOException()
  override fun write(): OutputStream = resolver.openOutputStream(uri, "wt") ?: throw IOException()
  override fun delete() { DocumentsContract.deleteDocument(resolver, uri) }
}

/** Moves the encrypted copy between the phone and the document of the user. */
internal object CopyFiles {
  private const val MAX_BYTES = 256L * 1024 * 1024

  fun fetch(document: CopyDocument, target: File) = fetch(document, target, WalletErrorCode.BACKUP_INVALID)

  /**
   * Puts the [copy] in the [document]. What the document held may be the only older copy, so it is kept in [previous]
   * and put back after a failure. Only a document that was empty is deleted: it must not look like a copy.
   */
  fun replace(document: CopyDocument, copy: File, previous: File) {
    keepContent(document, previous)
    try {
      put(copy, document)
    } catch (e: WalletFailure) {
      if (previous.length() == 0L) runCatching { document.delete() }
      else if (!holds(document, previous) && runCatching { put(previous, document) }.isFailure) fail(WalletErrorCode.STORAGE_FAILED, "previous copy lost")
      throw e
    }
  }

  private fun keepContent(document: CopyDocument, previous: File) = try {
    fetch(document, previous, WalletErrorCode.STORAGE_FAILED)
  } catch (e: WalletFailure) {
    // Some apps cannot read a file they have just created.
    if (runCatching { document.size() }.getOrNull() != 0L) throw e
    previous.writeBytes(ByteArray(0))
  }

  private fun fetch(document: CopyDocument, target: File, tooBig: WalletErrorCode) = guarded("read") {
    document.read().use { source ->
      FileOutputStream(target).use { output ->
        var total = 0L
        source.forEachChunk { chunk, length ->
          total += length
          if (total > MAX_BYTES) fail(tooBig, "size")
          output.write(chunk, 0, length)
        }
      }
    }
  }

  /** Reads the document again: only then it counts as written. */
  private fun put(file: File, document: CopyDocument) = guarded("write") {
    document.write().use { target -> file.inputStream().use { it.copyTo(target) } }
    if (!holds(document, file)) throw IOException()
  }

  private fun holds(document: CopyDocument, file: File) = try {
    document.read().use(::digest).contentEquals(file.inputStream().use(::digest))
  } catch (e: IOException) {
    false
  } catch (e: RuntimeException) {
    false
  }

  private fun digest(input: InputStream): ByteArray =
    MessageDigest.getInstance("SHA-256").also { sha -> input.forEachChunk { chunk, length -> sha.update(chunk, 0, length) } }.digest()

  private inline fun InputStream.forEachChunk(use: (ByteArray, Int) -> Unit) {
    val chunk = ByteArray(64 * 1024)
    while (true) {
      val length = read(chunk)
      if (length < 0) return
      use(chunk, length)
    }
  }

  private inline fun guarded(step: String, block: () -> Unit) = try {
    block()
  } catch (e: WalletFailure) {
    throw e
  } catch (e: IOException) {
    fail(WalletErrorCode.STORAGE_FAILED, step)
  } catch (e: RuntimeException) {
    fail(WalletErrorCode.STORAGE_FAILED, step)
  }
}
