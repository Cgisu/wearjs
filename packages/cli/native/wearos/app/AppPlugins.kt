package wearjs.app

import wearjs.shell.WearErrorCode
import wearjs.shell.WearResult
import wearjs.shell.WearRuntime

/**
 * App-owned native code: `wear sync` never overwrites this file. Called
 * once from WearRuntime after the built-in plugins are registered. Register a
 * handler for a plugin that calls into the bridge, for example:
 *
 *   runtime.registerPlugin("Greeter") { method, argsJson, complete ->
 *     complete(WearResult.json("{\"greeting\":\"hello\"}"))
 *     // no result:  complete(WearResult.ok)
 *     // a failure:  complete(WearResult.fail(WearErrorCode.INVALID_ARGUMENT, "Greeter.greet needs a name"))
 *   }
 *
 * and send an event to the plugin's JS listeners at any time with
 *
 *   runtime.emitPluginEvent("Greeter", "greeted", "{\"name\":\"Ada\"}")
 */
fun registerAppPlugins(runtime: WearRuntime) {
}
