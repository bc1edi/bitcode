package expo.modules.bitcodewallet.engine

import expo.modules.bitcodewallet.WalletErrorCode
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Test

/** What the computer is told about the wallet, and the notes that end with it. */
class WalletIdentityTest {
  private val Phone.walletId get() = core.status().walletId

  @Test fun `a wallet keeps its id, and a restored one gets another`() {
    val phone = Phone()
    val id = phone.walletId!!
    assertEquals(16, Base64Url.decode(id)!!.size)
    phone.refresh()
    phone.restart()
    assertEquals(id, phone.walletId)
    phone.core.start("phrase", publicServers, Origin.PHRASE)
    assertNotEquals(id, phone.walletId)
  }

  @Test fun `the data of an earlier app gets an id once`() {
    val phone = Phone()
    val files = EngineFiles(phone.root) {}
    files.writeState(files.readState()!!.copy(walletId = null))
    phone.restart()
    assertNull(phone.walletId)
    phone.view()
    val id = phone.walletId
    assertNotNull(id)
    phone.refresh()
    phone.restart()
    assertEquals(id, phone.walletId)
  }

  @Test fun `the contents change with the assets and not with bitcoin`() {
    val phone = Phone()
    phone.view()
    assertNull(phone.core.status().contents)
    phone.library.tokens = 5_000uL
    phone.refresh()
    val before = phone.core.status().contents
    assertNotNull(before)
    phone.library.sats = 70_000uL
    phone.refresh()
    assertEquals(before, phone.core.status().contents)
  }

  @Test fun `the review names the transaction that will be sent`() {
    val phone = Phone()
    val review = phone.prepare()
    assertEquals(review.txid, phone.confirm(review.id).txid)
  }

  @Test fun `the notes outlive a restart and end with the wallet`() {
    val phone = Phone()
    assertNull(phone.core.readRecords())
    phone.core.writeRecords("""{"a":"è"}""")
    phone.restart()
    assertEquals("""{"a":"è"}""", phone.core.readRecords())
    phone.core.start("phrase", publicServers, Origin.PHRASE)
    assertNull(phone.core.readRecords())
    phone.core.writeRecords("{}")
    runBlocking { phone.core.whileErasing { deleteData -> deleteData() } }
    assertNull(phone.core.readRecords())
    assertFails(WalletErrorCode.NO_WALLET) { phone.core.writeRecords("{}") }
  }
}
