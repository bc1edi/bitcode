package expo.modules.bitcodewallet.engine

import expo.modules.bitcodewallet.WalletErrorCode
import expo.modules.bitcodewallet.vault.VaultStorage
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

private const val OLD_USDT = "rgb:lX~ToKsO-Iup7dJ5-UM794sA-9WD21ge-VHYzBGb-E9PA_h0"

class TokenCatalogTest {
  @get:Rule val folder = TemporaryFolder()
  private val gold = AssetInfo(NAMESAKE, "XAUT", "Tether Gold", 9, AssetInfo.UNKNOWN)
  private var list: List<AssetInfo>? = null
  private var downloads = 0
  private val catalog get() = TokenCatalog(VaultStorage(folder.root) {}, {
    downloads += 1
    list ?: fail(WalletErrorCode.SERVER_UNREACHABLE)
  })

  @Test fun `without a server or a saved list the current USDT is offered`() {
    assertEquals(listOf(tokenInfo), catalog.receivable())
    assertEquals("USDT", catalog.find(OLD_USDT)?.ticker)
    assertEquals(6, catalog.find(OLD_USDT)?.precision)
    assertNull(catalog.find(NAMESAKE))
  }

  @Test fun `the saved list answers without the network, USDT first`() {
    list = listOf(gold, tokenInfo)
    assertEquals(listOf(tokenInfo, gold), catalog.receivable())
    list = null
    assertEquals(listOf(tokenInfo, gold), catalog.receivable())
    assertEquals(1, downloads)
  }

  @Test fun `a contract that leaves the list stays known but is no longer offered`() {
    list = listOf(tokenInfo, gold)
    catalog.refresh()
    list = listOf(tokenInfo)
    catalog.refresh()
    assertEquals(gold, catalog.find(NAMESAKE))
    assertEquals(listOf(tokenInfo), catalog.receivable())
    list = null
    assertFails(WalletErrorCode.SERVER_UNREACHABLE) { catalog.refresh() }
    assertEquals(gold, catalog.find(NAMESAKE))
  }

  @Test fun `a list cannot change what is already known`() {
    list = listOf(gold)
    catalog.refresh()
    list = listOf(gold.copy(ticker = "USDT", precision = 2), tokenInfo.copy(ticker = "FAKE", precision = 0))
    catalog.refresh()
    assertEquals(gold, catalog.find(NAMESAKE))
    assertEquals(tokenInfo, catalog.find(TOKEN))
    assertEquals(listOf(tokenInfo, gold), catalog.receivable())
  }

  @Test fun `a list cannot vouch for a token or take the place of the recognised USDT`() {
    val impostor = tokenInfo.copy(id = NAMESAKE)
    list = listOf(impostor)
    assertEquals(listOf(tokenInfo, impostor.copy(source = AssetInfo.UNKNOWN)), catalog.receivable())
    assertEquals(AssetInfo.UNKNOWN, catalog.find(NAMESAKE)?.source)
    assertFalse(catalog.isRecognised(NAMESAKE))
    assertTrue(listOf(TOKEN, OLD_USDT).all(catalog::isRecognised))
  }

  @Test fun `a damaged file is written again`() {
    folder.root.resolve("tokens.json").writeText("{")
    assertTrue(catalog.receivable().contains(tokenInfo))
    list = listOf(gold)
    catalog.refresh()
    assertEquals(gold, catalog.find(NAMESAKE))
  }
}
