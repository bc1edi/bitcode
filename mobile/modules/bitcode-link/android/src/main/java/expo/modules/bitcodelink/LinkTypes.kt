package expo.modules.bitcodelink

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject

internal data class Link(val alias: String, val deviceId: String, val hosts: List<String>, val port: Int, val fingerprint: String)

internal data class LinkStatus(
  val phase: String,
  val reason: String? = null,
  val desktopVersion: String? = null,
  val minAppVersion: String? = null,
  /** The optional parts of the protocol named by the last hello. */
  val features: List<String> = emptyList()
)

internal data class NotificationTexts(
  val channelStatus: String,
  val channelUpdates: String,
  val connected: String,
  val reconnecting: String,
  val answerReady: String,
  val confirmationNeeded: String,
  /** Empty in the options saved by an app older than the phone wallet proposals: then nothing is shown. */
  val proposalOpen: String = ""
)

internal data class StreamOptions(val background: Boolean, val texts: NotificationTexts)

internal data class PairingRequest(
  val hosts: List<String>,
  val port: Int,
  val fingerprint: String,
  val code: String,
  val deviceName: String
)

internal data class PairingStarted(val verificationNumber: String, val expiresInMs: Long, val pollAfterMs: Long)

internal data class PairingStatus(val state: String, val expiresInMs: Long? = null, val pollAfterMs: Long? = null)

internal class Reply(val status: Int, val body: String)

/** The message is only the code, so an exception that reaches a log carries no secret. */
internal class LinkFailure(
  val status: Int,
  val code: String,
  val retryAfterMs: Long? = null,
  val minAppVersion: String? = null
) : Exception(code) {
  companion object {
    const val UNREACHABLE = "UNREACHABLE"
    const val CERTIFICATE_CHANGED = "CERTIFICATE_CHANGED"
    const val NOT_LINKED = "NOT_LINKED"
    const val UNAVAILABLE = "UNAVAILABLE"
    const val STORAGE_FAILED = "STORAGE_FAILED"
  }
}

/** Named texts written atomically: a reader finds the old text or the new one. */
internal interface TextFiles {
  fun read(name: String): String?
  fun write(name: String, text: String)
  fun delete(name: String)
  fun clear()
}

/** Signing keys of this phone, one alias per link. The private part never leaves the implementation. */
internal interface DeviceKeys {
  /** Creates a key pair and returns its alias. */
  fun create(): String
  fun publicKey(alias: String): ByteArray
  /** Null when the key no longer exists. */
  fun sign(alias: String, statement: ByteArray): ByteArray?
  fun delete(alias: String)
  fun aliases(): List<String>
}

/** Keystore can fail for a while, with exceptions of many types: the call is worth repeating and nothing is deleted. */
internal suspend fun <T> DeviceKeys.use(block: DeviceKeys.() -> T): T = withContext(Dispatchers.IO) {
  try { block() } catch (e: Exception) { throw LinkFailure(0, LinkFailure.UNAVAILABLE) }
}

/** What the engine needs from Android. Called from the engine's own thread. */
internal interface LinkPlatform {
  fun onStatus(status: LinkStatus)
  fun onStreamEvent(event: SseEvent)
  fun onNotice(notice: Notice)
  fun clearNotices()
  /** Starts or updates the foreground service, or stops it when null. */
  fun setService(options: StreamOptions?)
  fun log(message: String)
}

internal fun JSONObject.textOrNull(name: String): String? = opt(name) as? String

internal fun JSONArray.objects(): List<JSONObject> = (0 until length()).mapNotNull(::optJSONObject)
