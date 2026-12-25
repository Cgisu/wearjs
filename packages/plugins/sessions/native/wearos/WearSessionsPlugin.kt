package wearjs.shell

/**
 * The Sessions plugin (@wearjs/plugin-sessions). The calls go to
 * WearSessionsSource (WearSessions.kt). The session lives in a process-wide
 * host, outside the runtime; the plugin gives it the callback for `ended`,
 * tells it the activity's phase, and takes the callback back when the
 * activity ends.
 */
object WearSessionsPlugin {
  fun register(runtime: WearRuntime) {
    val source = WearSessionsSource(
      runtime.context,
      { event, dataJson -> runtime.emitPluginEvent("Sessions", event, dataJson) },
      { WearPermissions.askForNotifications(runtime) },
    )
    runtime.onPhase(source::onPhase)
    runtime.onShutdown(source::detach)
    runtime.registerPlugin("Sessions") { method, argsJson, complete -> source.handle(method, argsJson, complete) }
  }
}
