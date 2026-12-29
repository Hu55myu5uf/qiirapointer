package expo.modules.callaudio

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder

/**
 * Keeps a call running while the app is in the background or the screen is off, with an
 * ongoing notification ("Return to call" / "Hang up"). Started when a call starts (while the
 * app is open, as Android requires) and stopped when it ends.
 */
class CallService : Service() {
  companion object {
    const val CHANNEL_ID = "pointer_ongoing_call"
    const val NOTIFICATION_ID = 7301
    const val ACTION_HANGUP = "expo.modules.callaudio.HANGUP"
    const val EXTRA_TITLE = "title"
    const val EXTRA_TEXT = "text"
    const val EXTRA_VIDEO = "video"

    /** Set by the module: tells the app that "Hang up" was pressed in the notification */
    @Volatile var onHangup: (() -> Unit)? = null
    @Volatile var running = false
  }

  override fun onBind(intent: Intent?): IBinder? = null

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    if (intent?.action == ACTION_HANGUP) {
      try { onHangup?.invoke() } catch (_: Exception) {}
      stopNow()
      return START_NOT_STICKY
    }
    val title = intent?.getStringExtra(EXTRA_TITLE) ?: "Pointer call"
    val text = intent?.getStringExtra(EXTRA_TEXT) ?: "Tap to return to the call"
    val video = intent?.getBooleanExtra(EXTRA_VIDEO, false) ?: false
    val notification = build(title, text)
    if (!startInForeground(notification, video)) {
      stopNow()
      return START_NOT_STICKY
    }
    running = true
    return START_NOT_STICKY
  }

  /** Microphone (and camera for video calls); falls back to microphone only, then gives up. */
  private fun startInForeground(notification: Notification, video: Boolean): Boolean {
    if (Build.VERSION.SDK_INT >= 30) {
      val mic = ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE
      val withCamera = mic or ServiceInfo.FOREGROUND_SERVICE_TYPE_CAMERA
      try {
        startForeground(NOTIFICATION_ID, notification, if (video) withCamera else mic)
        return true
      } catch (_: Exception) {}
      if (video) {
        try {
          startForeground(NOTIFICATION_ID, notification, mic)
          return true
        } catch (_: Exception) {}
      }
      return false
    }
    return try {
      startForeground(NOTIFICATION_ID, notification)
      true
    } catch (_: Exception) {
      false
    }
  }

  private fun build(title: String, text: String): Notification {
    val manager = getSystemService(NOTIFICATION_SERVICE) as NotificationManager
    if (Build.VERSION.SDK_INT >= 26 && manager.getNotificationChannel(CHANNEL_ID) == null) {
      val channel = NotificationChannel(CHANNEL_ID, "Ongoing calls", NotificationManager.IMPORTANCE_LOW)
      channel.description = "Shows while a call is in progress"
      channel.setShowBadge(false)
      channel.setSound(null, null)
      manager.createNotificationChannel(channel)
    }

    val immutable = if (Build.VERSION.SDK_INT >= 23) PendingIntent.FLAG_IMMUTABLE else 0
    val launch = packageManager.getLaunchIntentForPackage(packageName)?.apply {
      addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_RESET_TASK_IF_NEEDED or Intent.FLAG_ACTIVITY_SINGLE_TOP)
    }
    val openApp = launch?.let { PendingIntent.getActivity(this, 0, it, immutable or PendingIntent.FLAG_UPDATE_CURRENT) }
    val hangupIntent = Intent(this, CallService::class.java).setAction(ACTION_HANGUP)
    val hangup = PendingIntent.getService(this, 1, hangupIntent, immutable or PendingIntent.FLAG_UPDATE_CURRENT)

    val iconId = resources.getIdentifier("notification_icon", "drawable", packageName)
      .takeIf { it != 0 } ?: applicationInfo.icon

    val builder = if (Build.VERSION.SDK_INT >= 26) Notification.Builder(this, CHANNEL_ID) else Notification.Builder(this)
    builder
      .setSmallIcon(iconId)
      .setContentTitle(title)
      .setContentText(text)
      .setOngoing(true)
      .setShowWhen(true)
      .setUsesChronometer(true)
      .setCategory(Notification.CATEGORY_CALL)
      .setColor(0xFFB28A45.toInt())
    if (openApp != null) {
      builder.setContentIntent(openApp)
      builder.addAction(Notification.Action.Builder(0, "Return to call", openApp).build())
    }
    builder.addAction(Notification.Action.Builder(0, "Hang up", hangup).build())
    if (Build.VERSION.SDK_INT >= 31) builder.setForegroundServiceBehavior(Notification.FOREGROUND_SERVICE_IMMEDIATE)
    return builder.build()
  }

  private fun stopNow() {
    running = false
    try {
      stopForeground(STOP_FOREGROUND_REMOVE)
    } catch (_: Exception) {}
    stopSelf()
  }

  /** The app was swiped away: the call page is gone, so end the notification too. */
  override fun onTaskRemoved(rootIntent: Intent?) {
    try { onHangup?.invoke() } catch (_: Exception) {}
    stopNow()
    super.onTaskRemoved(rootIntent)
  }

  override fun onDestroy() {
    running = false
    super.onDestroy()
  }
}
