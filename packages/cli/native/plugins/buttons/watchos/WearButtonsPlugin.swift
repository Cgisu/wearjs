import Foundation

/// The Buttons plugin (@wearjs/plugin-buttons). watchOS gives apps no
/// hardware buttons: the list is empty and capture has nothing to capture.
/// Double Tap reaches a button through its primaryAction prop instead.
enum WearButtonsPlugin {
  static func register(_ runtime: WearRuntime) {
    runtime.registerPlugin("Buttons") { method, _, complete in
      switch method {
      case "getButtons": complete(.json("{\"buttons\":[]}"))
      case "setCapture": complete(.ok)
      default: complete(.fail(.notImplemented, "Buttons.\(method) is not supported"))
      }
    }
  }
}
