package expo.modules.bitcodewallet.vault

import expo.modules.bitcodewallet.WalletErrorCode
import expo.modules.bitcodewallet.WalletFailure
import expo.modules.bitcodewallet.withoutSecrets
import java.security.SecureRandom
import javax.crypto.AEADBadTagException
import javax.crypto.Cipher
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.withContext

internal enum class VaultState {
  NONE,
  /** The user has not confirmed three words yet. */
  UNCONFIRMED,
  READY,
  /** The file cannot be understood. It is left where it is. */
  DAMAGED,
  /** Android has destroyed the key, usually because the screen lock was removed. Only the words on paper help. */
  KEY_INVALIDATED
}

/** Keys that never leave Keystore. A missing or invalidated key is KEY_INVALIDATED, any other trouble is not. */
internal interface VaultKeys {
  fun create(alias: String): KeyPolicy
  fun sealingCipher(alias: String): Cipher
  fun openingCipher(alias: String, iv: ByteArray): Cipher
  /** False only when the key is lost for good. */
  fun isUsable(alias: String): Boolean
  fun delete(alias: String)
  fun aliases(): List<String>
}

/** The fingerprint, the face or the PIN. */
internal interface Unlocker {
  val hasScreenLock: Boolean
  /** Returns the cipher ready for one operation. */
  suspend fun unlock(policy: KeyPolicy, reason: UnlockReason, cipher: () -> Cipher): Cipher
  suspend fun confirm(reason: UnlockReason)
}

/**
 * The rules of the vault, without screens. Nothing here replaces or deletes a phrase, except [erase] and a
 * creation that fails before the user could rely on it.
 */
