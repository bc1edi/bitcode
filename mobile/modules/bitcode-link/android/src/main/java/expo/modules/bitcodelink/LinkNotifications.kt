package expo.modules.bitcodelink

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat

/** Shows only the fixed texts that JavaScript gave, never the name or the content of a chat. */
internal class LinkNotifications(private val context: Context) {
  private val manager = context.getSystemService(NotificationManager::class.java)

  fun createChannels(texts: NotificationTexts) {
    if (Build.VERSION.SDK_INT < 26) return
    manager.createNotificationChannels(
      listOf(
        NotificationChannel(STATUS_CHANNEL, texts.channelStatus, NotificationManager.IMPORTANCE_LOW).apply { setShowBadge(false) },
        NotificationChannel(UPDATES_CHANNEL, texts.channelUpdates, NotificationManager.IMPORTANCE_HIGH)
      )
    )
  }

  fun status(texts: NotificationTexts, isConnected: Boolean): Notification =
    builder(STATUS_CHANNEL, if (isConnected) texts.connected else texts.reconnecting, null)
      .setOngoing(true)
      .setOnlyAlertOnce(true)
      .setPriority(NotificationCompat.PRIORITY_LOW)
      .setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE)
      .build()

  fun updateStatus(texts: NotificationTexts, isConnected: Boolean) {
    if (isAllowed()) manager.notify(STATUS_ID, status(texts, isConnected))
  }

  fun show(notice: Notice, texts: NotificationTexts) {
    if (!isAllowed()) return
    val (id, text) = when (notice.kind) {
      NoticeKind.ANSWER_READY -> ANSWER_ID to texts.answerReady
      NoticeKind.CONFIRMATION_NEEDED -> CONFIRMATION_ID to texts.confirmationNeeded
      NoticeKind.PROPOSAL_OPEN -> PROPOSAL_ID to texts.proposalOpen.ifEmpty { return }
      else -> return
    }
    val extra = if (notice.kind == NoticeKind.PROPOSAL_OPEN) EXTRA_PROPOSAL_ID else EXTRA_CHAT_ID
    val notification = builder(UPDATES_CHANNEL, text, extra to notice.subject)
      .setAutoCancel(true)
      .setPriority(NotificationCompat.PRIORITY_HIGH)
      .build()
    manager.notify(notice.subject, id, notification)
  }

  fun closeConfirmation(chatId: String) = manager.cancel(chatId, CONFIRMATION_ID)

  fun closeProposal(proposalId: String) = manager.cancel(proposalId, PROPOSAL_ID)

  fun closeChat(chatId: String) {
    manager.cancel(chatId, ANSWER_ID)
    manager.cancel(chatId, CONFIRMATION_ID)
  }

  fun closeAll() = manager.activeNotifications.filter { it.id in UPDATE_IDS }
    .forEach { manager.cancel(it.tag, it.id) }

  /** Whether an answer or a confirmation would be shown. A channel not created yet is not blocked. */
  fun areUpdatesShown(): Boolean {
    if (!isAllowed()) return false
    return Build.VERSION.SDK_INT < 26 || manager.getNotificationChannel(UPDATES_CHANNEL)?.importance != NotificationManager.IMPORTANCE_NONE
  }

  /** Without the permission the service still runs, and Android simply shows nothing. */
  private fun isAllowed() = NotificationManagerCompat.from(context).areNotificationsEnabled()

  /** `opens` is the extra that tells the app which screen to show. */
  private fun builder(channel: String, text: String, opens: Pair<String, String>?): NotificationCompat.Builder {
    val open = context.packageManager.getLaunchIntentForPackage(context.packageName)
      ?.addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP)
      ?.apply { opens?.let { (extra, id) -> putExtra(extra, id) } }
    return NotificationCompat.Builder(context, channel)
      .setSmallIcon(R.drawable.bitcode_link_notification)
      .setContentTitle(context.applicationInfo.loadLabel(context.packageManager))
      .setContentText(text)
      .setContentIntent(
        open?.let {
          // Extras do not tell two pending intents apart, so each subject has its own request code.
          PendingIntent.getActivity(context, opens?.second.hashCode(), it, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
        }
      )
  }

  companion object {
    const val EXTRA_CHAT_ID = "expo.modules.bitcodelink.CHAT_ID"
    const val EXTRA_PROPOSAL_ID = "expo.modules.bitcodelink.PROPOSAL_ID"
    const val STATUS_ID = 7341
    private const val ANSWER_ID = 7342
    private const val CONFIRMATION_ID = 7343
    private const val PROPOSAL_ID = 7344
    private val UPDATE_IDS = setOf(ANSWER_ID, CONFIRMATION_ID, PROPOSAL_ID)
    private const val STATUS_CHANNEL = "bitcode-link-status"
    private const val UPDATES_CHANNEL = "bitcode-link-updates"
  }
}
