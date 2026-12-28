package expo.modules.bitcodelink

import android.Manifest
import android.app.Activity
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.os.PersistableBundle
import android.os.SystemClock
import android.provider.Settings
import android.view.WindowManager
import expo.modules.kotlin.exception.CodedException
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.functions.Coroutine
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import expo.modules.kotlin.records.Field
import expo.modules.kotlin.records.Record
import java.security.SecureRandom
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

internal class PairingRequestRecord : Record {
  @Field val hosts: List<String> = emptyList()
  @Field val port: Int = 0
  @Field val fingerprint: String = ""
  @Field val code: String = ""
  @Field val deviceName: String = ""

  fun toRequest() = PairingRequest(hosts, port, fingerprint, code, deviceName)
}

internal class NotificationTextsRecord : Record {
  @Field val channelStatus: String = ""
  @Field val channelUpdates: String = ""
  @Field val connected: String = ""
  @Field val reconnecting: String = ""
  @Field val answerReady: String = ""
  @Field val confirmationNeeded: String = ""
  @Field val proposalOpen: String = ""

  fun toTexts() =
    NotificationTexts(channelStatus, channelUpdates, connected, reconnecting, answerReady, confirmationNeeded, proposalOpen)
}

internal class StreamOptionsRecord : Record {
  @Field val background: Boolean = false
  @Field val texts: NotificationTextsRecord = NotificationTextsRecord()

  fun toOptions() = StreamOptions(background, texts.toTexts())
}

internal class LinkException(code: String) : CodedException(code, "The link refused the call: $code", null)

class BitcodeLinkModule : Module() {
  private val hub by lazy { LinkHub.get(appContext.reactContext ?: throw Exceptions.ReactContextLost()) }
  private val listener = object : LinkListener {
    override fun onStatus(status: LinkStatus) = sendEvent("onStatus", status.toMap())
    override fun onStreamEvent(event: SseEvent) =
      sendEvent("onStreamEvent", mapOf("id" to event.id, "event" to event.name, "data" to event.data))
  }
  // Hidden until JavaScript has read the user's choice.
  @Volatile private var isContentHidden = true
  // Kept until JavaScript listens: a notification can start the app.
  private var openedNotice: Map<String, String>? = null
  private var hearsOpenedNotices = false

  override fun definition() = ModuleDefinition {
    Name("BitcodeLink")
    Events("onStatus", "onStreamEvent", "onNotificationOpened")

    OnCreate { hub.attach(listener) }
    OnDestroy { hub.detach(listener) }
    OnStartObserving("onNotificationOpened") { deliverOpenedNotice(hears = true) }
    OnStopObserving("onNotificationOpened") { deliverOpenedNotice(hears = false) }
    OnActivityEntersForeground {
      appContext.currentActivity?.let {
        applyContentHidden(it)
        if (it.intent?.isFromHistory() == false) openNoticeOf(it.intent)
      }
      hub.setAppVisible(true)
    }
    OnActivityEntersBackground { hub.setAppVisible(false) }
    OnActivityDestroys {
      if (appContext.currentActivity?.isFinishing == true) isActivityFinished = true
    }
    Function("takeActivityFinished") { isActivityFinished.also { isActivityFinished = false } }
    OnNewIntent { openNoticeOf(it) }

    AsyncFunction("beginPairing") Coroutine { request: PairingRequestRecord ->
      outcome {
        val started = hub.engine.beginPairing(request.toRequest())
        "pairing" to mapOf(
          "verificationNumber" to started.verificationNumber,
          "expiresInMs" to started.expiresInMs.toDouble(),
          "pollAfterMs" to started.pollAfterMs.toDouble()
        )
      }
    }
    AsyncFunction("pairingStatus") Coroutine { ->
      outcome {
        val pairing = hub.engine.pairingStatus()
        val state = mutableMapOf<String, Any?>("state" to pairing.state)
        pairing.expiresInMs?.let { state["expiresInMs"] = it.toDouble() }
        pairing.pollAfterMs?.let { state["pollAfterMs"] = it.toDouble() }
        "pairing" to state
      }
    }
    AsyncFunction("cancelPairing") Coroutine { -> hub.engine.cancelPairing() }

    AsyncFunction("getLink") Coroutine { ->
      hub.engine.getLink()?.let { mapOf("deviceId" to it.deviceId, "hosts" to it.hosts, "port" to it.port) }
    }
    Function("getStatus") { hub.engine.status.toMap() }
    AsyncFunction("setHosts") Coroutine { hosts: List<String> -> orThrow { hub.engine.setHosts(hosts) } }
    AsyncFunction("unlink") Coroutine { -> orThrow { hub.engine.unlink() } }

    AsyncFunction("request") Coroutine { method: String, path: String, body: String? ->
      try {
        val reply = hub.engine.request(method, path, body)
        mapOf("ok" to true, "status" to reply.status, "body" to reply.body)
      } catch (e: LinkFailure) {
        e.toMap()
      }
    }

    AsyncFunction("startStream") Coroutine { options: StreamOptionsRecord ->
      if (hub.engine.startStream(options.toOptions())) askForNotifications()
    }
    Function("notificationsEnabled") { hub.notifications.areUpdatesShown() }
    AsyncFunction("stopStream") Coroutine { -> hub.engine.stopStream() }
    Function("reconnect") { hub.engine.reconnect() }
    AsyncFunction("watchChat") Coroutine { chatId: String? -> orThrow { hub.engine.watchChat(chatId) } }
    Function("setResumeId") { id: String? -> hub.engine.setResumeId(id) }

    AsyncFunction("readSealed") Coroutine { name: String -> withFile(name) { hub.sealed.read(it) } }
    AsyncFunction("writeSealed") Coroutine { name: String, text: String -> withFile(name) { hub.sealed.write(it, text) } }
    AsyncFunction("deleteSealed") Coroutine { name: String -> withFile(name) { hub.sealed.delete(it) } }

    Function("randomKey") { ByteArray(KEY_BYTES).also(SecureRandom()::nextBytes).toBase64Url() }

    Function("phoneName") { phoneName() }
    Function("elapsedRealtimeMs") { SystemClock.elapsedRealtime().toDouble() }
    AsyncFunction("copyText") Coroutine { text: String -> withContext(Dispatchers.Main) { copy(text) } }

    AsyncFunction("setContentHidden") Coroutine { hidden: Boolean ->
      withContext(Dispatchers.Main) {
        isContentHidden = hidden
        appContext.currentActivity?.let(::applyContentHidden)
        Unit
      }
    }
  }

