import Foundation

/// The Sessions plugin (@wearjs/plugin-sessions). The calls go to WearSessions
/// (WearSessions.swift), which the app owns because the extended runtime
/// session outlives a replaced script. Answers go through `complete`;
/// `expiring` and `ended` leave through emitPluginEvent.
enum WearSessionsPlugin {
  static func register(_ runtime: WearRuntime) {
    let source = WearSessions.shared
    source.attach { [weak runtime] event, data in
      runtime?.emitPluginEvent("Sessions", event, dataJson: WearSessions.json(data))
    }
    runtime.registerPlugin("Sessions") { method, argsJson, complete in
      source.handle(method: method, argsJson: argsJson, complete: complete)
    }
  }
}
