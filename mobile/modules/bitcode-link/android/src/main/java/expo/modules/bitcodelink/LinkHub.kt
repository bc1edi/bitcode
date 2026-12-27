package expo.modules.bitcodelink

import android.content.Context
import android.content.Intent
import android.net.ConnectivityManager
import android.net.Network
import android.os.SystemClock
import android.util.Log
import androidx.core.content.ContextCompat
import java.io.File
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob

/** What JavaScript hears. Absent while its context is not running. */
internal interface LinkListener {
  fun onStatus(status: LinkStatus)
  fun onStreamEvent(event: SseEvent)
}

/** The one engine of the process, shared by the Expo module and the service. */
internal class LinkHub private constructor(private val context: Context) : LinkPlatform {
  val notifications = LinkNotifications(context)
  val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
  private val directory = File(context.noBackupFilesDir, "bitcode-link")
  val sealed: TextFiles = SealedFiles(File(directory, "sealed"))
  val engine = LinkEngine(
    KeystoreDeviceKeys(),
    PlainFiles(File(directory, "state")),
    sealed,
    DesktopHttp(appVersion()),
    this,
    SystemClock::elapsedRealtime
  )

  @Volatile private var listener: LinkListener? = null
  @Volatile private var service: LinkService? = null
  @Volatile private var isAppVisible = false

  init {
    watchNetwork()
  }

  fun attach(next: LinkListener) {
    listener = next
    engine.onJavaScriptGone()
  }

  /** After a reload the new listener can arrive before the old one leaves. */
  fun detach(previous: LinkListener) {
    if (listener !== previous) return
    listener = null
    isAppVisible = false
    engine.onJavaScriptGone()
  }

  fun setAppVisible(isVisible: Boolean) {
    isAppVisible = isVisible
    if (!isVisible) return
    engine.onAppVisible()
    // The permission may have been granted while the service was already running.
    refreshServiceNotification()
  }

  fun serviceStarted(started: LinkService) {
    service = started
  }

  fun serviceStopped(stopped: LinkService) {
    if (service === stopped) service = null
  }

  override fun onStatus(status: LinkStatus) {
    listener?.onStatus(status)
    refreshServiceNotification()
  }

  private fun refreshServiceNotification() {
    val texts = engine.streamOptions?.texts ?: return
    if (service != null) notifications.updateStatus(texts, engine.status.phase == "connected")
  }

  override fun onStreamEvent(event: SseEvent) {
    listener?.onStreamEvent(event)
  }

  override fun onNotice(notice: Notice) {
    when (notice.kind) {
      NoticeKind.CHAT_OPENED -> notifications.closeChat(notice.subject)
      NoticeKind.CONFIRMATION_CLOSED -> notifications.closeConfirmation(notice.subject)
      NoticeKind.PROPOSAL_CLOSED -> notifications.closeProposal(notice.subject)
      // An open app already shows the state of every chat.
      else -> if (!isAppVisible) engine.streamOptions?.let { notifications.show(notice, it.texts) }
    }
  }

  override fun clearNotices() = notifications.closeAll()

  override fun setService(options: StreamOptions?) {
    if (options == null) {
      // A service that is still starting finds no options and stops by itself.
      service?.stop()
      return
    }
    notifications.createChannels(options.texts)
    if (service != null) return notifications.updateStatus(options.texts, engine.status.phase == "connected")
    try {
      ContextCompat.startForegroundService(context, Intent(context, LinkService::class.java))
    } catch (e: IllegalStateException) {
      log("service not allowed now")
    }
  }

  override fun log(message: String) {
    Log.i(TAG, message)
  }

  private fun watchNetwork() {
    var current: Network? = null
    val callback = object : ConnectivityManager.NetworkCallback() {
      override fun onAvailable(network: Network) {
        if (network == current) return
        current = network
        engine.onNetworkChanged()
      }

      override fun onLost(network: Network) {
        if (network == current) current = null
      }
    }
    context.getSystemService(ConnectivityManager::class.java).registerDefaultNetworkCallback(callback)
  }

  private fun appVersion(): String {
    val name = context.packageManager.getPackageInfo(context.packageName, 0).versionName.orEmpty()
    return Regex("^[0-9]+\\.[0-9]+\\.[0-9]+").find(name)?.value ?: "0.0.0"
  }

  companion object {
    private const val TAG = "BitcodeLink"
    @Volatile private var instance: LinkHub? = null

    fun get(context: Context): LinkHub = instance ?: synchronized(this) {
      instance ?: LinkHub(context.applicationContext).also { instance = it }
    }
  }
}
