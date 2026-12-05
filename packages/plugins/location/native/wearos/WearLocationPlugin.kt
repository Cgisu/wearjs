package wearjs.shell

/**
 * The Location plugin (@wearjs/plugin-location). The calls go to
 * WearLocationSource (WearLocationSource.kt), which owns the fused location
 * client. Updates run while the activity is in front, which the runtime's
 * phase tells it, and stop with the activity; positions leave through
 * emitPluginEvent. The location permissions are asked for through the
 * activity's launcher.
 */
object WearLocationPlugin {
  fun register(runtime: WearRuntime) {
    val source = WearLocationSource(
      runtime.context,
      { event, dataJson -> runtime.emitPluginEvent("Location", event, dataJson) },
      runtime::requestPermissions,
      runtime::log,
    )
    runtime.onPhase(source::onPhase)
    runtime.onShutdown(source::detach)
    runtime.registerPlugin("Location") { method, argsJson, complete -> source.handle(method, argsJson, complete) }
  }
}
