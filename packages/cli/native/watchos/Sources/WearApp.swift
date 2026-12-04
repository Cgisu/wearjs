import SwiftUI
import WatchKit
//#wear if phoneLink
import WatchConnectivity
//#wear end

@main
struct WearShellApp: App {
  /// Runs once when the app process starts, before any view exists and before
  /// the app delegate receives anything: the plugins add their hooks to
  /// WearAppEvents (launchWearPlugins, Sources/WearPlugins.swift).
  init() {
    launchWearPlugins()
//#wear if notifications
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
//#wear end
//#wear if health
    WearAppEvents.onWorkoutRecovery { WearHealthSource.shared.recoverActiveWorkout() }
//#wear end
//#wear if phoneLink
    // The phone link is activated at launch, so a message that wakes the app
    // is delivered once the runtime has registered the plugin.
    WearPhoneLinkSource.shared.activate()
    WearAppEvents.onBackgroundTask(WearPhoneLinkWake.take)
//#wear end
  }

  /// The system calls this delegate for what it hands the app outside the
  /// views; the delegate passes each call on to the hooks in WearAppEvents.
  @WKApplicationDelegateAdaptor(WearAppDelegate.self) private var appDelegate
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

/// What the system hands the app outside the views, for the plugins that need
/// it. It can arrive before a runtime exists, so a plugin adds its hooks when
/// the process starts (its `launch()`), not when it registers with the
/// runtime. Main thread only, like the app delegate that calls it.
enum WearAppEvents {
  private static var didFinishLaunching: [() -> Void] = []
  private static var workoutRecovery: [() -> Void] = []
  private static var backgroundTask: [(WKRefreshBackgroundTask) -> Bool] = []
  private static var remoteNotificationToken: [(Data) -> Void] = []
  private static var remoteNotificationFailure: [(Error) -> Void] = []

  /// The app has finished launching.
  static func onDidFinishLaunching(_ hook: @escaping () -> Void) {
    didFinishLaunching.append(hook)
  }

  /// The system launched the app to recover an active workout session.
  static func onWorkoutRecovery(_ hook: @escaping () -> Void) {
    workoutRecovery.append(hook)
  }

  /// A background task the system hands the app. The hook returns true when it
  /// takes the task and completes it itself; the app delegate completes every
  /// task no hook takes.
  static func onBackgroundTask(_ hook: @escaping (WKRefreshBackgroundTask) -> Bool) {
    backgroundTask.append(hook)
  }

  /// The device token of a registration for remote notifications.
  static func onRemoteNotificationToken(_ hook: @escaping (Data) -> Void) {
    remoteNotificationToken.append(hook)
  }

  /// A registration for remote notifications failed.
  static func onRemoteNotificationFailure(_ hook: @escaping (Error) -> Void) {
    remoteNotificationFailure.append(hook)
  }

  fileprivate static func finishedLaunching() {
    for hook in didFinishLaunching { hook() }
  }

  fileprivate static func recoverWorkout() {
    for hook in workoutRecovery { hook() }
  }

  /// Whether a hook took the task; the first one that does ends the search.
  fileprivate static func take(_ task: WKRefreshBackgroundTask) -> Bool {
    backgroundTask.contains { hook in hook(task) }
  }

  fileprivate static func registered(_ token: Data) {
    for hook in remoteNotificationToken { hook(token) }
  }

  fileprivate static func registrationFailed(_ error: Error) {
    for hook in remoteNotificationFailure { hook(error) }
  }
}

/// The app delegate, present in every app. It holds no plugin code: it passes
/// what it receives on to WearAppEvents.
final class WearAppDelegate: NSObject, WKApplicationDelegate {
  func applicationDidFinishLaunching() {
    WearAppEvents.finishedLaunching()
  }

  func handleActiveWorkoutRecovery() {
    WearAppEvents.recoverWorkout()
  }

  /// A delegate that takes background tasks must complete every one of them.
  /// The hook that takes a task completes it; the others are completed here.
  /// A snapshot task: the app has not gone back to its first screen, and no
  /// next snapshot is asked for. Any other task: no new snapshot.
  func handle(_ backgroundTasks: Set<WKRefreshBackgroundTask>) {
    for task in backgroundTasks where !WearAppEvents.take(task) {
      if let snapshot = task as? WKSnapshotRefreshBackgroundTask {
        snapshot.setTaskCompleted(
          restoredDefaultState: false, estimatedSnapshotExpiration: .distantFuture, userInfo: nil)
      } else {
        task.setTaskCompletedWithSnapshot(false)
      }
    }
  }

  func didRegisterForRemoteNotifications(withDeviceToken deviceToken: Data) {
    WearAppEvents.registered(deviceToken)
  }

  func didFailToRegisterForRemoteNotificationsWithError(_ error: Error) {
    WearAppEvents.registrationFailed(error)
  }
}
//#wear if phoneLink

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
//#wear end
