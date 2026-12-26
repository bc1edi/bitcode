package expo.modules.bitcodelink

import kotlin.random.Random

/**
 * What to do after a stream ends. [waitMs] null waits for the network, the user or the app opening;
 * [minWaitMs] is the part of the wait that those cannot shorten.
 */
internal data class Step(val status: LinkStatus, val waitMs: Long?, val minWaitMs: Long = 0)

internal class ReconnectPolicy(private val random: Random = Random.Default) {
  private var attempts = 0
  private var internalErrors = 0

  fun connected() {
    attempts = 0
    internalErrors = 0
  }

  fun nextDelay(): Long {
    val base = DELAYS_MS[minOf(attempts++, DELAYS_MS.lastIndex)]
    return (base * random.nextDouble(1 - VARIATION, 1 + VARIATION)).toLong()
  }

  /** The stream was open and ended: the next attempt decides whether the computer is really away. */
  fun afterEnd(immediately: Boolean) = Step(LinkStatus("connecting"), if (immediately) 0 else nextDelay())

  fun after(failure: LinkFailure): Step = when (failure.code) {
    LinkFailure.UNREACHABLE -> Step(LinkStatus("offline", "unreachable"), nextDelay())
    LinkFailure.CERTIFICATE_CHANGED -> Step(LinkStatus("blocked", "certificate_changed"), nextDelay())
    LinkFailure.NOT_LINKED -> Step(LinkStatus("blocked", "not_linked"), null)
    "APP_TOO_OLD" -> Step(LinkStatus("blocked", "app_too_old", minAppVersion = failure.minAppVersion), null)
    "ROUTE_NOT_FOUND" -> Step(LinkStatus("blocked", "desktop_too_old"), DELAYS_MS.last())
    "RATE_LIMITED", LinkFailure.UNAVAILABLE, "TOKEN_INVALID", "CHALLENGE_INVALID" -> {
      val minimum = failure.retryAfterMs ?: 0
      Step(LinkStatus("offline", "unavailable"), maxOf(minimum, nextDelay()), minimum)
    }
    else -> if (failure.status >= 500 && ++internalErrors <= MAX_INTERNAL_RETRIES) {
      Step(LinkStatus("offline", "unavailable"), nextDelay())
    } else {
      Step(LinkStatus("blocked", "unavailable"), null)
    }
  }

  private companion object {
    val DELAYS_MS = longArrayOf(1_000, 2_000, 4_000, 8_000, 16_000, 30_000)
    const val VARIATION = 0.2
    const val MAX_INTERNAL_RETRIES = 3
  }
}
