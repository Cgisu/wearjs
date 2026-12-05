package wearjs.shell

/**
 * The PhoneLink plugin (@wearjs/plugin-phone-link). The calls go to
 * WearPhoneLinkSource (WearPhoneLink.kt), which owns the Data Layer clients.
 * Its listeners run while the activity is resumed, which the runtime's phase
 * tells it, and stop with the activity; events leave through
 * emitPluginEvent.
 */
object WearPhoneLinkPlugin {
  fun register(runtime: WearRuntime) {
    val source = WearPhoneLinkSource(
      runtime.context,
      { event, dataJson -> runtime.emitPluginEvent("PhoneLink", event, dataJson) },
      runtime::log,
    )
    runtime.onPhase(source::onPhase)
    runtime.onShutdown(source::detach)
    runtime.registerPlugin("PhoneLink") { method, argsJson, complete -> source.handle(method, argsJson, complete) }
  }
}
