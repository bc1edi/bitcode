package expo.modules.bitcodewallet.vault

import expo.modules.bitcodewallet.WalletErrorCode
import expo.modules.bitcodewallet.WalletFailure
import java.io.File
import java.security.SecureRandom
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.async
import kotlinx.coroutines.cancelAndJoin
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.yield
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

private class FakeKeys : VaultKeys {
  val stored = mutableMapOf<String, SecretKey>()
  val invalidated = mutableSetOf<String>()
  var isKeystoreDown = false

  override fun create(alias: String): KeyPolicy {
    stored[alias] = KeyGenerator.getInstance("AES").apply { init(256) }.generateKey()
    return KeyPolicy.EVERY_USE
  }
  override fun sealingCipher(alias: String) = cipher { init(Cipher.ENCRYPT_MODE, key(alias)) }
  override fun openingCipher(alias: String, iv: ByteArray) = cipher { init(Cipher.DECRYPT_MODE, key(alias), GCMParameterSpec(128, iv)) }
  override fun isUsable(alias: String): Boolean {
    if (isKeystoreDown) throw IllegalStateException("Keystore is down")
    return alias in stored && alias !in invalidated
  }
  override fun delete(alias: String) { stored.remove(alias) }
  override fun aliases() = stored.keys.toList()

  private fun key(alias: String) =
    stored[alias]?.takeIf { alias !in invalidated } ?: throw WalletFailure(WalletErrorCode.KEY_INVALIDATED)
  private fun cipher(init: Cipher.() -> Unit) = Cipher.getInstance("AES/GCM/NoPadding").apply(init)
}

private class FakeUnlocker : Unlocker {
  override var hasScreenLock = true
  var failure: WalletFailure? = null
  var waitFor: CompletableDeferred<Unit>? = null
  val asked = mutableListOf<UnlockReason>()

  override suspend fun unlock(policy: KeyPolicy, reason: UnlockReason, cipher: () -> Cipher): Cipher {
    confirm(reason)
    return cipher()
  }
  override suspend fun confirm(reason: UnlockReason) {
    asked += reason
    waitFor?.await()
    failure?.let { throw it }
  }
}

private const val PHRASE = "legal winner thank year wave sausage worth useful legal winner thank yellow"

class SeedVaultTest {
  @get:Rule val folder = TemporaryFolder()
  private val directory by lazy { File(folder.root, "wallet") }
  private val vaultFile by lazy { File(directory, "vault.bin") }
  private val keys = FakeKeys()
  private val unlocker = FakeUnlocker()
  private val vault by lazy { newVault() }

  private fun newVault() = SeedVault(VaultStorage(directory) {}, keys, SecureRandom())

  @Test fun `a new wallet is unconfirmed until the three words`() = runBlocking {
    assertEquals(VaultState.NONE, vault.state())
    create()
    assertEquals(VaultState.UNCONFIRMED, vault.state())
    vault.markConfirmed()
    assertEquals(VaultState.READY, vault.state())
    assertEquals(listOf(UnlockReason.CREATE), unlocker.asked)
  }

  @Test fun `the phrase opens again after a restart`() = runBlocking {
    val created = create()
    assertEquals(12, created.split(' ').size)
    assertEquals(created, read(newVault()))
    assertEquals(VaultState.UNCONFIRMED, newVault().state())
  }

  @Test fun `two wallets have different phrases`() = runBlocking {
    val first = create()
    vault.erase(unlocker) {}
    assertNotEquals(first, create())
  }

  @Test fun `a restored phrase is the typed one and is already confirmed`() = runBlocking {
    var given = ""
    vault.restore(wordsOf(PHRASE), unlocker) { phrase -> given = phrase.useAsString { it } }
    assertEquals(PHRASE, given)
    assertEquals(PHRASE, read(vault))
    assertEquals(VaultState.READY, vault.state())
  }

  @Test fun `an invalid phrase does not ask for the PIN`() = runBlocking {
    fails(WalletErrorCode.PHRASE_INVALID) { vault.restore(wordsOf(PHRASE.replace("yellow", "year")), unlocker) {} }
    assertTrue(unlocker.asked.isEmpty())
    nothingIsLeft()
  }

  @Test fun `the files hold neither the words nor the entropy`() = runBlocking {
    vault.restore(wordsOf(PHRASE), unlocker) {}
    val entropy = ByteArray(16) { 0x7f }
    directory.listFiles().orEmpty().forEach { file ->
      val content = file.readBytes()
      assertFalse(String(content, Charsets.ISO_8859_1).contains("legal"))
      assertFalse(content.toList().windowed(16).contains(entropy.toList()))
    }
  }

