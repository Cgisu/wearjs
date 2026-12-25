import Foundation
import os

/// The intervals the shell marks, named after the metric ids of the
/// performance guide (docs/guide/performance.md). A name carries no script
/// text and no payload content, only the interval it stands for.
enum WearPerfInterval: String, CaseIterable {
  /// The process has started until the first render is applied.
  case startCold = "start.cold"
  /// The process has started until bootstrap.js is evaluated.
  case startEngine = "start.engine"
  /// bootstrap.js is evaluated until the app bundle is evaluated.
  case startBundle = "start.bundle"
  /// The app bundle is evaluated until the first render is applied.
  case startFirstRender = "start.firstRender"
  /// The shell receives `Ui.render` until the payload is applied on the main thread.
  case renderApply = "render.apply"
  /// The shell sends an action until the next render is applied.
  case actionRoundTrip = "action.roundTrip"
}

/// What an observer is told about one interval.
enum WearPerfEvent {
  case begin
  case end
  /// An action that no render followed within `WearPerf.actionWindow`.
  case abandon
}

/// An open interval; ended with `WearPerf.end`.
struct WearPerfSpan {
  let interval: WearPerfInterval
  /// Pairs the begin with the end for the observer.
  fileprivate let number: UInt64
  fileprivate let state: OSSignpostIntervalState
}

/// Signposts for the intervals of the start and of the round trips. Each one
/// is a begin and an end of `OSSignposter`
/// (developer.apple.com/documentation/os/ossignposter). They are in every
/// build, release builds included.
/// Instruments shows them under the subsystem `wearjs.shell`, category `perf`.
///
/// An observer sees the same begins and ends. The measure build installs one
/// (WearMeasure.swift); nothing else does.
enum WearPerf {
  /// A test replaces it with `.disabled`, which is what a device gives when
  /// its signposts are turned off.
  static var signposter = OSSignposter(subsystem: "wearjs.shell", category: "perf")

  /// The longest an action waits for the render that answers it.
  static let actionWindow: TimeInterval = 0.5

  /// Called for each begin, end and abandon, with the id that pairs them; on
  /// the thread that marks. Set before the first mark, from the main thread.
  static var observer: ((WearPerfInterval, WearPerfEvent, UInt64) -> Void)?

  /// Called with each phase the app reports ("active", "inactive",
  /// "background"), on the main thread.
  static var phaseObserver: ((String) -> Void)?

  private static let lock = NSLock()
  /// The number of the last interval that began. The signpost ids cannot pair
  /// the marks for an observer: every id is null when signposts are turned off.
  private static var lastNumber: UInt64 = 0
  private static var launched = false
  /// The first render was applied before the app bundle finished evaluating.
  private static var renderedBeforeBundle = false
  /// The start intervals that are open, until their end is reached.
  private static var startSpans: [WearPerfInterval: WearPerfSpan] = [:]
  /// The actions waiting for a render, with the time each was sent.
  private static var pendingActions: [(span: WearPerfSpan, sent: Date)] = []

  /// Forgets what the start and the actions left open, so a test can run the
  /// sequence again. Nothing else calls it.
  static func reset() {
    lock.lock()
    defer { lock.unlock() }
    launched = false
    renderedBeforeBundle = false
    startSpans = [:]
    pendingActions = []
  }

  /// Begins `start.cold` and `start.engine`. Called when the process starts,
  /// from the app's initializer. A second call does nothing.
  static func launch() {
#if WEAR_MEASURE
    WearMeasure.install()
#endif
    lock.lock()
    defer { lock.unlock() }
    guard !launched else { return }
    launched = true
    startSpans[.startCold] = beginLocked(.startCold)
    startSpans[.startEngine] = beginLocked(.startEngine)
  }

  /// bootstrap.js is evaluated: the engine and the host are installed.
  static func engineReady() {
    lock.lock()
    defer { lock.unlock() }
    guard let span = startSpans.removeValue(forKey: .startEngine) else { return }
    endLocked(span)
    startSpans[.startBundle] = beginLocked(.startBundle)
  }

