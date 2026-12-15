package wearjs.shell

/**
 * The Notifications plugin (@wearjs/plugin-notifications). The calls go to
 * WearNotificationsSource (WearNotifications.kt). A tap or button that opened
 * the app waits in a process-wide buffer; the plugin announces it to the
 * script with the internal event `actions`, through a process-wide hook that
 * it clears when the activity ends. The notification permission is asked for
 * through the activity's launcher. When the app starts, the pending
 * notifications are armed again, since a forced stop clears their alarms.
 */
object WearNotificationsPlugin {
  fun register(runtime: WearRuntime) {
    val source = WearNotificationsSource(runtime.context, runtime::requestPermissions)
    // This runtime's hook in WearNotificationActions; the shutdown hook removes it.
    val arrive: () -> Unit = { runtime.emitPluginEvent("Notifications", "actions", "{}") }
    WearNotificationActions.onArrive = arrive
    // A notification's tap or button opened the app, or reached it while it ran:
    // the choice waits for the script.
    runtime.onIntent { activity, intent, fresh -> if (fresh) WearNotificationActions.record(activity, intent) }
    runtime.onShutdown { if (WearNotificationActions.onArrive === arrive) WearNotificationActions.onArrive = null }
    try {
      WearNotificationSystem.resume(runtime.context)
    } catch (error: Exception) {
      android.util.Log.w("wear", "the pending notifications were not armed again: $error")
    }
    runtime.registerPlugin("Notifications") { method, argsJson, complete -> source.handle(method, argsJson, complete) }
  }
}
