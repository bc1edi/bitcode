package expo.modules.bitcodewallet.engine

import expo.modules.bitcodewallet.WalletErrorCode
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class FormatsTest {
  private val list = """{"assets":[
    {"ticker":"BTC","asset_id":"BTC","name":"Bitcoin","precision":11,"protocol_ids":{"BTC":"BTC"},"is_active":true},
    {"ticker":"USDT","asset_id":"$TOKEN","name":"Tether USD","precision":6,"protocol_ids":{"RGB":"$TOKEN"},"is_active":true}
  ],"network":"signetcustom"}"""

  @Test fun `the script of a witness recipient is the one rgb-lib pays`() {
    // Taken from a transfer between rgb-lib 0.3.0-beta.9 and a node.
    assertEquals(WITNESS_SCRIPT, WitnessRecipient.scriptOf("bcrt:" + WITNESS.substringAfter(":")))
    assertNull(WitnessRecipient.scriptOf(BLINDED))
    assertFails(WalletErrorCode.DESTINATION_INVALID) { WitnessRecipient.scriptOf(WITNESS.replace("Bf518D9k", "Bf518D9m")) }
  }

  @Test fun `the asset list is read by contract id`() {
    assertEquals(listOf(tokenInfo.copy(source = AssetInfo.UNKNOWN)), TestAssets.parse(list))
    assertEquals(emptyList<AssetInfo>(), TestAssets.parse(list.replace(""""is_active":true}
""", """"is_active":false}
""")))
  }

  @Test fun `one entry out of shape refuses the whole list`() {
    val wrong = listOf(
      list.replace("signetcustom", "mainnet"), list.replace("\"precision\":6", "\"precision\":\"6\""), list.replace("\"precision\":6", "\"precision\":99"),
      list.replace("{\"RGB\":\"$TOKEN\"}", "{\"RGB\":\"$NAMESAKE\"}"), list.replace("Tether USD", "<b>USD</b>"),
      list.replace("\"is_active\":true", "\"is_active\":1"), list.replace(TOKEN, "rgb:short"), "[]", "", "{}"
    )
    for (body in wrong) assertFails(WalletErrorCode.SERVER_REFUSED) { TestAssets.parse(body) }
    assertFails(WalletErrorCode.SERVER_REFUSED) { TestAssets.download { HttpAnswer(302, "") } }
  }

  @Test fun `the chain answers are checked`() {
    val txid = "ab".repeat(32)
    fun server(status: Int, body: String) = EsploraServer("https://a.example/") { HttpAnswer(status, body) }
    val waiting = JSONObject(mapOf("txid" to txid, "status" to mapOf("confirmed" to false))).toString()
    assertEquals(ChainPresence.WAITING, server(200, waiting).find(txid))
    assertEquals(ChainPresence.MISSING, server(404, "Transaction not found").find(txid))
    assertNull(server(404, "Block not found").blockHash(1))
    assertFails(WalletErrorCode.SERVER_REFUSED) { server(200, "{\"confirmed\":false}").find(txid) }
    assertFails(WalletErrorCode.SERVER_REFUSED) { server(200, waiting).find("cd".repeat(32)) }
    assertFails(WalletErrorCode.SERVER_REFUSED) { server(200, "<html>").blockHash(1) }
  }
}