  /** The name shown in the settings of the phone: on many phones the model is only a code. */
  private fun phoneName(): String {
    val context = appContext.reactContext ?: throw Exceptions.ReactContextLost()
    return Settings.Global.getString(context.contentResolver, Settings.Global.DEVICE_NAME)?.trim().orEmpty().ifEmpty { Build.MODEL }
  }

  private fun copy(text: String) {
    val context = appContext.reactContext ?: throw Exceptions.ReactContextLost()
    val clip = ClipData.newPlainText("bitcode", text)
    clip.description.extras = PersistableBundle().apply { putBoolean(EXTRA_IS_SENSITIVE, true) }
    context.getSystemService(ClipboardManager::class.java).setPrimaryClip(clip)
  }

  private fun openNoticeOf(intent: Intent?) {
    val chatId = intent?.takeExtra(LinkNotifications.EXTRA_CHAT_ID)?.takeIf(::isChatId)
    val proposalId = intent?.takeExtra(LinkNotifications.EXTRA_PROPOSAL_ID)?.takeIf(::isProposalId)
    val opened = proposalId?.let { mapOf("proposalId" to it) } ?: chatId?.let { mapOf("chatId" to it) } ?: return
    synchronized(this) { openedNotice = opened }
    deliverOpenedNotice(hearsOpenedNotices)
  }

  private fun Intent.takeExtra(name: String): String? = getStringExtra(name).also { removeExtra(name) }

  @Synchronized
  private fun deliverOpenedNotice(hears: Boolean) {
    hearsOpenedNotices = hears
    val opened = openedNotice?.takeIf { hears } ?: return
    openedNotice = null
    sendEvent("onNotificationOpened", opened)
  }

  /** From the recent apps Android repeats the intent of the first start. */
  private fun Intent.isFromHistory() = flags and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY != 0

  private suspend fun askForNotifications() {
    if (Build.VERSION.SDK_INT < 33) return
    withContext(Dispatchers.Main) {
      val activity = appContext.currentActivity ?: return@withContext
      val permission = Manifest.permission.POST_NOTIFICATIONS
      if (activity.checkSelfPermission(permission) == PackageManager.PERMISSION_GRANTED) return@withContext
      // The answer needs no handling: the activity resumes, and the service shows its notification again.
      activity.requestPermissions(arrayOf(permission), PERMISSION_REQUEST)
    }
  }

  private fun applyContentHidden(activity: Activity) {
    if (Build.VERSION.SDK_INT >= 33) {
      activity.setRecentsScreenshotEnabled(!isContentHidden)
    } else if (isContentHidden) {
      activity.window.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
    } else {
      activity.window.clearFlags(WindowManager.LayoutParams.FLAG_SECURE)
    }
  }

  private suspend fun outcome(block: suspend () -> Pair<String, Any?>): Map<String, Any?> = try {
    mapOf("ok" to true, block())
  } catch (e: LinkFailure) {
    e.toMap()
  }

  private suspend fun <T> orThrow(block: suspend () -> T): T = try {
    block()
  } catch (e: LinkFailure) {
    throw LinkException(e.code)
  }

  private suspend fun <T> withFile(name: String, block: (String) -> T): T {
    if (!FILE_NAME.matches(name)) throw LinkException("INVALID_NAME")
    return withContext(Dispatchers.IO) { block(name) }
  }

  private fun LinkStatus.toMap() = mapOf(
    "phase" to phase, "reason" to reason, "desktopVersion" to desktopVersion, "minAppVersion" to minAppVersion,
    "features" to features
  )

  private fun LinkFailure.toMap() = mapOf(
    "ok" to false, "status" to status, "code" to code, "retryAfterMs" to retryAfterMs?.toDouble(), "minAppVersion" to minAppVersion
  )

  private companion object {
    // Of the process: the service keeps it alive after the activity is closed.
    @Volatile var isActivityFinished = false

    const val KEY_BYTES = 32
    const val PERMISSION_REQUEST = 7341
    // The value of ClipDescription.EXTRA_IS_SENSITIVE, which exists from Android 13; some keyboards read it before that.
    const val EXTRA_IS_SENSITIVE = "android.content.extra.IS_SENSITIVE"
    // Names that start with a dot belong to the module.
    val FILE_NAME = Regex("[A-Za-z0-9_-][A-Za-z0-9._-]{0,63}")
  }
}
