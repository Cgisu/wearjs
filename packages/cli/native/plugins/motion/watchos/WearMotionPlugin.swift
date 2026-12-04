import Foundation

/// The Motion plugin (@wearjs/plugin-motion). The calls go to WearMotion
/// (WearMotion.swift), which owns Core Motion and follows the app's phase
/// itself. Answers go through `complete`; the readings leave through
/// emitPluginEvent.
enum WearMotionPlugin {
  static func register(_ runtime: WearRuntime) {
    let source = WearMotion.shared
    source.attach { [weak runtime] event, data in
      runtime?.emitPluginEvent("Motion", event, dataJson: WearMotion.json(data))
    }
    runtime.registerPlugin("Motion") { method, argsJson, complete in
      source.handle(method: method, argsJson: argsJson, complete: complete)
    }
  }
}
