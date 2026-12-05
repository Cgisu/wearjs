import Foundation

/// The decisions of the Health plugin that need no HealthKit: names, units,
/// value shapes and the workout state machine. WearHealth.swift calls them.

enum WearHealthMetric: String, CaseIterable {
  case heartRate
  case steps
  case activeEnergy
}

/// The metrics of `getDailyTotals`: sums of the current day.
enum WearHealthDaily: String, CaseIterable {
  case steps
  case distance
  case energy
}

enum WearHealthActivity: String {
  case running
  case walking
  case cycling
  case swimming
  case other
}

/// The phases of one workout. A call that does not fit the phase is refused
/// with a message, so a double start or an end without a workout is an error
/// to the app instead of a second session. Paused is not a phase: an active
/// workout is paused or running, as the session last reported it.
struct WearHealthWorkoutState {
  enum Phase: String {
    case idle
    case starting
    case active
    case ending
  }

  /// What a pause or resume call does next.
  enum Change: Equatable {
    /// The workout is in that state already: the call resolves at once.
    case done
    /// Ask the session, then wait for it to report the state.
    case ask
    /// The same change is asked already: wait with it.
    case wait
    /// There is no workout.
    case noWorkout
    /// The call does not fit now; the reason is the message's end.
    case refused(String)
  }

  private(set) var phase: Phase = .idle
  private(set) var activity: WearHealthActivity?
  /// Whether the session last reported paused; false outside an active workout.
  private(set) var paused = false
  /// The paused state asked of the session and not reported yet.
  private(set) var pending: Bool?

  /// idle -> starting. Returns the refusal, or nil when the start may go on.
  mutating func requestStart(_ activity: WearHealthActivity) -> String? {
    guard phase == .idle else { return "a workout is already \(phase == .ending ? "ending" : "running")" }
    phase = .starting
    self.activity = activity
    return nil
  }

  /// starting -> active.
  mutating func started() -> Bool {
    guard phase == .starting else { return false }
    phase = .active
    return true
  }

  /// starting -> idle, after the session could not begin.
  mutating func startFailed() {
    guard phase == .starting else { return }
    phase = .idle
    activity = nil
  }

  /// active -> ending. Returns the refusal, or nil when the end may go on.
  mutating func requestEnd() -> String? {
    switch phase {
    case .active:
      phase = .ending
      return nil
    case .idle: return "no workout is running"
    case .starting: return "the workout is still starting"
    case .ending: return "the workout is already ending"
    }
  }

  /// Any phase -> idle. True when a workout was running or ending, which is
  /// when the app must be told that it is over.
  mutating func ended() -> Bool {
    let was = phase
    phase = .idle
    activity = nil
    paused = false
    pending = nil
    return was == .active || was == .ending
  }

  /// idle -> active, for a session HealthKit gave back after a relaunch, in
  /// the state it is in.
  mutating func recovered(_ activity: WearHealthActivity, paused: Bool = false) -> Bool {
    guard phase == .idle else { return false }
    phase = .active
    self.activity = activity
    self.paused = paused
    pending = nil
    return true
  }

  /// A call to pause (`true`) or resume (`false`) the workout. Only an active
  /// workout changes, one change at a time; a call for the state the session
  /// is in changes nothing.
  mutating func requestPause(_ target: Bool) -> Change {
    switch phase {
    case .idle: return .noWorkout
    case .starting: return .refused("the workout is still starting")
    case .ending: return .refused("the workout is already ending")
    case .active: break
    }
    if let pending = pending {
      if pending == target { return .wait }
      return .refused(pending ? "the workout is pausing" : "the workout is resuming")
    }
    if paused == target { return .done }
    pending = target
    return .ask
  }

  /// The session reported paused or running. True when that changes the
  /// state the app knows, which is when it is told.
  mutating func reported(paused: Bool) -> Bool {
    guard phase == .active else { return false }
    if pending == paused { pending = nil }
    guard self.paused != paused else { return false }
    self.paused = paused
    return true
  }

  /// The change asked of the session did not happen.
  mutating func changeFailed() {
    pending = nil
  }
}

enum WearHealthModel {
  /// The metric names of a request, in order, without repeats; names the API
  /// does not know are skipped.
  static func metrics(_ raw: Any?) -> [WearHealthMetric] {
    var seen = Set<WearHealthMetric>()
    var result: [WearHealthMetric] = []
    for case let name as String in (raw as? [Any]) ?? [] {
      if let metric = WearHealthMetric(rawValue: name), seen.insert(metric).inserted {
        result.append(metric)
      }
    }
    return result
  }

