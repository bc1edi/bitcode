package expo.modules.bitcodelink

import org.json.JSONException
import org.json.JSONObject

/** One pairing request at a time. Every method runs on the engine's thread. */
internal class Pairing(
  private val http: DesktopHttp,
  private val keys: DeviceKeys,
  private val sessions: SessionKeeper,
  private val isAllowedHost: (String) -> Boolean,
  private val onApproved: (Link) -> Unit
) {
  private class Pending(val request: PairingRequest, val link: Link, val publicKey: String) {
    val statement = Statements.pairing(request.fingerprint, request.code, publicKey)
    var pairingId: String? = null
    var isApproved = false
  }

  private var pending: Pending? = null

  /** The same code reuses the key of the first attempt: Desktop then returns the request it already has. */
  suspend fun begin(request: PairingRequest): PairingStarted {
    if (!isValid(request)) throw LinkFailure(0, "INVALID_REQUEST")
    val known = pending?.takeIf { it.request.code == request.code && it.request.fingerprint == request.fingerprint }
    val current = known ?: create(request)
    val number = Statements.verificationNumber(current.statement)
    if (current.isApproved) return PairingStarted(number, 0, MIN_POLL_MS)
    val signature = keys.use { sign(current.link.alias, current.statement) }
      ?: throw LinkFailure(0, "PAIRING_NOT_FOUND")
    ensureCurrent(current)
    val body = JSONObject()
      .put("code", request.code)
      .put("publicKey", current.publicKey)
      .put("deviceName", truncateText(request.deviceName.trim(), MAX_NAME_LENGTH).ifBlank { "Android" })
      .put("signature", signature.toBase64Url())
    val answer = try {
      post(current.link, "/pair", body)
    } catch (e: LinkFailure) {
      ensureCurrent(current)
      if (e.code == "PAIRING_CODE_USED" && known != null && approveIfLinked(current)) return PairingStarted(number, 0, MIN_POLL_MS)
      if (e.status in 400..499 && e.code != "RATE_LIMITED") discard(current)
      throw e
    }
    ensureCurrent(current)
    current.pairingId = answer.textOrNull("pairingId")
    return PairingStarted(number, answer.optLong("expiresInMs"), pollDelay(answer))
  }

  suspend fun status(): PairingStatus {
    val current = pending ?: throw LinkFailure(0, "PAIRING_NOT_FOUND")
    if (current.isApproved) return finish(current)
    val pairingId = current.pairingId ?: throw LinkFailure(0, "PAIRING_NOT_FOUND")
    val answer = try {
      post(current.link, "/pair/status", JSONObject().put("pairingId", pairingId))
    } catch (e: LinkFailure) {
      ensureCurrent(current)
      if (e.code != "PAIRING_NOT_FOUND") throw e
      if (approveIfLinked(current)) return finish(current)
      discard(current)
      throw e
    }
    ensureCurrent(current)
    return when (val state = answer.textOrNull("state")) {
      "waiting" -> PairingStatus(state, answer.optLong("expiresInMs"), pollDelay(answer))
      "approved" -> finish(current)
      "denied", "expired" -> PairingStatus(state).also { discard(current) }
      else -> throw LinkFailure(0, "ROUTE_NOT_FOUND")
    }
  }

  fun cancel() {
    pending?.let(::discard)
  }

  private suspend fun create(request: PairingRequest): Pending {
    cancel()
    val (alias, publicKey) = keys.use { create().let { it to publicKey(it) } }
    cancel()
    val link = Link(alias, deviceIdOf(publicKey), request.hosts.distinct(), request.port, request.fingerprint)
    return Pending(request, link, publicKey.toBase64Url()).also { pending = it }
  }

  /** The answer that said "approved" may have been lost: a session opens only if this key was saved. */
  private suspend fun approveIfLinked(current: Pending): Boolean {
    try {
      sessions.token(current.link)
    } catch (e: LinkFailure) {
      ensureCurrent(current)
      if (e.code == "DEVICE_NOT_LINKED") return false
      throw e
    }
    ensureCurrent(current)
    current.isApproved = true
    return true
  }

  private fun finish(current: Pending): PairingStatus {
    // Kept until the link is saved, so that asking again after a failure can still succeed.
    current.isApproved = true
    onApproved(current.link)
    pending = null
    return PairingStatus("approved")
  }

  private fun discard(current: Pending) {
    if (pending === current) pending = null
    // A key left behind opens nothing, and the next start deletes it.
    runCatching { keys.delete(current.link.alias) }
  }

  private fun ensureCurrent(current: Pending) {
    if (pending !== current) throw LinkFailure(0, "PAIRING_NOT_FOUND")
  }

  private suspend fun post(link: Link, path: String, body: JSONObject): JSONObject {
    val reply = http.call(link, "POST", path, body.toString(), null)
    return try { JSONObject(reply.body) } catch (e: JSONException) { throw LinkFailure(0, "ROUTE_NOT_FOUND") }
  }

  private fun pollDelay(answer: JSONObject) = answer.optLong("pollAfterMs").coerceIn(MIN_POLL_MS, MAX_POLL_MS)

  private fun isValid(request: PairingRequest) = request.hosts.size in 1..MAX_QR_HOSTS && request.hosts.all(isAllowedHost) &&
    request.port in 1024..65535 &&
    decodeBase64Url(request.fingerprint, FINGERPRINT_BYTES) != null &&
    decodeBase64Url(request.code, PAIRING_CODE_BYTES) != null

  private companion object {
    const val MAX_NAME_LENGTH = 64
    const val MAX_QR_HOSTS = 4
    const val MIN_POLL_MS = 1_000L
    const val MAX_POLL_MS = 10_000L
  }
}
