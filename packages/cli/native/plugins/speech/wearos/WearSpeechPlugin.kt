package wearjs.shell

/**
 * The Speech plugin (@wearjs/plugin-speech). The calls go to
 * WearSpeechSource (WearSpeechSource.kt), which owns the text-to-speech
 * engine, the tone tracks and audio focus.
 */
object WearSpeechPlugin {
  fun register(runtime: WearRuntime) {
    val source = WearSpeechSource(runtime.context, runtime::log)
    // A reloaded script starts in silence: what the old one was saying stops.
    runtime.onScriptReset { source.reset() }
    runtime.onShutdown(source::shutdown)
    runtime.registerPlugin("Speech") { method, argsJson, complete -> source.handle(method, argsJson, complete) }
  }
}
