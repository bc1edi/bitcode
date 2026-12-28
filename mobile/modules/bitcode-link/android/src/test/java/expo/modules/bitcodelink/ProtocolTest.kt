package expo.modules.bitcodelink

import java.security.KeyFactory
import java.security.Signature
import java.security.cert.CertificateFactory
import java.security.spec.X509EncodedKeySpec
import okio.ByteString.Companion.decodeBase64
import okio.ByteString.Companion.toByteString
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class ProtocolTest {
  private val signing = Fixtures.json("signing.json")
  private val publicKey = decodeBase64Url(signing.getString("publicKey"), 91)!!

  @Test
  fun pairingStatementMatchesTheExample() {
    val pair = signing.getJSONObject("pair")
    val fields = pair.getJSONObject("fields")
    val statement = Statements.pairing(fields.getString("fingerprint"), fields.getString("code"), fields.getString("publicKey"))
    assertEquals(pair.getString("statement"), statement.toString(Charsets.US_ASCII))
    assertEquals(pair.getInt("statementBytes"), statement.size)
    assertEquals(pair.getString("statementSha256"), sha256(statement).toByteString().hex())
    assertEquals(pair.getString("verificationNumber"), Statements.verificationNumber(statement))
    assertTrue(verifies(statement, pair.getString("signature")))
  }

  @Test
  fun onlyAWholeProposalIdIsAccepted() {
    val id = "3f0c2a52-6f0e-4f0a-9d57-1c6e0f6b2a11"
    assertTrue(isProposalId(id))
    listOf("", id.uppercase(), id.dropLast(1), "$id/outcome", "chat-1").forEach { assertFalse(it, isProposalId(it)) }
  }

  @Test
  fun sessionStatementMatchesTheExample() {
    val session = signing.getJSONObject("session")
    val fields = session.getJSONObject("fields")
    val statement = Statements.session(
      fields.getString("deviceId"),
      fields.getString("fingerprint"),
      fields.getString("challenge"),
      fields.getLong("expiresAt")
    )
    assertEquals(session.getString("statement"), statement.toString(Charsets.US_ASCII))
    assertEquals(session.getString("statementSha256"), sha256(statement).toByteString().hex())
    assertTrue(verifies(statement, session.getString("signature")))
  }

  @Test
  fun identifiersComeFromTheKeyAndTheCertificate() {
    assertEquals(signing.getString("deviceId"), deviceIdOf(publicKey))
    val pem = signing.getString("certificatePem").byteInputStream()
    val certificate = CertificateFactory.getInstance("X.509").generateCertificate(pem)
    assertEquals(signing.getString("certificateFingerprint"), sha256(certificate.encoded).toBase64Url())
  }

  @Test
  fun onlyCanonicalBase64UrlIsAccepted() {
    val code = signing.getJSONObject("pair").getJSONObject("fields").getString("code")
    assertArrayEquals(code.decodeBase64()!!.toByteArray(), decodeBase64Url(code, PAIRING_CODE_BYTES))
    val lastWithSpareBits = code.dropLast(1) + (code.last() + 1)
    listOf("$code==", "$code\n", " $code", code.dropLast(1), lastWithSpareBits, "", "+/" + code.drop(2)).forEach {
      assertNull(it, decodeBase64Url(it, PAIRING_CODE_BYTES))
    }
  }

  @Test
  fun onlyPrivateAddressesAreAccepted() {
    listOf("10.0.0.1", "172.16.0.1", "172.31.255.254", "192.168.1.20").forEach { assertTrue(it, isPrivateIPv4(it)) }
    listOf(
      "8.8.8.8", "127.0.0.1", "172.15.0.1", "172.32.0.1", "192.169.1.1", "100.64.0.1", "169.254.1.1", "0.0.0.0",
      "192.168.1", "192.168.1.1.1", "192.168.01.1", "192.168.1.256", "192.168.1.1 ", "192.168.1.1@evil.test",
      "localhost", "", "::ffff:192.168.1.1", "0xC0.168.1.1", "١٠.0.0.1"
    ).forEach { assertFalse(it, isPrivateIPv4(it)) }
  }

  @Test
  fun eventIdsAreStrict() {
    assertEquals(EventId("9f2c4e6a8b0d1f35", 41), EventId.parse("9f2c4e6a8b0d1f35.41"))
    listOf(null, "", "9f2c4e6a8b0d1f35", "9f2c4e6a8b0d1f35.041", "9F2C4E6A8B0D1F35.1", "9f2c4e6a8b0d1f35.1\n").forEach {
      assertNull(it, EventId.parse(it))
    }
  }

  @Test
  fun namesAreCutBetweenCharacters() {
    assertEquals("ab", truncateText("ab😀", 3))
    assertEquals("ab😀", truncateText("ab😀c", 4))
  }

  @Test
  fun logsHaveNoIds() {
    assertEquals("/chats/:id/messages", routePattern("/chats/2026-12-23T19-40-11-204Z-a1b2c3/messages"))
    assertEquals("/runs/:id/cancel", routePattern("/runs/2f6b8f0e/cancel"))
    assertEquals("/events", routePattern("/events?chat=abc"))
    assertEquals("/wallet/backup", routePattern("/wallet/backup?copy=c_3925a19d3768aafaf12bd48c7d69e631"))
    assertEquals("/wallet/proposals/:id/outcome", routePattern("/wallet/proposals/7b1f0c52-6a3d-4e8f-9c21-0d4e5f6a7b8c/outcome"))
  }

  private fun verifies(statement: ByteArray, signature: String): Boolean {
    val key = KeyFactory.getInstance("EC").generatePublic(X509EncodedKeySpec(publicKey))
    return Signature.getInstance("SHA256withECDSA").run {
      initVerify(key)
      update(statement)
      verify(signature.decodeBase64()!!.toByteArray())
    }
  }
}
