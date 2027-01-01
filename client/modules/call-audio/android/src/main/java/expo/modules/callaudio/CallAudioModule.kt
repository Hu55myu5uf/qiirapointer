package expo.modules.callaudio

import android.app.PendingIntent
import android.app.PictureInPictureParams
import android.app.RemoteAction
import android.graphics.drawable.Icon
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Bundle
import android.util.Rational
import android.media.AudioAttributes
import android.media.AudioDeviceInfo
import android.media.AudioFocusRequest
import android.media.AudioManager
import android.os.Build
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/**
 * Call audio for in-app calls: keeps the phone in "call mode" (echo cancellation, call volume)
 * for the whole call and only moves the sound between the earpiece (or a headset) and the
 * loudspeaker. Switching the whole audio mode, as general media players do, makes calls
 * inconsistent when the speaker is toggled.
 */
class CallAudioModule : Module() {
  private var active = false
  private var focusRequest: AudioFocusRequest? = null

  private val audioManager: AudioManager?
    get() = appContext.reactContext?.getSystemService(Context.AUDIO_SERVICE) as? AudioManager

  override fun definition() = ModuleDefinition {
    Name("CallAudio")

    Function("start") { speaker: Boolean -> startCall(speaker) }

    Function("setSpeaker") { speaker: Boolean -> routeSpeaker(speaker) }

    Function("stop") { -> stopCall() }

    // --- Ongoing-call service: the call keeps running in the background / with the screen off
    Events("onHangup")

    Function("startService") { title: String, text: String, video: Boolean -> startService(title, text, video) }

    Function("stopService") { -> stopService() }

    // --- Picture-in-picture: the video call floats over other apps
    Function("isPipSupported") { -> pipSupported() }

    Function("setPip") { enabled: Boolean, width: Int, height: Int -> setPip(enabled, width, height) }

    Function("enterPip") { -> enterPip() }

    OnCreate {
      CallService.onHangup = { sendEvent("onHangup", Bundle()) }
    }

    OnDestroy {
      stopCall()
      stopService()
      setPip(false, 9, 16)
      CallService.onHangup = null
    }
  }

  private val ctxOrNull: Context?
    get() = appContext.reactContext

