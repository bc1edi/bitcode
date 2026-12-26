package expo.modules.bitcodelink

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class ReconnectPolicyTest {
  private fun failure(code: String, status: Int = 0, retryAfterMs: Long? = null) = LinkFailure(status, code, retryAfterMs, "2.0.0")

  @Test
  fun waitsGrowWithSmallVariation() {
    repeat(50) {
      val policy = ReconnectPolicy()
      listOf(1, 2, 4, 8, 16, 30, 30, 30).forEach { seconds ->
        val delay = policy.nextDelay()
        assertTrue("$delay for $seconds", delay in seconds * 800L..seconds * 1200L)
      }
      policy.connected()
      assertTrue(policy.nextDelay() in 800L..1200L)
    }
  }

  @Test
  fun statusSaysWhyThereIsNoConnection() {
    val policy = ReconnectPolicy()
    assertEquals(LinkStatus("offline", "unreachable"), policy.after(failure("UNREACHABLE")).status)
    assertEquals(LinkStatus("blocked", "certificate_changed"), policy.after(failure("CERTIFICATE_CHANGED")).status)
    assertEquals(LinkStatus("blocked", "desktop_too_old"), policy.after(failure("ROUTE_NOT_FOUND", 404)).status)
    assertEquals(LinkStatus("offline", "unavailable"), policy.after(failure("UNAVAILABLE", 503)).status)
  }

  @Test
  fun stopsWhenRetryingCannotHelp() {
    val tooOld = ReconnectPolicy().after(failure("APP_TOO_OLD", 400))
    assertEquals(LinkStatus("blocked", "app_too_old", minAppVersion = "2.0.0"), tooOld.status)
    assertNull(tooOld.waitMs)
    assertNull(ReconnectPolicy().after(failure("SIGNATURE_INVALID", 401)).waitMs)
  }

  @Test
  fun internalErrorsAreRetriedThreeTimes() {
    val policy = ReconnectPolicy()
    repeat(3) { assertTrue(policy.after(failure("INTERNAL", 500)).waitMs != null) }
    assertNull(policy.after(failure("INTERNAL", 500)).waitMs)
  }

  @Test
  fun nothingShortensTheWaitTheServerAskedFor() {
    val step = ReconnectPolicy().after(failure("RATE_LIMITED", 429, 45_000))
    assertEquals(45_000L, step.waitMs)
    assertEquals(45_000L, step.minWaitMs)
  }
}
