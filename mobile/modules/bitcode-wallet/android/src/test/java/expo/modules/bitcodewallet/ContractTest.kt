package expo.modules.bitcodewallet

import java.io.File
import javax.xml.parsers.DocumentBuilderFactory
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test

class ContractTest {
  private val mobile = generateSequence(File("").absoluteFile) { it.parentFile }.first { File(it, "src/wallet/types.ts").isFile }

  @Test fun `the error codes are those of the TypeScript contract`() {
    val types = File(mobile, "src/wallet/types.ts").readText()
    val declared = types.substringAfter("export type WalletErrorCode =").substringBefore(";")
    val codes = Regex("'([A-Z_]+)'").findAll(declared).map { it.groupValues[1] }.toSet()
    assertEquals(codes, WalletErrorCode.entries.map { it.name }.toSet())
  }

  @Test fun `an unexpected error loses its message and its cause`() {
    val failure = IllegalStateException("abandon abandon about", RuntimeException("abandon")).withoutSecrets()
    assertEquals("INTERNAL: IllegalStateException", failure.message)
    assertNull(failure.cause)
    assertFalse(failure.stackTraceToString().contains("abandon"))
  }

  @Test fun `a wallet failure passes unchanged`() {
    val failure = WalletFailure(WalletErrorCode.SERVER_UNREACHABLE)
    assertSame(failure, failure.withoutSecrets())
  }

  @Test fun `Italian and English have the same texts and placeholders`() {
    val english = strings("values")
    val italian = strings("values-it")
    assertEquals(english.keys, italian.keys)
    val placeholder = Regex("%\\d\\\$[ds]")
    english.forEach { (name, text) ->
      assertTrue(name, text.isNotBlank() && italian.getValue(name).isNotBlank())
      assertEquals(name, placeholder.findAll(text).map { it.value }.toList(), placeholder.findAll(italian.getValue(name)).map { it.value }.toList())
    }
  }

  @Test fun `the screen before the words warns about the screen lock`() {
    val layout = File(mobile, "modules/bitcode-wallet/android/src/main/res/layout/bitcode_wallet_warning.xml").readText()
    assertTrue(layout.contains("@string/bitcode_wallet_warning_lock_why"))
  }

  private fun strings(folder: String): Map<String, String> {
    val file = File(mobile, "modules/bitcode-wallet/android/src/main/res/$folder/bitcode_wallet_strings.xml")
    val nodes = DocumentBuilderFactory.newInstance().newDocumentBuilder().parse(file).getElementsByTagName("string")
    return (0 until nodes.length).associate { nodes.item(it).attributes.getNamedItem("name").nodeValue to nodes.item(it).textContent }
  }
}
