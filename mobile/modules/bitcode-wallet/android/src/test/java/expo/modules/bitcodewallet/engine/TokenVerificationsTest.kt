package expo.modules.bitcodewallet.engine

import expo.modules.bitcodewallet.WalletErrorCode
import expo.modules.bitcodewallet.vault.VaultStorage
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

private const val TEST = "rgb:aaaaaaaa-bbbbbbb-ccccccc-ddddddd-eeeeeee-fffffff"
private const val TWIN = "rgb:aaaaaaaa-bbbbbbb-ccccccc-ddddddd-eeeeeee-ffffffg"
private const val NOW = 1_798_376_400_000

class TokenVerificationsTest {
  @get:Rule val folder = TemporaryFolder()
  private val verifications get() = TokenVerifications(VaultStorage(folder.root) {}, { NOW })
  private val file get() = folder.root.resolve("verified-tokens.json")

  @Test fun `the ID the user pastes verifies that token only, also after a restart`() {
    verifications.verify(TEST, " ${TEST.removePrefix("rgb:").replace("-", "")}\n")
    assertEquals(listOf(TokenVerification(TEST, NOW)), verifications.all())
    assertEquals(emptyList<TokenVerification>(), verifications.forget(TEST))
    assertEquals(emptyList<TokenVerification>(), verifications.all())
  }

  @Test fun `an ID that is almost the same, cut or missing saves nothing`() {
    for (id in listOf(TWIN, TEST.replace("aaaaaaaa", "aaaaaaaA"), "", "TEST", TEST.dropLast(1), "${TEST}f")) {
      assertFails(WalletErrorCode.ASSET_MISMATCH) { verifications.verify(TEST, id) }
    }
    assertFails(WalletErrorCode.ASSET_UNKNOWN) { verifications.verify(BITCOIN, BITCOIN) }
    assertEquals(false, file.exists())
  }

  @Test fun `a damaged list means everything is to be verified, and can be written again`() {
    fun saved(tokens: String) = """{"version":1,"tokens":[$tokens]}"""
    val invalid = listOf("null", """{"assetId":"$TEST"}""", """{"assetId":"$TEST","method":"catalog","at":1}""", """{"assetId":"TEST","method":"compared","at":1}""")
    for (text in listOf("", """{"version":1,""", "null", """{"version":2,"tokens":[]}""", saved(invalid.joinToString(",")))) {
      file.writeText(text)
      assertEquals(text, emptyList<TokenVerification>(), verifications.all())
    }
    verifications.verify(TEST, TEST)
    assertEquals(listOf(TEST), verifications.all().map { it.assetId })
  }
}
