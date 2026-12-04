import Foundation

/// The SignIn plugin (@wearjs/plugin-sign-in). The calls go to WearSignIn
/// (WearSignIn.swift), which owns the Apple ID requests and the web session.
/// Its results carry credentials and are never printed. `revoked` leaves
/// through emitPluginEvent.
enum WearSignInPlugin {
  static func register(_ runtime: WearRuntime) {
    let source = WearSignIn.shared
    source.attach { [weak runtime] in
      runtime?.emitPluginEvent("SignIn", "revoked", dataJson: "{}")
    }
    // A sign-in the old script started is dropped when a reload replaces it.
    runtime.onScriptReset { source.reset() }
    runtime.registerPlugin("SignIn") { method, argsJson, complete in
      source.handle(method: method, argsJson: argsJson, complete: complete)
    }
  }
}