  /// The daily metric names of a request, in order, without repeats; names the
  /// API does not know are skipped.
  static func dailyMetrics(_ raw: Any?) -> [WearHealthDaily] {
    var seen = Set<WearHealthDaily>()
    var result: [WearHealthDaily] = []
    for case let name as String in (raw as? [Any]) ?? [] {
      if let metric = WearHealthDaily(rawValue: name), seen.insert(metric).inserted {
        result.append(metric)
      }
    }
    return result
  }

  /// Steps are whole counts, meters and kilocalories have one decimal.
  static func normalized(_ metric: WearHealthDaily, _ value: Double) -> Double {
    switch metric {
    case .steps: return value.rounded()
    case .distance, .energy: return (value * 10).rounded() / 10
    }
  }

  /// The answer of `getDailyTotals` and the data of `dailyTotals`: a metric
  /// without a value is absent. `from` is the start of the day.
  static func dailyTotals(
    _ values: [WearHealthDaily: Double], from: Date, updatedAt: Date
  ) -> [String: Any] {
    var result: [String: Any] = [
      "from": milliseconds(from), "updatedAt": milliseconds(updatedAt),
    ]
    for (metric, value) in values { result[metric.rawValue] = normalized(metric, value) }
    return result
  }

  /// The answer of `readHeartRate`: a reading, or nil for none.
  static func heartRate(bpm: Double?, at date: Date, source: String, maxAgeMs: Double?, now: Date)
    -> [String: Any]
  {
    guard let bpm = bpm else { return ["reading": NSNull()] }
    if let maxAgeMs = maxAgeMs, now.timeIntervalSince(date) * 1000 > maxAgeMs {
      return ["reading": NSNull()]
    }
    return [
      "reading": [
        "bpm": bpm.rounded(), "timestamp": milliseconds(date), "source": source,
      ] as [String: Any]
    ]
  }

  /// A missing activity is `other`; a name the API does not know is nil.
  static func activity(_ raw: Any?) -> WearHealthActivity? {
    guard let raw = raw else { return .other }
    guard let name = raw as? String else { return nil }
    return WearHealthActivity(rawValue: name)
  }

  /// Whether `endWorkout` saves the workout to Health: true unless `save` is false.
  static func save(_ args: [String: Any]) -> Bool {
    (args["save"] as? Bool) ?? true
  }

  /// The unit of each metric is fixed by the API: bpm, a count, kilocalories.
  static func normalized(_ metric: WearHealthMetric, _ value: Double) -> Double {
    switch metric {
    case .heartRate, .steps: return value.rounded()
    case .activeEnergy: return (value * 10).rounded() / 10
    }
  }

  /// Epoch milliseconds. Int64, not Int: on arm64_32 watches Int is 32 bits.
  static func milliseconds(_ date: Date) -> Int64 {
    Int64((date.timeIntervalSince1970 * 1000).rounded())
  }

  static func sample(_ metric: WearHealthMetric, value: Double, at date: Date) -> [String: Any] {
    ["metric": metric.rawValue, "value": normalized(metric, value), "timestamp": milliseconds(date)]
  }

  /// The data of the `workout` event and the answer of `getWorkout`.
  static func workout(active: Bool, activity: WearHealthActivity?, paused: Bool = false) -> [String: Any] {
    guard active else { return ["active": false] }
    return ["active": true, "activity": (activity ?? .other).rawValue, "paused": paused]
  }

  /// The workout as the app knows it: active from the start until it is
  /// reported over, so a workout that is ending is still active.
  static func workout(_ state: WearHealthWorkoutState) -> [String: Any] {
    let active = state.phase == .active || state.phase == .ending
    return workout(active: active, activity: state.activity, paused: state.paused)
  }

  static func granted(_ metrics: [WearHealthMetric], daily: [WearHealthDaily] = []) -> [String: Any] {
    ["granted": metrics.map { $0.rawValue }, "daily": daily.map { $0.rawValue }]
  }

  static func json(_ object: [String: Any]) -> String {
    (try? JSONSerialization.data(withJSONObject: object, options: [.sortedKeys]))
      .flatMap { String(data: $0, encoding: .utf8) } ?? "{}"
  }
}
