package expo.modules.bitcodelink

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.Deferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.isActive
import kotlinx.coroutines.withContext
import org.json.JSONException
import org.json.JSONObject

/** Opens one session at a time. Every method runs on the engine's thread. */
internal class SessionKeeper(
  private val http: DesktopHttp,
  private val keys: DeviceKeys,
  private val scope: CoroutineScope,
  private val clock: () -> Long
) {
  private class Session(val alias: String, val token: String, val expiresAt: Long)
  private class Opening(val alias: String, val result: Deferred<Session>)

  private var session: Session? = null
  private var opening: Opening? = null

  /** The current token, or a new one when there is none, it expired, or it is the [refused] one. */
  suspend fun token(link: Link, refused: String? = null): String {
    session?.let { if (it.alias == link.alias && it.token != refused && clock() < it.expiresAt) return it.token }
    val pending = opening?.takeIf { it.alias == link.alias && !it.result.isCompleted } ?: Opening(link.alias, scope.async(start = CoroutineStart.LAZY) { open(link) }).also {
      opening = it
      it.result.start()
    }
    try {
      return pending.result.await().token
    } catch (e: CancellationException) {
      if (currentCoroutineContext().isActive) throw LinkFailure(0, LinkFailure.NOT_LINKED)
      throw e
    } finally {
      if (pending.result.isCompleted && opening === pending) opening = null
    }
  }

  fun discard(token: String) {
    if (session?.token == token) session = null
  }

  fun reset() {
    session = null
    opening?.result?.cancel()
    opening = null
  }

  private suspend fun open(link: Link): Session = try {
    request(link)
  } catch (e: LinkFailure) {
    if (e.code != "CHALLENGE_INVALID") throw e
    request(link)
  }.also { session = it }

  private suspend fun request(link: Link): Session {
    val offer = post(link, "/challenge", JSONObject().put("deviceId", link.deviceId))
    val challenge = offer.textOrNull("challenge")?.takeIf { decodeBase64Url(it, CHALLENGE_BYTES) != null } ?: throw invalidReply()
    val expiresAt = offer.optLong("expiresAt").takeIf { it > 0 } ?: throw invalidReply()
    val statement = Statements.session(link.deviceId, link.fingerprint, challenge, expiresAt)
    val signature = withContext(Dispatchers.IO) { keys.sign(link.alias, statement) } ?: throw LinkFailure(0, LinkFailure.NOT_LINKED)
    val answer = post(
      link,
      "/session",
      JSONObject().put("deviceId", link.deviceId).put("challenge", challenge).put("signature", signature.toBase64Url())
    )
    val token = answer.textOrNull("token")?.takeIf { decodeBase64Url(it, TOKEN_BYTES) != null } ?: throw invalidReply()
    return Session(link.alias, token, clock() + answer.optLong("expiresInMs") - EXPIRY_MARGIN_MS)
  }

  private suspend fun post(link: Link, path: String, body: JSONObject): JSONObject {
    val reply = http.call(link, "POST", path, body.toString(), null)
    return try { JSONObject(reply.body) } catch (e: JSONException) { throw invalidReply() }
  }

  private fun invalidReply() = LinkFailure(0, "ROUTE_NOT_FOUND")

  private companion object {
    const val EXPIRY_MARGIN_MS = 5_000L
  }
}
