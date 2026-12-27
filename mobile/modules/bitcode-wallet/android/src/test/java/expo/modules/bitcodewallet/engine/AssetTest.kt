package expo.modules.bitcodewallet.engine

import expo.modules.bitcodewallet.WalletErrorCode
import expo.modules.bitcodewallet.WalletFailure
import java.io.File
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class AssetTest {
  private fun owner(origin: Origin = Origin.CREATED) = Phone(origin).apply {
    library.tokens = 5_000_000uL
    library.colored = 11_000uL
    library.coins = listOf(ColoredCoin("a", 1_000uL, true))
    refresh()
  }

  private fun Phone.prepareToken(amount: String = "1000000") = prepare(amount, TOKEN, "rgb:invoice")

  @Test fun `a blinded and a witness payment show their sats`() {
    val phone = owner()
    assertEquals(0uL, phone.prepareToken().costs.carrier)
    phone.library.invoice = phone.library.invoice.copy(recipientId = WITNESS, assetId = null)
    val review = phone.prepareToken()
    assertEquals(Costs(284uL, 1_000uL, 50_000uL), review.costs)
    assertTrue(phone.confirm(review.id).isSent)
  }

  @Test fun `an invoice that differs from the request is refused`() {
    val phone = owner()
    val good = phone.library.invoice
    val wrong = listOf(
      good.copy(assetId = NAMESAKE) to WalletErrorCode.ASSET_MISMATCH,
      good.copy(amount = 5uL) to WalletErrorCode.REVIEW_MISMATCH,
      good.copy(isOurNetwork = false) to WalletErrorCode.WRONG_NETWORK,
      good.copy(isFungible = false) to WalletErrorCode.DESTINATION_INVALID,
      good.copy(endpoints = listOf("rpc://proxy.example")) to WalletErrorCode.SERVER_NOT_HTTPS,
      good.copy(expiresAt = phone.time / 1000 + 700) to WalletErrorCode.REQUEST_EXPIRED
    )
    for ((invoice, code) in wrong) {
      phone.library.invoice = invoice
      assertFails(code) { phone.prepareToken() }
    }
    assertTrue(phone.library.held.isEmpty())
  }

  @Test fun `asset data that differs from the request is refused`() {
    val phone = owner()
    val lies = listOf<(AssetMove) -> List<AssetMove>>(
      { listOf(it.copy(assetId = NAMESAKE)) },
      { listOf(it.copy(isTransfer = false)) },
      { move -> listOf(move.copy(outputs = listOf(move.outputs[0].copy(amount = 1uL), move.outputs[1]))) },
      { move -> listOf(move.copy(outputs = listOf(move.outputs[0].copy(recipientId = "tb:utxob:thief"), move.outputs[1]))) },
      { move -> listOf(move.copy(outputs = move.outputs.take(1))) },
      { move -> listOf(move.copy(outputs = move.outputs.map { it.copy(isOurs = false) })) },
      { move -> listOf(move, AssetMove(NAMESAKE, true, listOf(5uL), listOf(AssetOutput(5uL, null, "tb:utxob:thief", false)))) }
    )
    for (lie in lies) {
      phone.library.changeMoves = { lie(it.single()) }
      assertFails(WalletErrorCode.REVIEW_MISMATCH) { phone.prepareToken() }
    }
    assertTrue(phone.library.held.isEmpty())
  }

  @Test fun `an asset is known by its id only and keeps its name when the list changes`() {
    val phone = owner()
    assertEquals(AssetInfo.KALEIDOSWAP_TEST, phone.view().balances[1].asset.source)
    phone.listed = emptyList()
    phone.refresh()
    assertEquals(AssetInfo.KALEIDOSWAP_TEST, phone.view().balances[1].asset.source)

    val stranger = Phone().apply { library.tokenId = NAMESAKE; library.tokens = 5uL; refresh() }
    assertEquals(AssetInfo.UNKNOWN, stranger.view().balances[1].asset.source)
  }

  @Test fun `a token still to be verified shows what its issuer declares and can be sent`() {
    val phone = owner().apply {
      library.tokenId = NAMESAKE
      library.invoice = library.invoice.copy(assetId = NAMESAKE)
      refresh()
    }
    val review = phone.prepare("1", NAMESAKE, "rgb:invoice")
    assertEquals(AssetInfo(NAMESAKE, "USDT", "Tether USD", 6, AssetInfo.UNKNOWN, 9_000_000uL, 1_798_300_000_000), review.asset)
    assertEquals("9000000", review.toMap().let { it["asset"] as Map<*, *> }["issued"])
    assertTrue(phone.confirm(review.id).isSent)
  }

  @Test fun `a request is blinded only when another reserve stays free`() {
    val reserve = ColoredCoin("reserve", 10_000uL, false)
    val phone = owner()
    fun isBlinded(vararg coins: ColoredCoin): Boolean {
      phone.library.coins = coins.toList()
      val target = runBlocking { phone.core.receive(TOKEN, "1") }
      assertEquals(target.payerAddsSats, target.text.endsWith("wvout"))
      return !target.payerAddsSats
    }
    assertTrue(isBlinded(reserve, reserve))
    assertFalse(isBlinded())
    assertFalse(isBlinded(reserve))
    assertFalse(isBlinded(reserve, reserve.copy(hasAssets = true)))
    assertFalse(isBlinded(reserve, reserve.copy(isPromised = true)))
    assertFalse(isBlinded(reserve, reserve.copy(sats = 1_000uL)))

    phone.library.transfers = listOf(LedgerTransfer(1, 1, TOKEN, false, 4uL, TransferState.WAITING, "leaving", 3))
    assertFalse(isBlinded(reserve, reserve))
    phone.library.transfers = emptyList()
    phone.library.isBlindRefused = true
    assertFalse(isBlinded(reserve, reserve))
    assertFalse(runBlocking { phone.core.receive(BITCOIN, null) }.payerAddsSats)
  }

  @Test fun `a token issued again under a new contract stays known, sendable and receivable`() {
    val phone = Phone().apply {
      listed = listOf(tokenInfo.copy(id = NAMESAKE))
      library.tokenId = NAMESAKE
      library.tokens = 5_000_000uL
      library.colored = 11_000uL
      library.coins = listOf(ColoredCoin("a", 1_000uL, true))
      library.invoice = library.invoice.copy(assetId = null)
      refresh()
    }
    phone.listed = listOf(tokenInfo)
    phone.refresh()
    phone.restart()
    assertEquals(AssetInfo.KALEIDOSWAP_TEST, phone.view().balances[1].asset.source)
    assertTrue(phone.confirm(phone.prepare("1", NAMESAKE, "rgb:invoice").id).isSent)
    phone.library.tokens = 0uL
    assertEquals(NAMESAKE, runBlocking { phone.core.receive(NAMESAKE, "1") }.assetId)
    assertFails(WalletErrorCode.ASSET_UNKNOWN) { runBlocking { phone.core.receive(NAMESAKE.replace("cSK9", "cSK8"), "1") } }
  }

  @Test fun `an asset needs sats of its own, approved with their cost`() {
    val phone = owner()
    phone.library.colored = 0uL
    assertFails(WalletErrorCode.INSUFFICIENT_SATS) { phone.prepareToken() }
    val reserve = runBlocking { phone.core.prepareReserve(FeeRate.NORMAL) }
    assertEquals(WalletCore.RESERVE_SATS, reserve.reservedSats)
    assertEquals(284uL, reserve.costs.fee)
    assertTrue(phone.confirm(reserve.id).isSent)
    // Before the chain shows it, and after.
    assertEquals(MovementKind.RESERVE, phone.view().movements.single().kind)
    phone.library.transactions = listOf(LedgerTransaction(txidOf(1), TransactionKind.RESERVE, 1uL, 285uL, 284uL, 1))
    phone.refresh()
    assertEquals("reserve", phone.view().movements.single().toMap()["kind"])
  }

  @Test fun `after a restore with the phrase the coins that may carry assets stay out of asset operations`() {
    val phone = Phone(Origin.PHRASE).apply { library.coins = listOf(ColoredCoin("old", 1_000uL, false)); library.colored = 1_000uL }
    phone.refresh()
    assertTrue(phone.core.status().isMissingAssets)
    assertEquals(1_000uL, phone.view().balances[0].reserved)
    assertFails(WalletErrorCode.BACKUP_OUTDATED) { runBlocking { phone.core.receive(TOKEN, "1") } }
    assertFails(WalletErrorCode.BACKUP_OUTDATED) { runBlocking { phone.core.prepareReserve(FeeRate.SLOW) } }
    assertTrue(phone.confirm(phone.prepare().id).isSent)

    phone.library.coins = listOf(ColoredCoin("reserve", 10_000uL, false))
    phone.library.transactions = listOf(LedgerTransaction("reserve", TransactionKind.RESERVE, 0uL, 0uL, 1uL, null))
    phone.refresh()
    assertFalse(phone.core.status().isMissingAssets)
  }

  @Test fun `the chosen servers survive the end of the phone while the wallet is created`() {
    val phone = Phone()
    val own = WalletServers("own", "https://mine.example", "rpcs://mine.example/json-rpc")
    runBlocking { phone.core.chooseServers(own) }
    phone.root.resolve("state.json").delete()
    phone.restart()
    assertFalse(phone.core.hasData())
    phone.core.startAgain("phrase", publicServers)
    assertEquals(own, phone.core.status().servers)

    phone.root.resolve("state.json").delete()
    phone.restart()
    phone.core.startAgain("phrase", publicServers)
    assertEquals(publicServers, phone.core.status().servers)
  }

  @Test fun `an old copy is not used and not overwritten`() {
    val phone = Phone(Origin.COPY)
    phone.library.connectFailure = WalletFailure(WalletErrorCode.BACKUP_OUTDATED)
    assertFails(WalletErrorCode.BACKUP_OUTDATED) { runBlocking { phone.core.verifyImported() } }
    assertTrue(phone.core.status().isBlocked)
    phone.restart()
    assertFails(WalletErrorCode.BACKUP_OUTDATED) { phone.view() }
    assertFails(WalletErrorCode.BACKUP_OUTDATED) { phone.prepare() }
    phone.library.connectFailure = null
    phone.refresh()
    assertFalse(phone.core.status().isBlocked)
    phone.restart()
  }

  @Test fun `a network that contradicts the data blocks the wallet until a refresh agrees again`() {
    val phone = owner(Origin.CREATED)
    val seen = phone.view()
    phone.restart()
    phone.view()
    phone.library.connectFailure = WalletFailure(WalletErrorCode.BACKUP_OUTDATED)
    assertFails(WalletErrorCode.BACKUP_OUTDATED) { phone.refresh() }
    assertTrue(phone.core.status().isBlocked)
    assertEquals(seen, phone.view())

    phone.library.connectFailure = null
    assertFails(WalletErrorCode.BACKUP_OUTDATED) { phone.prepare() }
    assertFails(WalletErrorCode.BACKUP_OUTDATED) { runBlocking { phone.core.receive(BITCOIN, null) } }
    assertFails(WalletErrorCode.BACKUP_OUTDATED) { runBlocking { phone.core.prepareReserve(FeeRate.SLOW) } }
    assertFails(WalletErrorCode.BACKUP_OUTDATED) { phone.exportCopy() }
    assertFails(WalletErrorCode.BACKUP_OUTDATED) { phone.retry("any") { throw AssertionError("asked") } }
    phone.restart()
    val data = phone.root.walkTopDown().toSet()
    val other = publicServers.copy(esploraUrl = "https://other.example")
    runBlocking { phone.core.setServers(other) }
    assertEquals(data, phone.root.walkTopDown().toSet())
    assertTrue(phone.core.status().isBlocked)
    phone.refresh()
    assertFalse(phone.core.status().isBlocked)
    assertEquals(other, phone.core.status().servers)
    assertEquals(seen, phone.view())
  }

  @Test fun `a wrong password or a damaged copy leaves nothing behind`() {
    val phone = Phone()
    val before = phone.root.list()!!.toSet()
    for (code in listOf(WalletErrorCode.BACKUP_PASSWORD_WRONG, WalletErrorCode.BACKUP_INVALID)) {
      phone.library.copyFailure = WalletFailure(code)
      assertFails(code) { runBlocking { phone.core.unpack(File("copy"), "no") } }
    }
    assertEquals(before, phone.root.list()!!.toSet())
  }

  @Test fun `a copy opens only with its own phrase`() {
    val phone = Phone()
    val copy = runBlocking { phone.core.unpack(File("copy"), "password") }
    assertFails(WalletErrorCode.PHRASE_INVALID) { phone.core.startFrom(copy, "other", publicServers) }
    phone.core.startFrom(copy, "phrase", publicServers)
    phone.core.discard(copy)
    assertTrue(phone.root.resolve(copy.folder).isDirectory)
  }

  @Test fun `a copy counts only once saved, and gets old when the assets move`() {
    val phone = owner()
    assertTrue(phone.core.status().backup.isOutdated)
    val made = runBlocking { phone.core.makeCopy(phone.root.resolve("temporary"), "password") }
    assertNull(phone.core.status().backup.madeAt)
    assertEquals(BackupState(phone.time, false), runBlocking { phone.core.copySaved(made) })
    phone.library.transfers = listOf(LedgerTransfer(1, 1, null, true, 0uL, TransferState.WAITING, null, 0))
    phone.refresh()
    assertTrue(phone.core.status().backup.isOutdated)
    // The assets moved while the user was choosing the file.
    assertTrue(runBlocking { phone.core.copySaved(made) }.isOutdated)
    assertFalse(phone.exportCopy().isOutdated)
  }

  @Test fun `the history joins chain, transfers and doubts`() {
    val phone = owner()
    phone.library.transactions = listOf(
      LedgerTransaction("in", TransactionKind.INCOMING, 700uL, 0uL, 9uL, null),
      LedgerTransaction("carrier", TransactionKind.ASSET, 1_000uL, 0uL, 9uL, 5)
    )
    phone.library.transfers = listOf(
      LedgerTransfer(1, 1, TOKEN, true, 0uL, TransferState.WAITING, null, 1),
      LedgerTransfer(2, 2, TOKEN, true, 9uL, TransferState.SETTLED, "carrier", 2),
      LedgerTransfer(3, 3, TOKEN, false, 4uL, TransferState.PREPARED, "draft", 3)
    )
    phone.refresh()
    assertEquals(listOf("in", "transfer-2"), phone.view().movements.map { it.id })
    assertEquals(setOf(MovementKind.PAYMENT), phone.view().movements.map { it.kind }.toSet())
    assertEquals(700uL, phone.view().balances[0].incoming)
    assertEquals(99_300uL, phone.view().balances[0].spendable)
  }

  @Test fun `after a lost key the same phrase finds everything as it was`() {
    val phone = owner(Origin.CREATED)
    val before = phone.core.status()
    phone.restart()
    runBlocking { phone.core.whileRecovering { verify -> verify("phrase") } }
    assertFails(WalletErrorCode.PHRASE_INVALID) { runBlocking { phone.core.whileRecovering { verify -> verify("other") } } }
    assertEquals(5_000_000uL, phone.view().balances[1].spendable)
    assertEquals(before, phone.core.status())
  }

  @Test fun `missing or damaged data stops a recovery before the phrase and is not replaced`() {
    fun assertStops(phone: Phone) {
      val before = phone.root.walkTopDown().toSet()
      assertFails(WalletErrorCode.WALLET_DAMAGED) { runBlocking { phone.core.whileRecovering { throw AssertionError("asked") } } }
      assertEquals(before, phone.root.walkTopDown().toSet())
    }
    val lost = owner().apply { restart(); root.walkTopDown().first { it.name == "aaaaaaaa" }.delete() }
    assertStops(lost)
    assertFails(WalletErrorCode.WALLET_DAMAGED) { lost.view() }
    assertStops(owner().apply { restart(); root.resolve("state.json").writeText("{") })
    assertStops(owner().apply { restart(); root.resolve("state.json").delete() })
  }

  @Test fun `damaged engine data is reported and kept`() {
    val phone = Phone()
    phone.root.resolve("state.json").writeText("{broken")
    phone.restart()
    assertFails(WalletErrorCode.WALLET_DAMAGED) { phone.view() }
    assertEquals("{broken", phone.root.resolve("state.json").readText())
  }
}
