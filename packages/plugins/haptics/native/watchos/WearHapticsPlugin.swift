import Foundation
import WatchKit

/// The Haptics plugin (@wearjs/plugin-haptics): plays one of the watch's
/// haptic types per call.
enum WearHapticsPlugin {
  static func register(_ runtime: WearRuntime) {
    runtime.registerPlugin("Haptics") { method, argsJson, complete in
      guard method == "play" else {
        complete(.fail(.notImplemented, "Haptics.\(method) is not supported"))
        return
      }
      let type = (try? JSONSerialization.jsonObject(with: Data(argsJson.utf8)) as? [String: Any])
        .flatMap { $0["type"] as? String } ?? "click"
      let haptic: WKHapticType
      switch type {
      case "success": haptic = .success
      case "warning": haptic = .retry
      case "failure": haptic = .failure
      case "start": haptic = .start
      case "stop": haptic = .stop
      default: haptic = .click
      }
      DispatchQueue.main.async {
        WKInterfaceDevice.current().play(haptic)
        complete(.ok)
      }
    }
  }
}
