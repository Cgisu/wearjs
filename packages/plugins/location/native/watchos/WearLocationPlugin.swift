import Foundation

/// The Location plugin (@wearjs/plugin-location). The calls go to WearLocation
/// (WearLocation.swift), which owns Core Location. Answers go through
/// `complete`; positions and availability leave through emitPluginEvent.
enum WearLocationPlugin {
  static func register(_ runtime: WearRuntime) {
    let source = WearLocation.shared
    source.attach { [weak runtime] event, data in
      runtime?.emitPluginEvent("Location", event, dataJson: WearLocation.json(data))
    }
    runtime.registerPlugin("Location") { method, argsJson, complete in
      source.handle(method: method, argsJson: argsJson, complete: complete)
    }
  }
}
