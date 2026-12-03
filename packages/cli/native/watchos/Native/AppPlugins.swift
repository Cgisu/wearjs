import Foundation

// App-owned native code: "wear sync" never overwrites this file. Called once
// from WearRuntime.init after the built-in plugins are registered. Register a
// handler for a plugin that calls into the bridge, for example:
//
//   runtime.registerPlugin("Greeter") { method, argsJson, complete in
//     complete("{\"greeting\":\"hello\"}", nil) // or complete(nil, "error message")
//   }
//
// and send an event to the plugin's JS listeners at any time with
//
//   runtime.emitPluginEvent("Greeter", "greeted", dataJson: "{\"name\":\"Ada\"}")
func registerAppPlugins(_ runtime: WearRuntime) {
}
