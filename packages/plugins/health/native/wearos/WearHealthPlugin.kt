package wearjs.shell

/**
 * The Health plugin (@wearjs/plugin-health). The calls go to
 * WearHealthSource (WearHealth.kt), which owns Health Services. Its answers
 * go through `complete`, so the runtime drops one whose script has been
 * replaced; events leave through emitPluginEvent. Readings run while the
 * activity is in front, which the runtime's phase tells it, and stop with
 * the activity; a running workout stays with its foreground service. The
 * permissions are asked for through the activity's launcher; the one to show
 * the workout's notification when a workout has started.
 */
object WearHealthPlugin {
  fun register(runtime: WearRuntime) {
    val source = WearHealthSource(
      runtime.context,
      { event, dataJson -> runtime.emitPluginEvent("Health", event, dataJson) },
      runtime::requestPermissions,
      runtime::log,
      { WearPermissions.askForNotifications(runtime) },
    )
    runtime.onPhase(source::onPhase)
    runtime.onShutdown(source::detach)
    runtime.registerPlugin("Health") { method, argsJson, complete -> source.handle(method, argsJson, complete) }
  }
}