  @Test fun `an existing wallet is never replaced`() = runBlocking {
    create()
    val before = vaultFile.readBytes()
    fails(WalletErrorCode.WALLET_EXISTS) { create() }
    fails(WalletErrorCode.WALLET_EXISTS) { vault.restore(wordsOf(PHRASE), unlocker) {} }
    vaultFile.writeBytes(byteArrayOf(1, 2, 3))
    fails(WalletErrorCode.WALLET_EXISTS) { create() }
    assertArrayEquals(byteArrayOf(1, 2, 3), vaultFile.readBytes())
    assertEquals(66, before.size)
    assertEquals(1, keys.stored.size)
  }

  @Test fun `without a screen lock nothing is created, opened or erased`() = runBlocking {
    unlocker.hasScreenLock = false
    fails(WalletErrorCode.SCREEN_LOCK_REQUIRED) { create() }
    nothingIsLeft()
    unlocker.hasScreenLock = true
    val phrase = create()
    unlocker.hasScreenLock = false
    fails(WalletErrorCode.SCREEN_LOCK_REQUIRED) { read(vault) }
    fails(WalletErrorCode.SCREEN_LOCK_REQUIRED) { vault.erase(unlocker) {} }
    unlocker.hasScreenLock = true
    assertEquals(phrase, read(vault))
  }

  @Test fun `a refused prompt leaves no trace of a new wallet and keeps an old one`() = runBlocking {
    unlocker.failure = WalletFailure(WalletErrorCode.AUTH_CANCELLED)
    fails(WalletErrorCode.AUTH_CANCELLED) { create() }
    nothingIsLeft()
    unlocker.failure = null
    val phrase = create()
    unlocker.failure = WalletFailure(WalletErrorCode.AUTH_CANCELLED)
    fails(WalletErrorCode.AUTH_CANCELLED) { read(vault) }
    fails(WalletErrorCode.AUTH_CANCELLED) { vault.erase(unlocker) { fail("erased without the PIN") } }
    unlocker.failure = null
    assertEquals(phrase, read(vault))
  }

  @Test fun `a creation cancelled during the prompt leaves nothing`() = runBlocking {
    unlocker.waitFor = CompletableDeferred()
    val creation = async { create() }
    while (unlocker.asked.isEmpty()) yield()
    creation.cancelAndJoin()
    nothingIsLeft()
  }

  @Test fun `if the engine fails the new wallet is not kept`() = runBlocking {
    fails(WalletErrorCode.SERVER_UNREACHABLE) {
      vault.create(unlocker, { throw WalletFailure(WalletErrorCode.SERVER_UNREACHABLE) }) { fail("the phrase must not be shown") }
    }
    nothingIsLeft()
    assertEquals(VaultState.NONE, vault.state())
  }

  @Test fun `an undone creation whose file stays keeps the key`() = runBlocking {
    fails(WalletErrorCode.SERVER_UNREACHABLE) {
      vault.create(unlocker, { directory.setWritable(false); throw WalletFailure(WalletErrorCode.SERVER_UNREACHABLE) }) {}
    }
    directory.setWritable(true)
    assertEquals(VaultState.UNCONFIRMED, vault.state())
  }

  @Test fun `a vault that appears during the prompt is not replaced`() = runBlocking {
    val other = VaultFile(KeyPolicy.EVERY_USE, ByteArray(16) { 1 }, ByteArray(12), ByteArray(32)).encode()
    unlocker.waitFor = CompletableDeferred()
    val creation = async { runCatching { create() }.exceptionOrNull() as WalletFailure }
    while (unlocker.asked.isEmpty()) yield()
    directory.mkdirs()
    vaultFile.writeBytes(other)
    unlocker.waitFor?.complete(Unit)
    assertEquals(WalletErrorCode.WALLET_EXISTS, creation.await().code)
    assertArrayEquals(other, vaultFile.readBytes())
  }

  @Test fun `undoing a creation leaves the files of another vault`() = runBlocking {
    val other = VaultFile(KeyPolicy.EVERY_USE, ByteArray(16) { 1 }, ByteArray(12), ByteArray(32))
    fails(WalletErrorCode.INTERNAL) {
      vault.create(unlocker, {
        vaultFile.writeBytes(other.encode())
        File(directory, "confirmed.bin").writeBytes(other.id)
        throw IllegalStateException()
      }) {}
    }
    assertArrayEquals(other.encode(), vaultFile.readBytes())
    assertArrayEquals(other.id, File(directory, "confirmed.bin").readBytes())
    assertTrue(keys.stored.isEmpty())
  }

