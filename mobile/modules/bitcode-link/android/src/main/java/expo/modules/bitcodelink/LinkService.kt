package expo.modules.bitcodelink

import android.app.Service
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import androidx.core.app.ServiceCompat
import kotlinx.coroutines.launch

/** Keeps the process alive while the stream is followed in background. The work is in [LinkEngine]. */
class LinkService : Service() {
  private lateinit var hub: LinkHub

  override fun onCreate() {
    super.onCreate()
    hub = LinkHub.get(this)
  }

  override fun onBind(intent: Intent?): IBinder? = null

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    if (!showStatus()) {
      stopSelf()
      return START_NOT_STICKY
    }
    hub.serviceStarted(this)
    // Also the way back after the system closed the process: Android starts the service again by itself.
    hub.scope.launch { if (!hub.engine.resumeInBackground()) stop() }
    return START_STICKY
  }

  override fun onDestroy() {
    hub.serviceStopped(this)
    super.onDestroy()
  }

  fun stop() {
    hub.serviceStopped(this)
    ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE)
    stopSelf()
  }

  /** Android requires the notification even when the service was stopped before it could start. */
  private fun showStatus(): Boolean = try {
    val texts = hub.engine.streamOptions?.texts ?: NotificationTexts("bitcode", "bitcode", "", "", "", "")
    if (hub.engine.streamOptions != null) hub.notifications.createChannels(texts)
    val type = if (Build.VERSION.SDK_INT >= 34) ServiceInfo.FOREGROUND_SERVICE_TYPE_REMOTE_MESSAGING else 0
    val isConnected = hub.engine.status.phase == "connected"
    ServiceCompat.startForeground(this, LinkNotifications.STATUS_ID, hub.notifications.status(texts, isConnected), type)
    true
  } catch (e: IllegalStateException) {
    hub.log("service not allowed now")
    false
  }
}
