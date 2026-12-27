package expo.modules.bitcodewallet.engine

import android.app.Activity
import android.content.Context
import android.net.Uri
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
import java.io.IOException
import java.security.SecureRandom
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.withContext

/** Joins the vault, the engine and the native screens. There is one for the whole process. */
internal class WalletHost(
  private val context: Context, private val vault: WalletVault, private val catalog: TokenCatalog,
  private val verifications: TokenVerifications, buildCore: (onChange: () -> Unit) -> WalletCore
) {
  @Volatile var style = ScreenStyle()
  @Volatile var onChange: () -> Unit = {}

  private val core = buildCore { onChange() }

  /** Works without a wallet too. */
  suspend fun tokens(): List<AssetInfo> = withContext(Dispatchers.IO) { catalog.receivable() }

  suspend fun verifiedTokens(): List<TokenVerification> = withContext(Dispatchers.IO) { verifications.all() }
  suspend fun verifyToken(assetId: String, publishedId: String) = withContext(Dispatchers.IO) { verifications.verify(assetId, publishedId) }
  suspend fun unverifyToken(assetId: String) = withContext(Dispatchers.IO) { verifications.forget(assetId) }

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
      var copy: UnpackedCopy? = null
      try {
        val request = CopyRequest(CopyRequest.Task.IMPORT, style) { password ->
          val file = File(folder, "copy")
          withContext(Dispatchers.IO) { CopyFiles.fetch(PickedDocument(context.contentResolver, document!!), file) }
          copy = core.unpack(file, password)
        }
        withDocument(request, activity) { }
        vault.restore(activity, style) { phrase -> phrase.useAsString { core.startFrom(copy!!, it, servers) } }
      } finally {
        withContext(NonCancellable + Dispatchers.IO) { copy?.let(core::discard) }
      }
      try {
        core.verifyImported()
      } catch (e: WalletFailure) {
        // The wallet is in place. Without the server the check happens at the next refresh.
        if (e.code != WalletErrorCode.SERVER_UNREACHABLE) throw e
      }
    }
  }

  /** The copy is ready before the user chooses a file, so a wallet that cannot be copied never touches an older copy. */
  suspend fun exportCopy(activity: Activity): BackupState {
    requireData(activity)
    if (withContext(Dispatchers.IO) { core.status().isBlocked }) fail(WalletErrorCode.BACKUP_OUTDATED)
    return withTemporaryFolder { folder ->
      val file = File(folder, "copy")
      lateinit var made: MadeCopy
      withDocument(CopyRequest(CopyRequest.Task.EXPORT, style) { password -> made = core.makeCopy(file, password) }, activity) { document ->
        withContext(NonCancellable + Dispatchers.IO) {
          CopyFiles.replace(PickedDocument(context.contentResolver, document), file, File(folder, "previous"))
          core.copySaved(made)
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
    core.chooseServers(servers)
    create()
  }

  private suspend fun <T> withDocument(request: CopyRequest, activity: Activity, use: suspend (Uri) -> T): T =
    try { use(request.runOn(activity)) } finally { request.release(context) }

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
      phrase.useAsString { core.startAgain(it, PUBLIC_SERVERS) }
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

  private fun statusOf(phase: String, engine: EngineStatus): Map<String, Any?> = mapOf(
    "phase" to phase, "network" to "mutinynet", "servers" to engine.servers?.toMap(), "refreshedAt" to engine.refreshedAt,
    "backup" to engine.backup.toMap(), "assetsMissing" to engine.isMissingAssets
  )

  companion object {
    private const val DIRECTORY = "bitcode-wallet-engine"
    private const val TOKENS_DIRECTORY = "bitcode-wallet-tokens"
    private const val QUICK_MS = 3_000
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
      val directory = File(context.noBackupFilesDir, DIRECTORY)
      val verifications = TokenVerifications(VaultStorage(directory, ::syncDirectory), System::currentTimeMillis)
      return WalletHost(context, WalletVault.get(context), catalog, verifications) { onChange ->
        WalletCore(
          EngineFiles(directory, ::syncDirectory), RgbLibLibrary(), Network.mutinynet,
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