  @Test fun `the phrase is blanked after use, also when the block fails`() = runBlocking {
    create()
    lateinit var used: Phrase
    val failure = fails(WalletErrorCode.INTERNAL) {
      vault.open(UnlockReason.SIGN, unlocker) { phrase ->
        phrase.use { used = it; throw IllegalArgumentException("bad phrase: ${it.useAsString { text -> text }}") }
      }
    }
    assertEquals("IllegalArgumentException", failure.detail)
    assertTrue(runCatching { used.copyWord(0) }.isFailure)
  }

  @Test fun `an invalidated or missing key is named and the file stays`() = runBlocking {
    create()
    val before = vaultFile.readBytes()
    keys.invalidated += keys.aliases()
    assertEquals(VaultState.KEY_INVALIDATED, vault.state())
    fails(WalletErrorCode.KEY_INVALIDATED) { read(vault) }
    keys.stored.clear()
    assertEquals(VaultState.KEY_INVALIDATED, vault.state())
    fails(WalletErrorCode.KEY_INVALIDATED) { read(vault) }
    fails(WalletErrorCode.WALLET_EXISTS) { create() }
    assertArrayEquals(before, vaultFile.readBytes())
  }

  @Test fun `a Keystore that does not answer is not a lost key`() = runBlocking {
    val phrase = create()
    keys.isKeystoreDown = true
    fails(WalletErrorCode.INTERNAL) { vault.state() }
    fails(WalletErrorCode.INTERNAL) { read(vault) }
    keys.isKeystoreDown = false
    assertEquals(phrase, read(vault))
  }

  @Test fun `every changed byte is noticed`() = runBlocking {
    create()
    val good = vaultFile.readBytes()
    for (index in good.indices) {
      vaultFile.writeBytes(good.copyOf().also { it[index] = (it[index].toInt() xor 1).toByte() })
      val code = runCatching { read(vault) }.exceptionOrNull().let { (it as? WalletFailure)?.code }
      // Another vault id means another key, which does not exist.
      val expected = if (index in 6 until 22) WalletErrorCode.KEY_INVALIDATED else WalletErrorCode.WALLET_DAMAGED
      assertEquals("byte $index", expected, code)
    }
  }

  @Test fun `the confirmation belongs to one wallet`() = runBlocking {
    create()
    vault.markConfirmed()
    val old = File(directory, "confirmed.bin").readBytes()
    vault.erase(unlocker) {}
    create()
    File(directory, "confirmed.bin").writeBytes(old)
    assertEquals(VaultState.UNCONFIRMED, vault.state())
  }

  @Test fun `erasing deletes the engine data first, then the key and the files`() = runBlocking {
    create()
    fails(WalletErrorCode.STORAGE_FAILED) { vault.erase(unlocker) { throw WalletFailure(WalletErrorCode.STORAGE_FAILED) } }
    assertEquals(VaultState.UNCONFIRMED, vault.state())
    vault.erase(unlocker) { assertTrue(vaultFile.exists()) }
    nothingIsLeft()
    fails(WalletErrorCode.NO_WALLET) { read(vault) }
    fails(WalletErrorCode.NO_WALLET) { vault.markConfirmed() }
    vault.erase(unlocker) {}
  }

  @Test fun `a wallet with a lost key can be erased`() = runBlocking {
    create()
    keys.stored.clear()
    vault.erase(unlocker) {}
    assertEquals(VaultState.NONE, vault.state())
  }

  @Test fun `a key that returns stops the erasure asked because it was lost`() = runBlocking {
    val phrase = create()
    keys.invalidated += keys.aliases()
    assertEquals(VaultState.KEY_INVALIDATED, vault.state())
    keys.invalidated.clear()
    fails(WalletErrorCode.STORAGE_FAILED) { vault.erase(unlocker) { fail("the key still opens the phrase") } }
    assertEquals(phrase, read(vault))
    vault.erase(unlocker) {}
    nothingIsLeft()
  }

  @Test fun `a second operation is refused while one runs`() = runBlocking {
    val operations = OneAtATime()
    val gate = CompletableDeferred<Unit>()
    val first = async { operations.run { gate.await() } }
    yield()
    assertTrue(operations.isBusy)
    fails(WalletErrorCode.WALLET_BUSY) { operations.run {} }
    gate.complete(Unit)
    first.await()
    assertEquals("free", operations.run { "free" })
  }

