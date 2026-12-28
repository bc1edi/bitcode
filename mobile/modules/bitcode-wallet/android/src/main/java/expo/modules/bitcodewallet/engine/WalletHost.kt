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
  private val verifications: TokenVerifications, private val copyKeys: CopyKeys, buildCore: (onChange: () -> Unit) -> WalletCore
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

  suspend fun importCopy(activity: Activity, servers: WalletServers) = importFrom(activity, servers, CopyTask.IMPORT) { request, file ->
    CopyFiles.fetch(PickedDocument(context.contentResolver, request.document!!), file)
  }

  /** A copy that the computer kept. The stored key is not used: the password is typed again. */
  suspend fun importStored(activity: Activity, servers: WalletServers, data: String, sha256: String) {
    val bytes = withContext(Dispatchers.Default) { Base64Url.decode(data)?.takeIf { StoredCopies.hashOf(it) == sha256 } }
      ?: fail(WalletErrorCode.BACKUP_INVALID, "hash")
    importFrom(activity, servers, CopyTask.OPEN_STORED) { _, file -> file.writeBytes(bytes) }
  }

  private suspend fun importFrom(
    activity: Activity, servers: WalletServers, task: CopyTask, fetch: (CopyRequest, File) -> Unit
  ) = open(servers) {
    withTemporaryFolder { folder ->
      var copy: UnpackedCopy? = null
      try {
        val request = CopyRequest(task, style) { password ->
          val request = this
          val file = File(folder, "copy")
          withContext(Dispatchers.IO) { fetch(request, file) }
          copy = core.unpack(file, password)
        }
        try { request.runOn(activity) } finally { request.release(context) }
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
      withDocument(CopyRequest(CopyTask.EXPORT, style) { password -> made = core.makeCopy(file, password) }, activity) { document ->
        withContext(NonCancellable + Dispatchers.IO) {
          CopyFiles.replace(PickedDocument(context.contentResolver, document), file, File(folder, "previous"))
          core.copySaved(made)
        }
      }
    }
  }

  /** Asks for a password once and keeps only the key made from it, until [forgetCopyKey]. */
  suspend fun chooseCopyPassword(activity: Activity) {
    requirePhrase()
    CopyRequest(CopyTask.CHOOSE_PASSWORD, style) { password ->
      withContext(Dispatchers.Default) { copyKeys.save(CopyKey.derive(password)) }
    }.runOn(activity)
  }

  suspend fun forgetCopyKey() = withContext(Dispatchers.IO) { copyKeys.forget() }

  /** A copy for the computer, made without asking. A copy over the limit comes without its data. */
  suspend fun makeStoredCopy(): Map<String, Any?> {
    requirePhrase()
    if (!hasData()) fail(WalletErrorCode.NO_WALLET, "engine data")
    val key = withContext(Dispatchers.IO) { copyKeys.read() } ?: fail(WalletErrorCode.COPY_KEY_MISSING)
    return withTemporaryFolder(STORED_COPY_FOLDER) { folder ->
      val file = File(folder, "copy")
      val made = core.makeCopy(file, key.password)
      withContext(Dispatchers.IO) {
        val bytes = StoredCopies.wrap(key, file.readBytes())
        mapOf(
          "walletId" to core.status().walletId, "madeAt" to made.at, "contents" to made.digest, "bytes" to bytes.size,
          "sha256" to StoredCopies.hashOf(bytes), "data" to if (bytes.size <= StoredCopies.MAX_BYTES) Base64Url.encode(bytes) else null
        )
      }
    }
  }

  suspend fun readRecords(): String? = withContext(Dispatchers.IO) { core.readRecords() }
  suspend fun writeRecords(text: String) = withContext(Dispatchers.IO) { core.writeRecords(text) }

  suspend fun showPhrase(activity: Activity) {
    vault.show(activity, style)
  }

  suspend fun erase(activity: Activity) {
    core.whileErasing { deleteData -> vault.erase(activity, style, deleteData) }
    forgetCopyKey()
  }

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
    try {
      request.runOn(activity)
      use(request.document!!)
    } finally { request.release(context) }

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

  private suspend fun <T> withTemporaryFolder(name: String = "bitcode-wallet-copy", block: suspend (File) -> T): T {
    val folder = File(context.cacheDir, name)
    withContext(Dispatchers.IO) {
      folder.deleteRecursively()
      if (!folder.mkdirs()) fail(WalletErrorCode.STORAGE_FAILED, "temporary folder")
    }
    try { return block(folder) } finally { withContext(NonCancellable + Dispatchers.IO) { folder.deleteRecursively() } }
  }

  private fun statusOf(phase: String, engine: EngineStatus): Map<String, Any?> = mapOf(
    "phase" to phase, "network" to "mutinynet", "servers" to engine.servers?.toMap(), "refreshedAt" to engine.refreshedAt,
    "backup" to engine.backup.toMap(), "assetsMissing" to engine.isMissingAssets,
    "walletId" to engine.walletId, "contents" to engine.contents
  )

  companion object {
    private const val DIRECTORY = "bitcode-wallet-engine"
    private const val TOKENS_DIRECTORY = "bitcode-wallet-tokens"
    private const val COPY_KEY_DIRECTORY = "bitcode-wallet-copies"
    private const val STORED_COPY_FOLDER = "bitcode-wallet-stored-copy"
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
      val copyKeys = CopyKeys(VaultStorage(File(context.noBackupFilesDir, COPY_KEY_DIRECTORY), ::syncDirectory), KeystoreSealer())
      return WalletHost(context, WalletVault.get(context), catalog, verifications, copyKeys) { onChange ->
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
