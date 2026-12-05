package wearjs.shell

/**
 * The Buttons plugin (@wearjs/plugin-buttons). The calls go to
 * WearButtonsSource (WearButtonsSource.kt). Presses come from the activity's
 * key presses (runtime.onKeyDown) and leave through emitPluginEvent.
 */
object WearButtonsPlugin {
  fun register(runtime: WearRuntime) {
    val source = WearButtonsSource(runtime.context) { event, dataJson ->
      runtime.emitPluginEvent("Buttons", event, dataJson)
    }
    // A reloaded script captures the buttons only once it listens again.
    runtime.onScriptReset { source.detach() }
    // While the script listens, the multifunction buttons are its own.
    runtime.onKeyDown { keyCode, event -> source.onKey(keyCode, event) }
    runtime.onShutdown(source::detach)
    runtime.registerPlugin("Buttons") { method, argsJson, complete -> source.handle(method, argsJson, complete) }
  }
}
