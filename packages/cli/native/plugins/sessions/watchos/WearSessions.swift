import Foundation
import WatchKit

/// The extended runtime session and the calls of the Sessions plugin
/// (@wearjs/plugin-sessions). The session type is the one `watchos.sessionType`
/// puts in WKBackgroundModes. All state is touched on the main queue.
final class WearSessions: NSObject, WKExtendedRuntimeSessionDelegate {
  static let shared = WearSessions()

  /// The system reports the end of the time limit as an error, so an
  /// invalidation within this many seconds of `expirationDate` is an expiry.
  static let expirySlack: TimeInterval = 2

  private var session: WKExtendedRuntimeSession?
  private var title = ""
  private var startedAt: Date?
  private var endsAt: Date?
  private var expiresAt: Date?
  /// Set when the app (`end()`) or the countdown ends the session, so the
  /// invalidation that follows is reported as `ended`.
  private var endRequested = false
  private var countdown: DispatchWorkItem?
  /// The `start` call that waits for the session to begin.
  private var pendingStart: (WearCompletion)?
  private var emitter: ((String, [String: Any]) -> Void)?

  /// Called by the runtime when it registers the plugin.
  func attach(_ emit: @escaping (String, [String: Any]) -> Void) {
    DispatchQueue.main.async { self.emitter = emit }
  }

  // MARK: - mapping

  /// Why an invalidation is reported as it is: `ended` after `end()` or at
  /// `endsAt`; `expired` at or after `expirationDate`, whatever reason the
  /// system gives; then by the system's reason.
  static func endReason(
    _ reason: WKExtendedRuntimeSessionInvalidationReason, endRequested: Bool, now: Date,
    expiresAt: Date?, errorText: String? = nil
  ) -> (reason: String, message: String?) {
    if endRequested { return ("ended", nil) }
    if let expiresAt = expiresAt, now >= expiresAt.addingTimeInterval(-expirySlack) {
      return ("expired", nil)
    }
    switch reason {
    case .expired: return ("expired", nil)
    case .resignedFrontmost: return ("left", nil)
    case .suppressedBySystem, .sessionInProgress: return ("system", nil)
    case .error: return ("error", errorText ?? "the extended runtime session failed")
    default: return ("system", nil)
    }
  }

  private static func millis(_ date: Date) -> Int64 {
    Int64((date.timeIntervalSince1970 * 1000).rounded())
  }

  static func json(_ object: [String: Any]) -> String {
    (try? JSONSerialization.data(
      withJSONObject: object, options: [.sortedKeys, .withoutEscapingSlashes]))
      .flatMap { String(data: $0, encoding: .utf8) } ?? "{}"
  }

  private func stateObject() -> [String: Any] {
    guard session != nil else { return ["active": false] }
    var state: [String: Any] = ["active": true, "title": title]
    if let startedAt = startedAt { state["startedAt"] = Self.millis(startedAt) }
    if let endsAt = endsAt { state["endsAt"] = Self.millis(endsAt) }
    if let expiresAt = expiresAt { state["expiresAt"] = Self.millis(expiresAt) }
    return state
  }

  // MARK: - plugin calls

  func handle(method: String, argsJson: String, complete: @escaping WearCompletion) {
    let args =
      (try? JSONSerialization.jsonObject(with: Data(argsJson.utf8)) as? [String: Any]) ?? [:]
    DispatchQueue.main.async {
      switch method {
      case "start": self.start(args, complete)
      case "update": self.update(args, complete)
      case "end":
        self.end()
        complete(.ok)
      case "getState": complete(.json(Self.json(self.stateObject())))
      default: complete(.fail(.notImplemented, "Sessions.\(method) is not supported"))
      }
    }
  }

  private func date(_ args: [String: Any], _ key: String) -> Date? {
    (args[key] as? NSNumber).map { Date(timeIntervalSince1970: $0.doubleValue / 1000) }
  }

  private func start(_ args: [String: Any], _ complete: @escaping WearCompletion) {
    guard WKApplication.shared().applicationState == .active else {
      complete(.fail(.nativeError, "Sessions.start failed: the app must be in front"))
      return
    }
    guard session == nil else {
      complete(.fail(.nativeError, "Sessions.start failed: a session is already running"))
      return
    }
    title = args["title"] as? String ?? ""
    startedAt = Date()
    endsAt = date(args, "endsAt")
    expiresAt = nil
    endRequested = false
    pendingStart = complete
    let created = WKExtendedRuntimeSession()
    created.delegate = self
    session = created
    created.start()
  }

  private func update(_ args: [String: Any], _ complete: @escaping WearCompletion) {
    guard session != nil else {
      complete(.fail(.nativeError, "Sessions.update failed: no session is running"))
      return
    }
    if let newTitle = args["title"] as? String { title = newTitle }
    if let newEnd = date(args, "endsAt") {
      endsAt = newEnd
      scheduleCountdown()
    }
    complete(.json(Self.json(stateObject())))
  }

  private func end() {
    guard let running = session else { return }
    endRequested = true
    running.invalidate()
  }

  /// Ends the session at `endsAt`; the invalidation then reports `ended`.
  private func scheduleCountdown() {
    countdown?.cancel()
    countdown = nil
    guard let endsAt = endsAt else { return }
    let item = DispatchWorkItem { [weak self] in self?.end() }
    countdown = item
    DispatchQueue.main.asyncAfter(deadline: .now() + max(0, endsAt.timeIntervalSinceNow), execute: item)
  }

  // MARK: - WKExtendedRuntimeSessionDelegate

  func extendedRuntimeSessionDidStart(_ extendedRuntimeSession: WKExtendedRuntimeSession) {
    DispatchQueue.main.async {
      guard extendedRuntimeSession === self.session else { return }
      self.expiresAt = extendedRuntimeSession.expirationDate
      self.scheduleCountdown()
      let waiting = self.pendingStart
      self.pendingStart = nil
      waiting?(.json(Self.json(self.stateObject())))
    }
  }

  func extendedRuntimeSessionWillExpire(_ extendedRuntimeSession: WKExtendedRuntimeSession) {
    DispatchQueue.main.async {
      guard extendedRuntimeSession === self.session else { return }
      self.emitter?("expiring", [:])
    }
  }

  func extendedRuntimeSession(
    _ extendedRuntimeSession: WKExtendedRuntimeSession,
    didInvalidateWith reason: WKExtendedRuntimeSessionInvalidationReason, error: Error?
  ) {
    DispatchQueue.main.async {
      guard extendedRuntimeSession === self.session else { return }
      let ended = Self.endReason(
        reason, endRequested: self.endRequested, now: Date(), expiresAt: self.expiresAt,
        errorText: error?.localizedDescription)
      let waiting = self.pendingStart
      self.pendingStart = nil
      self.countdown?.cancel()
      self.countdown = nil
      self.session = nil
      self.endsAt = nil
      self.expiresAt = nil
      self.endRequested = false
      if let waiting = waiting {
        let reason = ended.message ?? "the session could not start (\(ended.reason))"
        waiting(.fail(.nativeError, "Sessions.start failed: \(reason)"))
        return
      }
      var data: [String: Any] = ["reason": ended.reason]
      if let message = ended.message { data["message"] = message }
      self.emitter?("ended", data)
    }
  }
}