internal class SeedVault(
  private val storage: VaultStorage,
  private val keys: VaultKeys,
  private val random: SecureRandom
) {
  @Volatile private var hasReportedLostKey = false

  /** [probeKey] starts an operation on the key, so it is off while another one waits for the user. */
  fun state(probeKey: Boolean = true): VaultState = withoutSecrets {
    val file = try {
      VaultFile.decode(storage.read(VAULT) ?: return VaultState.NONE)
    } catch (e: WalletFailure) {
      if (e.code == WalletErrorCode.WALLET_DAMAGED) return VaultState.DAMAGED
      throw e
    }
    if (probeKey) {
      hasReportedLostKey = !keys.isUsable(aliasOf(file.id))
      if (hasReportedLostKey) return VaultState.KEY_INVALIDATED
    }
    val isConfirmed = storage.read(CONFIRMED)?.contentEquals(file.id) == true
    if (isConfirmed) VaultState.READY else VaultState.UNCONFIRMED
  }

  /** [onPhrase] prepares what depends on the phrase; if it fails nothing is kept. [keep] receives the open phrase. */
  suspend fun create(unlocker: Unlocker, onPhrase: (Phrase) -> Unit, keep: (Phrase) -> Unit) {
    val entropy = ByteArray(Bip39.ENTROPY_BYTES).also(random::nextBytes)
    try {
      store(entropy, isConfirmed = false, UnlockReason.CREATE, unlocker, onPhrase, keep)
    } finally {
      entropy.fill(0)
    }
  }

  suspend fun restore(typed: List<CharArray>, unlocker: Unlocker, onPhrase: (Phrase) -> Unit) {
    val entropy = Bip39.entropyOf(typed)
    try {
      store(entropy, isConfirmed = true, UnlockReason.RESTORE, unlocker, onPhrase, keep = Phrase::close)
    } finally {
      entropy.fill(0)
    }
  }

  /**
   * Puts the same phrase back under a new key, when Android has destroyed the old one. [verify] throws unless the
   * phrase belongs to the data on the phone. The old file stays until the new one takes its place, so an interruption
   * leaves the vault as it was. [onStored] runs as soon as the new file is in place.
   */
  suspend fun recover(typed: List<CharArray>, unlocker: Unlocker, verify: (Phrase) -> Unit, onStored: () -> Unit) = withoutSecrets {
    val lost = storedFile()
    val entropy = Bip39.entropyOf(typed)
    try {
      withContext(Dispatchers.IO) {
        requireLostKey(lost)
        Bip39.phraseOf(entropy).use(verify)
      }
      requireScreenLock(unlocker)
      replace(lost, entropy, unlocker, onStored)
    } finally {
      entropy.fill(0)
    }
  }

  /** [use] receives the open phrase and has to close it. */
  suspend fun <T> open(reason: UnlockReason, unlocker: Unlocker, use: (Phrase) -> T): T = withoutSecrets {
    val file = storedFile()
    val alias = aliasOf(file.id)
    if (!withContext(Dispatchers.IO) { keys.isUsable(alias) }) throw WalletFailure(WalletErrorCode.KEY_INVALIDATED)
    requireScreenLock(unlocker)
    val cipher = unlocker.unlock(file.policy, reason) { keys.openingCipher(alias, file.iv) }
    withContext(NonCancellable + Dispatchers.IO) { use(unseal(file, cipher)) }
  }

  fun markConfirmed() = storage.write(CONFIRMED, storedFile().id)

  /**
   * [alsoErase] deletes the rest of the wallet before the phrase, so a failure can be repeated with the phrase
   * still there. The key goes before the file: without it the file is already unreadable.
   *
   * Whoever erases a wallet because its key is lost may have no words on paper. If the key answers again, the
   * first attempt fails with STORAGE_FAILED and deletes nothing, so the app can show the real state.
   */
  suspend fun erase(unlocker: Unlocker, alsoErase: () -> Unit) = withoutSecrets {
    requireScreenLock(unlocker)
    if (hasReportedLostKey && withContext(Dispatchers.IO) { hasKeyReturned() }) {
      hasReportedLostKey = false
      throw WalletFailure(WalletErrorCode.STORAGE_FAILED, "the key works again")
    }
    unlocker.confirm(UnlockReason.ERASE)
    withContext(NonCancellable + Dispatchers.IO) {
      alsoErase()
      keys.aliases().forEach(keys::delete)
      storage.delete(VAULT)
      storage.delete(CONFIRMED)
    }
  }

  private suspend fun store(
    entropy: ByteArray,
    isConfirmed: Boolean,
    reason: UnlockReason,
    unlocker: Unlocker,
    onPhrase: (Phrase) -> Unit,
    keep: (Phrase) -> Unit
  ) = withoutSecrets {
    requireNoVault()
    requireScreenLock(unlocker)
    val id = ByteArray(VaultFile.ID_BYTES).also(random::nextBytes)
    val alias = aliasOf(id)
    var isStored = false
    try {
      val policy = withContext(Dispatchers.IO) {
        // There is no vault, so these are leftovers of an interrupted creation.
        keys.aliases().forEach(keys::delete)
        keys.create(alias)
      }
      val cipher = unlocker.unlock(policy, reason) { keys.sealingCipher(alias) }
      withContext(NonCancellable + Dispatchers.IO) {
        // The prompt can take minutes, so look again before writing.
        requireNoVault()
        storage.write(VAULT, seal(entropy, policy, id, cipher).encode())
        if (isConfirmed) storage.write(CONFIRMED, id)
        val phrase = Bip39.phraseOf(entropy)
        try {
          onPhrase(phrase)
        } catch (e: Throwable) {
          phrase.close()
          throw e
        }
        // From here a cancelled caller must not undo the creation.
        isStored = true
        keep(phrase)
      }
    } finally {
      if (!isStored) withContext(NonCancellable + Dispatchers.IO) { discard(id) }
    }
  }

  private suspend fun replace(lost: VaultFile, entropy: ByteArray, unlocker: Unlocker, onStored: () -> Unit) {
    val id = ByteArray(VaultFile.ID_BYTES).also(random::nextBytes)
    val alias = aliasOf(id)
    val lostAlias = aliasOf(lost.id)
    try {
      val policy = withContext(Dispatchers.IO) {
        // Left by an interrupted recovery. The lost key stays, in case it answers again.
        keys.aliases().filter { it != lostAlias }.forEach(keys::delete)
        keys.create(alias)
      }
      val cipher = unlocker.unlock(policy, UnlockReason.RESTORE) { keys.sealingCipher(alias) }
      withContext(NonCancellable + Dispatchers.IO) {
        if (!isStored(lost.id)) throw WalletFailure(WalletErrorCode.STORAGE_FAILED, "another vault")
        requireLostKey(lost)
        val sealed = seal(entropy, policy, id, cipher).encode()
        val confirmed = storage.read(CONFIRMED)
        // First the mark, which means nothing next to the old file: the new file changes everything in one step.
        storage.write(CONFIRMED, id)
        try {
          storage.write(VAULT, sealed)
        } catch (e: WalletFailure) {
          if (confirmed != null) runCatching { if (!isStored(id)) storage.write(CONFIRMED, confirmed) }
          throw e
        }
        hasReportedLostKey = false
        onStored()
        runCatching { keys.delete(lostAlias) }
      }
    } finally {
      // A file that is in place keeps its key, even when writing it reported a failure.
      withContext(NonCancellable + Dispatchers.IO) { runCatching { if (!isStored(id)) keys.delete(alias) } }
    }
  }

  private fun requireLostKey(file: VaultFile) {
    if (!keys.isUsable(aliasOf(file.id))) return
    hasReportedLostKey = false
    throw WalletFailure(WalletErrorCode.STORAGE_FAILED, "the key works again")
  }

  private fun isStored(id: ByteArray) = storage.read(VAULT)?.let { VaultFile.decode(it).id.contentEquals(id) } == true

  private fun seal(entropy: ByteArray, policy: KeyPolicy, id: ByteArray, cipher: Cipher): VaultFile {
    cipher.updateAAD(VaultFile.header(policy, id))
    val sealed = cipher.doFinal(entropy)
    check(cipher.iv.size == VaultFile.IV_BYTES && sealed.size == VaultFile.SEALED_BYTES)
    return VaultFile(policy, id, cipher.iv, sealed)
  }

  private fun unseal(file: VaultFile, cipher: Cipher): Phrase {
    val entropy = try {
      cipher.updateAAD(VaultFile.header(file.policy, file.id))
      cipher.doFinal(file.sealed)
    } catch (e: AEADBadTagException) {
      throw WalletFailure(WalletErrorCode.WALLET_DAMAGED, "authentication tag")
    }
    return try { Bip39.phraseOf(entropy) } finally { entropy.fill(0) }
  }

  private fun hasKeyReturned(): Boolean {
    val bytes = storage.read(VAULT) ?: return false
    return keys.isUsable(aliasOf(VaultFile.decode(bytes).id))
  }

  private fun storedFile() = VaultFile.decode(storage.read(VAULT) ?: throw WalletFailure(WalletErrorCode.NO_WALLET))

  /**
   * The file goes before the key, and a file that stays keeps its key: the opposite would look like a lost key of a
   * phrase nobody has seen. A key without a file is removed by the next creation. The files of another vault stay.
   */
  private fun discard(id: ByteArray) {
    runCatching {
      if (storage.read(CONFIRMED)?.contentEquals(id) == true) storage.delete(CONFIRMED)
      if (isStored(id)) storage.delete(VAULT)
      keys.delete(aliasOf(id))
    }
  }

  private fun requireNoVault() {
    if (storage.read(VAULT) != null) throw WalletFailure(WalletErrorCode.WALLET_EXISTS)
  }

  private fun requireScreenLock(unlocker: Unlocker) {
    if (!unlocker.hasScreenLock) throw WalletFailure(WalletErrorCode.SCREEN_LOCK_REQUIRED)
  }

  private inline fun <T> withoutSecrets(block: () -> T): T = try { block() } catch (e: Throwable) { throw e.withoutSecrets() }

  private fun aliasOf(id: ByteArray) = KEY_PREFIX + id.joinToString("") { "%02x".format(it) }

  companion object {
    const val KEY_PREFIX = "bitcode-wallet-"
    const val VAULT = "vault.bin"
    const val CONFIRMED = "confirmed.bin"
  }
}
