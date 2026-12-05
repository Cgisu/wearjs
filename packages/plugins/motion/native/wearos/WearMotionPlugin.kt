package wearjs.shell

/**
 * The Motion plugin (@wearjs/plugin-motion). The calls go to WearMotionSource
 * (WearMotion.kt), which owns the sensor listeners. They run while the
 * activity is in front, which the runtime's phase tells it, and stop with the
 * activity; readings leave through emitPluginEvent. The activity-recognition
 * permission is asked for through the activity's launcher.
 */
object WearMotionPlugin {
  fun register(runtime: WearRuntime) {
    val source = WearMotionSource(
      runtime.context,
      { event, dataJson -> runtime.emitPluginEvent("Motion", event, dataJson) },
      runtime::requestPermissions,
      runtime::log,
    )
    runtime.onPhase(source::onPhase)
    runtime.onShutdown(source::detach)
    runtime.registerPlugin("Motion") { method, argsJson, complete -> source.handle(method, argsJson, complete) }
  }
}
