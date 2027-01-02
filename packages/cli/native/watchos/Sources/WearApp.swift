import SwiftUI
import WatchKit

@main
struct WearShellApp: App {
  /// Runs once when the app process starts, before any view exists and before
  /// the app delegate receives anything: the plugins add their hooks to
  /// WearAppEvents (launchWearPlugins, Sources/WearPlugins.swift).
  init() {
    WearPerf.launch()
    launchWearPlugins()
  }

  /// The system calls this delegate for what it hands the app outside the
  /// views; the delegate passes each call on to the hooks in WearAppEvents.
  @WKApplicationDelegateAdaptor(WearAppDelegate.self) private var appDelegate
  @StateObject private var model = RenderModel()

  var body: some Scene {
    WindowGroup {
      WearScreen(model: model)
    }
  }
}

/// The app's view: the renderer, and the reports of the app's phase and of
/// the always-on display, read in one place.
private struct WearScreen: View {
  @ObservedObject var model: RenderModel
  /// The app's phase, as the system reports it (developer.apple.com/documentation/swiftui/scenephase).
  @Environment(\.scenePhase) private var scenePhase
  /// Whether the screen is dimmed while the app stays in front (Always On):
  /// developer.apple.com/documentation/swiftui/environmentvalues/isluminancereduced
  @Environment(\.isLuminanceReduced) private var isLuminanceReduced

  var body: some View {
    let state = WearScreenState(phase: Self.name(of: scenePhase), dimmed: isLuminanceReduced)
    RenderTreeView(model: model)
      .onAppear { model.startRuntimeIfNeeded() }
      // Runs when the view appears and again each time the phase or the
      // display state changes; the runtime tells the JS app, which runs its
      // onDim and onWake, onPause and onResume.
      .task(id: state) {
        model.report(state)
      }
      // A tap on one of the app's widgets, also when it starts the app.
      .onOpenURL { url in WearAppEvents.open(url) }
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
  private static var openURL: [(URL) -> Bool] = []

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

  /// A URL the system hands the app. The app registers no URL scheme, so it
  /// is one that a part of the app made. The hook returns true when the URL
  /// is its own; the first one that does ends the search.
  static func onOpenURL(_ hook: @escaping (URL) -> Bool) {
    openURL.append(hook)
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

  fileprivate static func open(_ url: URL) {
    if !openURL.contains(where: { hook in hook(url) }) {
      print("[wear] ignored a URL that no plugin takes")
    }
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
