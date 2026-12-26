package expo.modules.bitcodewallet.engine

import android.app.Activity
import android.content.Context
import android.net.Uri
import android.provider.DocumentsContract
import android.system.ErrnoException
import android.system.Os
import android.system.OsConstants
import expo.modules.bitcodewallet.WalletErrorCode
import expo.modules.bitcodewallet.WalletFailure
import expo.modules.bitcodewallet.vault.ScreenStyle
import expo.modules.bitcodewallet.vault.UnlockReason
import expo.modules.bitcodewallet.vault.VaultState
import expo.modules.bitcodewallet.vault.VaultStorage
import expo.modules.bitcodewallet.vault.WalletVault
import java.io.File
import java.io.FileOutputStream
import java.io.IOException
import java.io.InputStream
import java.security.MessageDigest
import java.security.SecureRandom
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.withContext

/** Joins the vault, the engine and the native screens. There is one for the whole process. */
internal class WalletHost(
  private val context: Context, private val vault: WalletVault, private val catalog: TokenCatalog, buildCore: (onChange: () -> Unit) -> WalletCore
) {
  @Volatile var style = ScreenStyle()
  @Volatile var onChange: () -> Unit = {}

  private val core = buildCore { onChange() }

  /** Works without a wallet too. */
  suspend fun tokens(): List<AssetInfo> = withContext(Dispatchers.IO) { catalog.receivable() }

  suspend fun status(): Map<String, Any?> = withContext(Dispatchers.IO) {
    val state = vault.state()
    if (state == VaultState.NONE) return@withContext statusOf("none", EMPTY)
    // The copy is known to be outdated only after reading the data.
    val isReadable = !hasPhrase(state) || try { core.view(); true } catch (e: WalletFailure) { e.code != WalletErrorCode.WALLET_DAMAGED }
    val engine = try { core.status() } catch (e: WalletFailure) {
      if (e.code != WalletErrorCode.WALLET_DAMAGED) throw e
      null
    }
    val phase = when {
      state == VaultState.KEY_INVALIDATED -> "key_lost"
      state == VaultState.DAMAGED || engine == null || !isReadable -> "damaged"
      engine.isBlocked -> "blocked"
      state == VaultState.UNCONFIRMED -> "unconfirmed"
      else -> "ready"
    }
    statusOf(phase, engine ?: EMPTY)
  }

  suspend fun view(): WalletView {
    requirePhrase()
    return if (hasData()) core.view() else WalletView(emptyList(), emptyList())
  }

  suspend fun create(activity: Activity, servers: WalletServers) = open(servers) {
    vault.create(activity, style) { phrase -> phrase.useAsString { core.start(it, servers, Origin.CREATED) } }
  }

  /** After a lost key it puts the same phrase back and keeps the data as it is, with the servers it already has. */
  suspend fun restore(activity: Activity, servers: WalletServers) {
    if (vault.state() == VaultState.KEY_INVALIDATED) {
      core.whileRecovering { verify -> vault.recover(activity, style) { phrase -> phrase.useAsString(verify) } }
    } else open(servers) {
      vault.restore(activity, style) { phrase -> phrase.useAsString { core.start(it, servers, Origin.PHRASE) } }
    }
  }

  suspend fun importCopy(activity: Activity, servers: WalletServers) = open(servers) {
    withTemporaryFolder { folder ->
      val file = File(folder, "copy")
      val chosen = withChosenFile(activity, CopyRequest.Task.IMPORT) { chosen ->
        withContext(Dispatchers.IO) { read(chosen.document, file) }
        chosen
      }
      val copy = core.unpack(file, chosen.password)
      try {
        vault.restore(activity, style) { phrase -> phrase.useAsString { core.startFrom(copy, it, servers) } }
      } finally {
        withContext(NonCancellable + Dispatchers.IO) { core.discard(copy) }
      }
      try {
        core.verifyImported()
      } catch (e: WalletFailure) {
        // The wallet is in place. Without the server the check happens at the next refresh.
        if (e.code != WalletErrorCode.SERVER_UNREACHABLE) throw e
      }
    }
  }

  suspend fun exportCopy(activity: Activity): BackupState {
    requireData(activity)
    return withTemporaryFolder { folder ->
      withChosenFile(activity, CopyRequest.Task.EXPORT) { chosen ->
        try {
          core.exportCopy(File(folder, "copy"), chosen.password) { save(it, chosen.document) }
        } catch (e: Throwable) {
          withContext(NonCancellable + Dispatchers.IO) {
            // An empty or half-written file must not look like a copy.
            runCatching { DocumentsContract.deleteDocument(context.contentResolver, chosen.document) }
          }
          throw e
        }
      }
    }
  }

  suspend fun showPhrase(activity: Activity) {
    vault.show(activity, style)
  }

  suspend fun erase(activity: Activity) = core.whileErasing { deleteData -> vault.erase(activity, style, deleteData) }

  /** The engine, once the vault can sign and the data is there. */
  suspend fun ready(activity: Activity): WalletCore {
    requireData(activity)
    return core
  }

  /** The engine for receiving and sending: only when the user has shown that the words are on paper. */
  suspend fun usable(activity: Activity): WalletCore {
    if (vault.state() == VaultState.UNCONFIRMED) fail(WalletErrorCode.PHRASE_UNCONFIRMED)
    return ready(activity)
  }

  suspend fun confirm(activity: Activity, reviewId: String): SendOutcome = usable(activity).confirm(reviewId) { sign ->
    vault.withPhrase(activity, UnlockReason.SIGN, style) { phrase -> phrase.useAsString(sign) }
  }

  /** Nothing is signed again: the phrase opens only to ask for the fingerprint or the PIN. */
  suspend fun retry(activity: Activity, movementId: String): SendOutcome = usable(activity).retry(movementId) {
    vault.withPhrase(activity, UnlockReason.SIGN, style) { }
  }

  suspend fun discard(reviewId: String) = core.discard(reviewId)

  private suspend fun open(servers: WalletServers, create: suspend () -> Unit) {
    if (vault.state() != VaultState.NONE) fail(WalletErrorCode.WALLET_EXISTS)
    core.checkServers(servers)
    create()
  }

  private suspend fun <T> withChosenFile(activity: Activity, task: CopyRequest.Task, use: suspend (CopyChoice) -> T): T {
    val request = CopyRequest(task, style)
    try { return use(request.runOn(activity)) } finally { request.release(context) }
  }

  private suspend fun requirePhrase() {
    when (vault.state()) {
      VaultState.NONE -> fail(WalletErrorCode.NO_WALLET)
      VaultState.DAMAGED -> fail(WalletErrorCode.WALLET_DAMAGED)
      VaultState.KEY_INVALIDATED -> fail(WalletErrorCode.KEY_INVALIDATED)
      VaultState.UNCONFIRMED, VaultState.READY -> Unit
    }
  }

  /** If the phone died while creating the wallet, the public keys are derived again from the stored phrase. */
  private suspend fun requireData(activity: Activity) {
    requirePhrase()
    if (hasData()) return
    vault.withPhrase(activity, UnlockReason.OPEN_WALLET, style) { phrase ->
      phrase.useAsString { core.start(it, PUBLIC_SERVERS, Origin.PHRASE) }
    }
  }

  private suspend fun hasData() = withContext(Dispatchers.IO) { core.hasData() }
  private fun hasPhrase(state: VaultState) = state == VaultState.READY || state == VaultState.UNCONFIRMED

  private suspend fun <T> withTemporaryFolder(block: suspend (File) -> T): T {
    val folder = File(context.cacheDir, "bitcode-wallet-copy")
    withContext(Dispatchers.IO) {
      folder.deleteRecursively()
      if (!folder.mkdirs()) fail(WalletErrorCode.STORAGE_FAILED, "temporary folder")
    }
    try { return block(folder) } finally { withContext(NonCancellable + Dispatchers.IO) { folder.deleteRecursively() } }
  }

  private fun read(document: Uri, target: File) = onDocument("read") {
    val input = context.contentResolver.openInputStream(document) ?: throw IOException()
    input.use { source ->
      FileOutputStream(target).use { output ->
        val chunk = ByteArray(64 * 1024)
        var total = 0L
        while (true) {
          val length = source.read(chunk)
          if (length < 0) break
          total += length
          if (total > MAX_COPY_BYTES) fail(WalletErrorCode.BACKUP_INVALID, "size")
          output.write(chunk, 0, length)
        }
      }
    }
  }

  /** Reads the document again: only then the copy is declared made. */
  private suspend fun save(copy: File, document: Uri) = withContext(Dispatchers.IO) {
    onDocument("write") {
      val output = context.contentResolver.openOutputStream(document, "wt") ?: throw IOException()
      output.use { target -> copy.inputStream().use { it.copyTo(target) } }
      val written = context.contentResolver.openInputStream(document) ?: throw IOException()
      if (!written.use(::digest).contentEquals(copy.inputStream().use(::digest))) throw IOException()
    }
  }

  private fun digest(input: InputStream): ByteArray {
    val sha = MessageDigest.getInstance("SHA-256")
    val chunk = ByteArray(64 * 1024)
    while (true) {
      val length = input.read(chunk)
      if (length < 0) return sha.digest()
      sha.update(chunk, 0, length)
    }
  }

  /** A document provider is another app and can fail in its own ways. */
  private inline fun onDocument(step: String, block: () -> Unit) = try {
    block()
  } catch (e: WalletFailure) {
    throw e
  } catch (e: IOException) {
    fail(WalletErrorCode.STORAGE_FAILED, step)
  } catch (e: RuntimeException) {
    fail(WalletErrorCode.STORAGE_FAILED, step)
  }

  private fun statusOf(phase: String, engine: EngineStatus): Map<String, Any?> = mapOf(
    "phase" to phase, "network" to "mutinynet", "servers" to engine.servers?.toMap(), "refreshedAt" to engine.refreshedAt,
    "backup" to engine.backup.toMap(), "assetsMissing" to engine.isMissingAssets
  )

  companion object {
    private const val DIRECTORY = "bitcode-wallet-engine"
    private const val TOKENS_DIRECTORY = "bitcode-wallet-tokens"
    private const val QUICK_MS = 3_000
    private const val MAX_COPY_BYTES = 256L * 1024 * 1024
    private val EMPTY = EngineStatus(null, null, BackupState(null, false), false, false)
    private val PUBLIC_SERVERS = WalletServers("public", "https://mutinynet.com/api", "rpcs://proxy.iriswallet.com/1.0/json-rpc")
    @Volatile private var instance: WalletHost? = null

    fun get(context: Context): WalletHost = instance ?: synchronized(this) {
      instance ?: build(context.applicationContext).also { instance = it }
    }

    private fun build(context: Context): WalletHost {
      val catalog = TokenCatalog(
        VaultStorage(File(context.noBackupFilesDir, TOKENS_DIRECTORY), ::syncDirectory), { TestAssets.download() },
        { TestAssets.download { httpGet(it, QUICK_MS, QUICK_MS) } }
      )
      return WalletHost(context, WalletVault.get(context), catalog) { onChange ->
        WalletCore(
          EngineFiles(File(context.noBackupFilesDir, DIRECTORY), ::syncDirectory), RgbLibLibrary(), Network.mutinynet,
          { EsploraServer(it) }, catalog, System::currentTimeMillis, ::randomId, onChange
        )
      }
    }

    private fun randomId(): String = ByteArray(8).also(SecureRandom()::nextBytes).joinToString("") { "%02x".format(it) }

    fun syncDirectory(directory: File) {
      try {
        val descriptor = Os.open(directory.path, OsConstants.O_RDONLY, 0)
        try { Os.fsync(descriptor) } finally { Os.close(descriptor) }
      } catch (e: ErrnoException) {
        throw IOException("Cannot sync the directory")
      }
    }
  }
}
