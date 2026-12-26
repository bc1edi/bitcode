package expo.modules.bitcodewallet.vault

import android.app.Activity
import android.content.Context
import android.system.Os
import android.system.OsConstants
import android.system.ErrnoException
import expo.modules.bitcodewallet.WalletErrorCode
import expo.modules.bitcodewallet.WalletFailure
import java.io.File
import java.io.IOException
import java.security.SecureRandom
import java.util.concurrent.atomic.AtomicBoolean
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

/** Refuses a second operation instead of queueing it: two system prompts in a row would confuse the user. */
internal class OneAtATime {
  private val busy = AtomicBoolean()
  val isBusy get() = busy.get()

  suspend fun <T> run(block: suspend () -> T): T {
    if (!busy.compareAndSet(false, true)) throw WalletFailure(WalletErrorCode.WALLET_BUSY)
    try { return block() } finally { busy.set(false) }
  }
}

/** The vault with its screens. There is one for the whole process. */
internal class WalletVault private constructor(private val vault: SeedVault) : SeedSource {
  private val operations = OneAtATime()

  suspend fun state(): VaultState = withContext(Dispatchers.IO) { vault.state(probeKey = !operations.isBusy) }

  /**
   * Creates the phrase, shows it and asks for three words. [onPhrase] derives what the engine needs, right after the
   * phrase is stored and without a second prompt; if it fails nothing is kept. It must not call the vault.
   * A user who leaves before the three words gets UNCONFIRMED.
   */
  suspend fun create(activity: Activity, style: ScreenStyle, onPhrase: (Phrase) -> Unit): VaultState = operations.run {
    requireRoomForPhrase(activity)
    showScreens(activity, PhraseRequest(PhraseRequest.Task.CREATE, style, vault, onPhrase))
  }

  /** The same for a phrase typed by the user. */
  suspend fun restore(activity: Activity, style: ScreenStyle, onPhrase: (Phrase) -> Unit): VaultState = operations.run {
    requireRoomForPhrase(activity)
    showScreens(activity, PhraseRequest(PhraseRequest.Task.RESTORE, style, vault, onPhrase))
  }

  /**
   * Asks for the phrase again when its key is lost. [verify] throws PHRASE_INVALID with [OTHER_WALLET] when the phrase
   * is not the one of the data on the phone; the user can then correct it, and nothing changes.
   */
  suspend fun recover(activity: Activity, style: ScreenStyle, verify: (Phrase) -> Unit): VaultState = operations.run {
    if (withContext(Dispatchers.IO) { vault.state() } != VaultState.KEY_INVALIDATED) throw WalletFailure(WalletErrorCode.WALLET_EXISTS)
    if (!DeviceUnlocker.hasScreenLock(activity)) throw WalletFailure(WalletErrorCode.SCREEN_LOCK_REQUIRED)
    showScreens(activity, PhraseRequest(PhraseRequest.Task.RECOVER, style, vault, verify))
  }

  suspend fun show(activity: Activity, style: ScreenStyle): VaultState = operations.run {
    when (withContext(Dispatchers.IO) { vault.state() }) {
      VaultState.NONE -> throw WalletFailure(WalletErrorCode.NO_WALLET)
      VaultState.DAMAGED -> throw WalletFailure(WalletErrorCode.WALLET_DAMAGED)
      VaultState.KEY_INVALIDATED -> throw WalletFailure(WalletErrorCode.KEY_INVALIDATED)
      VaultState.UNCONFIRMED, VaultState.READY -> showScreens(activity, PhraseRequest(PhraseRequest.Task.SHOW, style, vault))
    }
  }

  /** [alsoErase] deletes the data of the engine, after the fingerprint or the PIN and before the phrase. */
  suspend fun erase(activity: Activity, style: ScreenStyle, alsoErase: () -> Unit) = operations.run {
    vault.erase(DeviceUnlocker(activity, style), alsoErase)
  }

  override suspend fun <T> withPhrase(activity: Activity, reason: UnlockReason, style: ScreenStyle, block: (Phrase) -> T): T =
    operations.run { vault.open(reason, DeviceUnlocker(activity, style)) { phrase -> phrase.use(block) } }

  private suspend fun requireRoomForPhrase(activity: Activity) {
    if (withContext(Dispatchers.IO) { vault.state(probeKey = false) } != VaultState.NONE) throw WalletFailure(WalletErrorCode.WALLET_EXISTS)
    if (!DeviceUnlocker.hasScreenLock(activity)) throw WalletFailure(WalletErrorCode.SCREEN_LOCK_REQUIRED)
  }

  private suspend fun showScreens(activity: Activity, request: PhraseRequest): VaultState {
    request.runOn(activity)
    return withContext(Dispatchers.IO) { vault.state() }
  }

  companion object {
    /** The words are a valid phrase, of a wallet that is not this one. */
    const val OTHER_WALLET = "phrase of another wallet"
    private const val DIRECTORY = "bitcode-wallet"
    @Volatile private var instance: WalletVault? = null

    fun get(context: Context): WalletVault = instance ?: synchronized(this) {
      instance ?: WalletVault(androidVault(context.applicationContext)).also { instance = it }
    }

    /** Android leaves noBackupFilesDir out of cloud backups and of transfers to a new phone. */
    fun androidVault(context: Context) =
      SeedVault(VaultStorage(File(context.noBackupFilesDir, DIRECTORY), ::syncDirectory), KeystoreVaultKeys(), SecureRandom())

    private fun syncDirectory(directory: File) {
      try {
        val descriptor = Os.open(directory.path, OsConstants.O_RDONLY, 0)
        try { Os.fsync(descriptor) } finally { Os.close(descriptor) }
      } catch (e: ErrnoException) {
        throw IOException("Cannot sync the directory")
      }
    }
  }
}