  private fun startService(title: String, text: String, video: Boolean): Boolean {
    val ctx = ctxOrNull ?: return false
    // Android refuses (and may close the app) if a call service starts without the microphone
    if (ctx.checkSelfPermission(android.Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) return false
    val camera = video && ctx.checkSelfPermission(android.Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED
    return try {
      val intent = Intent(ctx, CallService::class.java)
        .putExtra(CallService.EXTRA_TITLE, title)
        .putExtra(CallService.EXTRA_TEXT, text)
        .putExtra(CallService.EXTRA_VIDEO, camera)
      if (Build.VERSION.SDK_INT >= 26) ctx.startForegroundService(intent) else ctx.startService(intent)
      true
    } catch (e: Exception) {
      false
    }
  }

  private fun stopService(): Boolean {
    val ctx = ctxOrNull ?: return false
    return try {
      ctx.stopService(Intent(ctx, CallService::class.java))
      true
    } catch (e: Exception) {
      false
    }
  }

  private var pipEnabled = false
  private var pipRatio = Rational(9, 16)

  private fun pipSupported(): Boolean {
    val ctx = ctxOrNull ?: return false
    return Build.VERSION.SDK_INT >= 26 && ctx.packageManager.hasSystemFeature(PackageManager.FEATURE_PICTURE_IN_PICTURE)
  }

  private fun pipParams(autoEnter: Boolean): PictureInPictureParams? {
    if (Build.VERSION.SDK_INT < 26) return null
    @Suppress("NewApi")
    val builder = PictureInPictureParams.Builder().setAspectRatio(pipRatio)
    if (Build.VERSION.SDK_INT >= 31) {
      builder.setAutoEnterEnabled(autoEnter)
      builder.setSeamlessResizeEnabled(false)
    }
    // A red "Hang up" button inside the floating window. It goes through the same path as the
    // notification's Hang up (CallService), which tells the app to end the call.
    hangupAction()?.let { builder.setActions(listOf(it)) }
    return builder.build()
  }

  @Suppress("NewApi")
  private fun hangupAction(): RemoteAction? {
    val ctx = ctxOrNull ?: return null
    if (Build.VERSION.SDK_INT < 26) return null
    return try {
      val intent = Intent(ctx, CallService::class.java).setAction(CallService.ACTION_HANGUP)
      val pending = PendingIntent.getService(ctx, 2, intent, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
      val icon = Icon.createWithResource(ctx, android.R.drawable.ic_menu_close_clear_cancel)
      RemoteAction(icon, "Hang up", "End the call", pending)
    } catch (_: Exception) {
      null
    }
  }

  /** Allow (or stop) the call floating over other apps; Android 12+ then does it by itself on Home. */
  private fun setPip(enabled: Boolean, width: Int, height: Int): Boolean {
    if (!pipSupported()) return false
    val activity = appContext.currentActivity ?: return false
    // Android only accepts ratios between 1:2.39 and 2.39:1
    val w = width.coerceAtLeast(1)
    val h = height.coerceAtLeast(1)
    val ratio = w.toDouble() / h.toDouble()
    pipRatio = when {
      ratio < 0.42 -> Rational(42, 100)
      ratio > 2.38 -> Rational(238, 100)
      else -> Rational(w, h)
    }
    pipEnabled = enabled
    return try {
      val params = pipParams(enabled) ?: return false
      activity.runOnUiThread {
        if (Build.VERSION.SDK_INT >= 26) {
          try { activity.setPictureInPictureParams(params) } catch (_: Exception) {}
        }
      }
      true
    } catch (e: Exception) {
      false
    }
  }

  /** Float the call now (the "Float" button; also what older Android versions use). */
  private fun enterPip(): Boolean {
    if (!pipSupported()) return false
    val activity = appContext.currentActivity ?: return false
    return try {
      val params = pipParams(pipEnabled) ?: return false
      activity.runOnUiThread {
        if (Build.VERSION.SDK_INT >= 26) {
          try { activity.enterPictureInPictureMode(params) } catch (_: Exception) {}
        }
      }
      true
    } catch (e: Exception) {
      false
    }
  }

  private fun startCall(speaker: Boolean): Boolean {
    val am = audioManager ?: return false
    return try {
      if (!active) {
        requestFocus(am)
        active = true
      }
      am.mode = AudioManager.MODE_IN_COMMUNICATION
      route(am, speaker)
      true
    } catch (e: Exception) {
      false
    }
  }

  private fun routeSpeaker(speaker: Boolean): Boolean {
    val am = audioManager ?: return false
    return try {
      if (am.mode != AudioManager.MODE_IN_COMMUNICATION) am.mode = AudioManager.MODE_IN_COMMUNICATION
      route(am, speaker)
      true
    } catch (e: Exception) {
      false
    }
  }

  private fun stopCall(): Boolean {
    val am = audioManager ?: return false
    if (!active) return true
    return try {
      if (Build.VERSION.SDK_INT >= 31) {
        am.clearCommunicationDevice()
      } else {
        @Suppress("DEPRECATION")
        am.isSpeakerphoneOn = false
      }
      am.mode = AudioManager.MODE_NORMAL
      abandonFocus(am)
      true
    } catch (e: Exception) {
      false
    } finally {
      active = false
    }
  }

  private fun route(am: AudioManager, speaker: Boolean) {
    if (Build.VERSION.SDK_INT >= 31) {
      val devices = am.availableCommunicationDevices
      val target: AudioDeviceInfo? = if (speaker) {
        devices.firstOrNull { it.type == AudioDeviceInfo.TYPE_BUILTIN_SPEAKER }
      } else {
        // A connected headset wins over the earpiece
        val order = listOf(
          AudioDeviceInfo.TYPE_BLUETOOTH_SCO,
          AudioDeviceInfo.TYPE_BLE_HEADSET,
          AudioDeviceInfo.TYPE_WIRED_HEADSET,
          AudioDeviceInfo.TYPE_USB_HEADSET,
          AudioDeviceInfo.TYPE_BUILTIN_EARPIECE
        )
        order.firstNotNullOfOrNull { type -> devices.firstOrNull { it.type == type } }
      }
      if (target != null) am.setCommunicationDevice(target) else am.clearCommunicationDevice()
    } else {
      @Suppress("DEPRECATION")
      am.isSpeakerphoneOn = speaker
    }
  }

  private fun requestFocus(am: AudioManager) {
    if (Build.VERSION.SDK_INT >= 26) {
      val request = AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT)
        .setAudioAttributes(
          AudioAttributes.Builder()
            .setUsage(AudioAttributes.USAGE_VOICE_COMMUNICATION)
            .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
            .build()
        )
        .setOnAudioFocusChangeListener { }
        .build()
      am.requestAudioFocus(request)
      focusRequest = request
    } else {
      @Suppress("DEPRECATION")
      am.requestAudioFocus(null, AudioManager.STREAM_VOICE_CALL, AudioManager.AUDIOFOCUS_GAIN_TRANSIENT)
    }
  }

  private fun abandonFocus(am: AudioManager) {
    if (Build.VERSION.SDK_INT >= 26) {
      focusRequest?.let { am.abandonAudioFocusRequest(it) }
      focusRequest = null
    } else {
      @Suppress("DEPRECATION")
      am.abandonAudioFocus(null)
    }
  }
}