  /// The app bundle is evaluated, queued jobs drained. The app renders while
  /// its bundle is evaluated, so the first render may be applied already; the
  /// interval from the bundle to the first render is empty then.
  static func bundleLoaded() {
    lock.lock()
    defer { lock.unlock() }
    guard let span = startSpans.removeValue(forKey: .startBundle) else { return }
    endLocked(span)
    let firstRender = beginLocked(.startFirstRender)
    if renderedBeforeBundle {
      endLocked(firstRender)
    } else {
      startSpans[.startFirstRender] = firstRender
    }
  }

  /// A render was applied on the main thread: the first one ends the start,
  /// and every one answers the actions that wait for it.
  static func renderApplied() {
    lock.lock()
    defer { lock.unlock() }
    if startSpans[.startBundle] != nil { renderedBeforeBundle = true }
    for key in [WearPerfInterval.startFirstRender, .startCold] {
      if let span = startSpans.removeValue(forKey: key) { endLocked(span) }
    }
    let answered = pendingActions
    pendingActions.removeAll()
    let now = Date()
    for action in answered {
      if now.timeIntervalSince(action.sent) > actionWindow {
        abandonLocked(action.span)
      } else {
        endLocked(action.span)
      }
    }
  }

  /// The app's phase changed (main thread).
  static func phase(_ phase: String) {
    phaseObserver?(phase)
  }

  /// An action is sent to the script (main thread). An earlier action that
  /// has waited longer than the window is closed as abandoned first, so a
  /// control that never renders leaves nothing open.
  static func actionSent() {
    lock.lock()
    defer { lock.unlock() }
    let now = Date()
    let isStale = { (action: (span: WearPerfSpan, sent: Date)) in
      now.timeIntervalSince(action.sent) > actionWindow
    }
    for action in pendingActions where isStale(action) { abandonLocked(action.span) }
    pendingActions.removeAll(where: isStale)
    pendingActions.append((beginLocked(.actionRoundTrip), now))
  }

  /// Begins an interval that the caller ends with `end`.
  static func begin(_ interval: WearPerfInterval) -> WearPerfSpan {
    lock.lock()
    defer { lock.unlock() }
    return beginLocked(interval)
  }

  static func end(_ span: WearPerfSpan) {
    lock.lock()
    defer { lock.unlock() }
    endLocked(span)
  }

  // MARK: - signposts

  private static func beginLocked(_ interval: WearPerfInterval) -> WearPerfSpan {
    let id = signposter.makeSignpostID()
    let state: OSSignpostIntervalState
    switch interval {
    case .startCold: state = signposter.beginInterval("start.cold", id: id)
    case .startEngine: state = signposter.beginInterval("start.engine", id: id)
    case .startBundle: state = signposter.beginInterval("start.bundle", id: id)
    case .startFirstRender: state = signposter.beginInterval("start.firstRender", id: id)
    case .renderApply: state = signposter.beginInterval("render.apply", id: id)
    case .actionRoundTrip: state = signposter.beginInterval("action.roundTrip", id: id)
    }
    lastNumber += 1
    observer?(interval, .begin, lastNumber)
    return WearPerfSpan(interval: interval, number: lastNumber, state: state)
  }

  private static func endLocked(_ span: WearPerfSpan) {
    closeLocked(span)
    observer?(span.interval, .end, span.number)
  }

  private static func abandonLocked(_ span: WearPerfSpan) {
    closeLocked(span)
    observer?(span.interval, .abandon, span.number)
  }

  private static func closeLocked(_ span: WearPerfSpan) {
    switch span.interval {
    case .startCold: signposter.endInterval("start.cold", span.state)
    case .startEngine: signposter.endInterval("start.engine", span.state)
    case .startBundle: signposter.endInterval("start.bundle", span.state)
    case .startFirstRender: signposter.endInterval("start.firstRender", span.state)
    case .renderApply: signposter.endInterval("render.apply", span.state)
    case .actionRoundTrip: signposter.endInterval("action.roundTrip", span.state)
    }
  }
}
