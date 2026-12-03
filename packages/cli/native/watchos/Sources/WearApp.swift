import SwiftUI
//#wear if health || phoneLink || notifications
import WatchKit
//#wear end
//#wear if phoneLink
import WatchConnectivity
//#wear end
//#wear if notifications
import UserNotifications
//#wear end

@main
struct WearShellApp: App {
//#wear if phoneLink
  /// The phone link is activated at launch, so a message that wakes the app
  /// is delivered once the runtime has registered the plugin.
  init() {
    WearPhoneLinkSource.shared.activate()
  }

//#wear end
//#wear if health || phoneLink || notifications
  /// The system calls this delegate for what it hands the app outside the
  /// views: __WEAR_TOKEN_DELEGATE_DUTIES__.
  @WKApplicationDelegateAdaptor(WearAppDelegate.self) private var appDelegate
//#wear end
  @StateObject private var model = RenderModel()
  /// The app's phase, as the system reports it (developer.apple.com/documentation/swiftui/scenephase).
  @Environment(\.scenePhase) private var scenePhase

  var body: some Scene {
    WindowGroup {
      RenderTreeView(model: model)
        .onAppear { model.startRuntimeIfNeeded() }
        // Runs when the view appears and again each time the phase changes;
        // the runtime tells the JS app, which runs its onPause and onResume.
        .task(id: scenePhase) { model.reportPhase(Self.name(of: scenePhase)) }
    }
  }

  private static func name(of phase: ScenePhase) -> String {
    switch phase {
    case .active: return "active"
    case .inactive: return "inactive"
    case .background: return "background"
    @unknown default: return "inactive"
    }
  }
}
//#wear if health || phoneLink || notifications

final class WearAppDelegate: NSObject, WKApplicationDelegate {
//#wear if notifications
  /// The notification center's delegate is set before anything else runs, so a
  /// tap on a notification that launched the app is received.
  func applicationDidFinishLaunching() {
    WearNotifications.shared.activate()
//#wear if push
    WKApplication.shared().registerForRemoteNotifications()
//#wear end
  }
//#wear if push

  func didRegisterForRemoteNotifications(withDeviceToken deviceToken: Data) {
    WearNotifications.shared.pushRegistered(token: deviceToken)
  }

  func didFailToRegisterForRemoteNotificationsWithError(_ error: Error) {
    WearNotifications.shared.pushFailed(error)
  }
//#wear end
//#wear end
//#wear if health
//#wear if notifications

//#wear end
  func handleActiveWorkoutRecovery() {
    WearHealthSource.shared.recoverActiveWorkout()
  }
//#wear end
//#wear if phoneLink
//#wear if notifications || health

//#wear end
  /// Every task the system hands over is completed. A WatchConnectivity task
  /// is kept until the system has no more content pending for the app and the
  /// phone link has written what it received (at most 20 seconds), so queued
  /// messages are in the inbox before the app is suspended again.
  func handle(_ backgroundTasks: Set<WKRefreshBackgroundTask>) {
    for task in backgroundTasks {
      if task is WKWatchConnectivityRefreshBackgroundTask {
        WearPhoneLinkSource.shared.activate()
        finish(task, deadline: Date().addingTimeInterval(20))
      } else {
        task.setTaskCompletedWithSnapshot(false)
      }
    }
  }

  private func finish(_ task: WKRefreshBackgroundTask, deadline: Date) {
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
        self.finish(task, deadline: deadline)
      }
    }
  }
//#wear end
}
//#wear end
