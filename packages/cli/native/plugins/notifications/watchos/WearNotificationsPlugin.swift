import Foundation
//#wear if push
import WatchKit
//#wear end

/// The Notifications plugin (@wearjs/plugin-notifications). The calls go to
/// WearNotifications (WearNotifications.swift), which the app owns because it
/// receives a tap before the runtime exists. Answers go through `complete`;
/// the event `actions` tells the script to take them.
enum WearNotificationsPlugin {
  static func launch() {
    // The notification center's delegate is set before anything else runs, so
    // a tap on a notification that launched the app is received.
    WearAppEvents.onDidFinishLaunching {
      WearNotifications.shared.activate()
//#wear if push
      WKApplication.shared().registerForRemoteNotifications()
//#wear end
    }
//#wear if push
    WearAppEvents.onRemoteNotificationToken { WearNotifications.shared.pushRegistered(token: $0) }
    WearAppEvents.onRemoteNotificationFailure { WearNotifications.shared.pushFailed($0) }
//#wear end
  }

  static func register(_ runtime: WearRuntime) {
    let source = WearNotifications.shared
    source.attach { [weak runtime] in
      runtime?.emitPluginEvent("Notifications", "actions", dataJson: "{}")
    }
    runtime.registerPlugin("Notifications") { method, argsJson, complete in
      source.handle(method: method, argsJson: argsJson, complete: complete)
    }
  }
}