  @Test fun `the answers of the system prompt have a precise meaning`() {
    val codes = mapOf(
      3 to WalletErrorCode.AUTH_CANCELLED, 5 to WalletErrorCode.AUTH_CANCELLED, 7 to WalletErrorCode.AUTH_CANCELLED,
      9 to WalletErrorCode.AUTH_CANCELLED, 10 to WalletErrorCode.AUTH_CANCELLED,
      14 to WalletErrorCode.SCREEN_LOCK_REQUIRED, 1 to WalletErrorCode.INTERNAL
    )
    codes.forEach { (number, code) -> assertEquals(code, failureOfPrompt(number).code) }
  }

  private suspend fun loseKey(): ByteArray {
    vault.restore(wordsOf(PHRASE), unlocker) {}
    keys.invalidated += keys.stored.keys
    assertEquals(VaultState.KEY_INVALIDATED, vault.state())
    return vaultFile.readBytes()
  }

  private suspend fun recover(phrase: String = PHRASE, onStored: () -> Unit = {}) = vault.recover(wordsOf(phrase), unlocker, { typed ->
    if (typed.useAsString { it } != PHRASE) throw WalletFailure(WalletErrorCode.PHRASE_INVALID)
  }, onStored)

  private fun nothingHasChanged(before: ByteArray) {
    assertArrayEquals(before, vaultFile.readBytes())
    assertEquals(VaultState.KEY_INVALIDATED, vault.state())
    assertEquals(1, keys.stored.size)
  }

  @Test fun `the same phrase gets a new key and stays confirmed`() = runBlocking {
    loseKey()
    var isStored = false
    recover { isStored = true }
    assertTrue(isStored)
    assertEquals(VaultState.READY, newVault().state())
    assertEquals(PHRASE, read(newVault()))
    assertEquals(1, keys.stored.size)
  }

  @Test fun `a wrong phrase, a refused prompt or a full disk leave the lost key as it was`() = runBlocking {
    val before = loseKey()
    unlocker.asked.clear()
    fails(WalletErrorCode.PHRASE_INVALID) { recover("zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo wrong") }
    assertTrue(unlocker.asked.isEmpty())
    nothingHasChanged(before)
    unlocker.failure = WalletFailure(WalletErrorCode.AUTH_CANCELLED)
    fails(WalletErrorCode.AUTH_CANCELLED) { recover() }
    nothingHasChanged(before)
    unlocker.failure = null
    File(directory, "vault.bin.tmp").mkdirs()
    fails(WalletErrorCode.STORAGE_FAILED) { recover() }
    File(directory, "vault.bin.tmp").delete()
    nothingHasChanged(before)
    recover()
    assertEquals(VaultState.READY, vault.state())
  }

  @Test fun `leftovers of an interrupted recovery do no harm`() = runBlocking {
    val before = loseKey()
    keys.create(SeedVault.KEY_PREFIX + "leftover")
    File(directory, "confirmed.bin").writeBytes(ByteArray(16) { 9 })
    assertArrayEquals(before, vaultFile.readBytes())
    assertEquals(VaultState.KEY_INVALIDATED, newVault().state())
    recover()
    assertEquals(VaultState.READY, newVault().state())
    assertEquals(1, keys.stored.size)
  }

  @Test fun `a key that answers again is not replaced`() = runBlocking {
    val before = loseKey()
    keys.invalidated.clear()
    fails(WalletErrorCode.STORAGE_FAILED) { recover() }
    assertArrayEquals(before, vaultFile.readBytes())
    assertEquals(PHRASE, read(vault))
  }

  private suspend fun create(): String {
    var shown = ""
    vault.create(unlocker, {}) { phrase -> shown = phrase.use { it.useAsString { text -> text } } }
    return shown
  }

  private suspend fun read(from: SeedVault): String =
    from.open(UnlockReason.SHOW, unlocker) { phrase -> phrase.use { it.useAsString { text -> text } } }

  private fun nothingIsLeft() {
    assertTrue(directory.listFiles().orEmpty().isEmpty())
    assertTrue(keys.stored.isEmpty())
  }

  private suspend fun fails(code: WalletErrorCode, block: suspend () -> Unit): WalletFailure {
    try {
      block()
    } catch (e: WalletFailure) {
      assertEquals(code, e.code)
      return e
    }
    throw AssertionError("expected $code")
  }
}
