import Foundation
import WatchConnectivity
import WatchKit

/// The PhoneLink plugin (@wearjs/plugin-phone-link). The calls go to
/// WearPhoneLinkSource (WearPhoneLink.swift), which owns the
/// WatchConnectivity session. Answers go through `complete`; events leave
/// through emitPluginEvent.
enum WearPhoneLinkPlugin {
  static func launch() {
    // The phone link is activated at launch, so a message that wakes the app
    // is delivered once the runtime has registered the plugin.
    WearPhoneLinkSource.shared.activate()
    WearAppEvents.onBackgroundTask(WearPhoneLinkWake.take)
  }

  static func register(_ runtime: WearRuntime) {
    let source = WearPhoneLinkSource.shared
    source.attach { [weak runtime] event, data in
      runtime?.emitPluginEvent("PhoneLink", event, dataJson: WearPhoneLinkCodec.json(data))
    }
    runtime.registerPlugin("PhoneLink") { method, argsJson, complete in
      source.handle(method: method, argsJson: argsJson, complete: complete)
    }
  }
}

/// The background task a queued phone message wakes the app with. It is kept
/// until the system has no more content pending for the app and the phone
/// link has written what it received (at most 20 seconds), so queued messages
/// are in the inbox before the app is suspended again.
private enum WearPhoneLinkWake {
  static func take(_ task: WKRefreshBackgroundTask) -> Bool {
    guard task is WKWatchConnectivityRefreshBackgroundTask else { return false }
    WearPhoneLinkSource.shared.activate()
    finish(task, deadline: Date().addingTimeInterval(20))
    return true
  }

  private static func finish(_ task: WKRefreshBackgroundTask, deadline: Date) {
    let pending = WCSession.isSupported() && WCSession.default.hasContentPending
    if !pending {
      // Queued behind every write the delegate calls started.
      WearPhoneLinkSource.shared.afterWrites {
        DispatchQueue.main.async { task.setTaskCompletedWithSnapshot(false) }
      }
    } else if Date() >= deadline {
      task.setTaskCompletedWithSnapshot(false)
    } else {
      DispatchQueue.main.asyncAfter(deadline: .now() + 0.25) {
        finish(task, deadline: deadline)
      }
    }
  }
}
