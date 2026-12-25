package wearjs.shell

import android.content.Context
import android.content.pm.PackageManager
import android.os.Build

/**
 * Asks for the permission to show notifications, for a plugin that started a
 * foreground service with one: from Android 13 (API 33) on, the user sees that
 * notification only with the permission, while the service runs either way
 * (developer.android.com/develop/ui/views/notifications/notification-permission).
 */
object WearPermissions {
  private const val POST_NOTIFICATIONS = "android.permission.POST_NOTIFICATIONS"

  // The record of the notifications plugin (WearNotifications.kt): whether the app has asked.
  private const val RECORD = "wearjs_notifications"
  private const val ASKED = "asked"

  /**
   * Asks once per install, whichever plugin comes first, and not after the app
   * asked through the notifications plugin, whose record it shares, so
   * Notifications.checkPermissions tells the same. Nothing waits for the
   * answer. Main thread; the plugin declares the permission.
   */
  fun askForNotifications(runtime: WearRuntime) {
    val context = runtime.context
    val held = context.checkSelfPermission(POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED
    val record = context.getSharedPreferences(RECORD, Context.MODE_PRIVATE)
    if (!wearAsksForNotifications(Build.VERSION.SDK_INT, held, record.getBoolean(ASKED, false))) return
    if (runtime.requestPermissions(arrayOf(POST_NOTIFICATIONS)) {}) record.edit().putBoolean(ASKED, true).apply()
  }
}
