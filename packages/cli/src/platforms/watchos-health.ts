/**
 * Swift sources of the Health plugin on watchOS, generated into the shell only
 * when `capabilities.health` is on, so no HealthKit symbol exists otherwise.
 * The model holds the decisions that need no HealthKit and is exercised by a
 * macOS driver; the source holds HealthKit itself.
 */

/** Names, units, value shapes and the workout state machine; no HealthKit. */
export const wearHealthModelSwift = `import Foundation

/// The decisions of the Health plugin that need no HealthKit: names, units,
/// value shapes and the workout state machine. WearHealth.swift calls them.

enum WearHealthMetric: String, CaseIterable {
  case heartRate
  case steps
  case activeEnergy
}

/// The metrics of \`getDailyTotals\`: sums of the current day.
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
/// to the app instead of a second session.
struct WearHealthWorkoutState {
  enum Phase: String {
    case idle
    case starting
    case active
    case ending
  }

  private(set) var phase: Phase = .idle
  private(set) var activity: WearHealthActivity?

  /// idle -> starting. Returns the refusal, or nil when the start may go on.
  mutating func requestStart(_ activity: WearHealthActivity) -> String? {
    guard phase == .idle else { return "a workout is already \\(phase == .ending ? "ending" : "running")" }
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
    return was == .active || was == .ending
  }

  /// idle -> active, for a session HealthKit gave back after a crash.
  mutating func recovered(_ activity: WearHealthActivity) -> Bool {
    guard phase == .idle else { return false }
    phase = .active
    self.activity = activity
    return true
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

  /// The answer of \`getDailyTotals\` and the data of \`dailyTotals\`: a metric
  /// without a value is absent. \`from\` is the start of the day.
  static func dailyTotals(
    _ values: [WearHealthDaily: Double], from: Date, updatedAt: Date
  ) -> [String: Any] {
    var result: [String: Any] = [
      "from": milliseconds(from), "updatedAt": milliseconds(updatedAt),
    ]
    for (metric, value) in values { result[metric.rawValue] = normalized(metric, value) }
    return result
  }

  /// The answer of \`readHeartRate\`: a reading, or nil for none.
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

  /// A missing activity is \`other\`; a name the API does not know is nil.
  static func activity(_ raw: Any?) -> WearHealthActivity? {
    guard let raw = raw else { return .other }
    guard let name = raw as? String else { return nil }
    return WearHealthActivity(rawValue: name)
  }

  /// Whether \`endWorkout\` saves the workout to Health: true unless \`save\` is false.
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

  static func workout(active: Bool, activity: WearHealthActivity?) -> [String: Any] {
    guard active else { return ["active": false] }
    return ["active": true, "activity": (activity ?? .other).rawValue]
  }

  static func granted(_ metrics: [WearHealthMetric], daily: [WearHealthDaily] = []) -> [String: Any] {
    ["granted": metrics.map { $0.rawValue }, "daily": daily.map { $0.rawValue }]
  }

  static func json(_ object: [String: Any]) -> String {
    (try? JSONSerialization.data(withJSONObject: object, options: [.sortedKeys]))
      .flatMap { String(data: $0, encoding: .utf8) } ?? "{}"
  }
}
`

/** HealthKit authorization, workout session and builder, anchored queries, recovery. */
export const wearHealthSwift = `import Foundation
import HealthKit
import WatchKit

/// The native source of the Health plugin: HealthKit authorization, a workout
/// as an HKWorkoutSession with an HKLiveWorkoutBuilder, and an anchored query
/// for readings outside a workout. One instance serves the whole process; the
/// app delegate reaches it when the system relaunches the app to recover a
/// workout, which can happen before the runtime has registered the plugin.
///
/// HealthKit calls its delegates on arbitrary queues. Every change of state
/// happens on \`queue\`; events leave through \`emitter\` (the runtime's
/// emitPluginEvent), and answers through the \`complete\` closure of the call,
/// which the runtime drops when the script that asked has been replaced.
final class WearHealthSource: NSObject, HKWorkoutSessionDelegate, HKLiveWorkoutBuilderDelegate {
  static let shared = WearHealthSource()

  private let store = HKHealthStore()
  private let queue = DispatchQueue(label: "wear-health")
  private var emitter: ((String, [String: Any]) -> Void)?
  private var state = WearHealthWorkoutState()
  private var session: HKWorkoutSession?
  private var builder: HKLiveWorkoutBuilder?
  private var streaming = Set<WearHealthMetric>()
  private var queries: [WearHealthMetric: HKAnchoredObjectQuery] = [:]
  /// Running sums for the metrics that are cumulative outside a workout.
  private var totals: [WearHealthMetric: Double] = [:]
  /// The latest live heart rate of a stream or a workout.
  private var liveHeartRate: (bpm: Double, date: Date)?
  /// The daily metrics asked for by getDailyTotals, and their observers, which
  /// run only while the app is in front.
  private var dailyRequested: [WearHealthDaily] = []
  private var observers: [HKObserverQuery] = []
  private var inFront = true
  private var endAnswer: ((String?, String?) -> Void)?
  private var saveOnEnd = true
  /// A workout recovered after a relaunch is announced when it is found and
  /// again with the first call of the new script, which was not listening yet.
  private var announceOnCall = false

  // MARK: - plugin wiring

  /// Called by the runtime when it registers the plugin. A workout recovered
  /// before this point is announced now.
  func attach(_ emit: @escaping (String, [String: Any]) -> Void) {
    let center = NotificationCenter.default
    center.addObserver(
      forName: WKApplication.didBecomeActiveNotification, object: nil, queue: nil
    ) { [weak self] _ in self?.queue.async { self?.setInFront(true) } }
    center.addObserver(
      forName: WKApplication.willResignActiveNotification, object: nil, queue: nil
    ) { [weak self] _ in self?.queue.async { self?.setInFront(false) } }
    DispatchQueue.main.async {
      let active = WKApplication.shared().applicationState == .active
      self.queue.async { self.setInFront(active) }
    }
    queue.async {
      self.emitter = emit
      if self.state.phase == .active {
        self.announceOnCall = true
        emit("workout", WearHealthModel.workout(active: true, activity: self.state.activity))
      }
    }
  }

  /// \`prefix\`, then the error's text, marked with the code its HealthKit error
  /// stands for (WearError in WearPolicy.swift).
  static func failure(_ prefix: String, _ error: Error) -> String {
    let code: WearErrorCode
    switch (error as? HKError)?.code {
    case .errorAuthorizationDenied?, .errorAuthorizationNotDetermined?: code = .permissionDenied
    case .errorHealthDataUnavailable?, .errorHealthDataRestricted?: code = .unavailable
    case .errorUserCanceled?: code = .cancelled
    case .errorInvalidArgument?: code = .invalidArgument
    default: code = WearError.code(for: error)
    }
    return WearError.message(code, "\\(prefix): \\(error.localizedDescription)")
  }

  func handle(method: String, argsJson: String, complete: @escaping (String?, String?) -> Void) {
    let args =
      (try? JSONSerialization.jsonObject(with: Data(argsJson.utf8)) as? [String: Any]) ?? [:]
    queue.async {
      if self.announceOnCall {
        self.announceOnCall = false
        self.emit("workout", WearHealthModel.workout(active: true, activity: self.state.activity))
      }
      guard HKHealthStore.isHealthDataAvailable() else {
        complete(nil, "Health.\\(method) failed: health data is not available on this device")
        return
      }
      switch method {
      case "requestPermissions": self.requestPermissions(args, complete)
      case "readHeartRate": self.readHeartRate(args, complete)
      case "getDailyTotals": self.getDailyTotals(args, complete)
      case "startUpdates": self.startUpdates(args, complete)
      case "stopUpdates": self.stopUpdates(args, complete)
      case "startWorkout": self.startWorkout(args, complete)
      case "endWorkout": self.endWorkout(args, complete)
      default: complete(nil, "Health.\\(method) is not supported")
      }
    }
  }

  private func emit(_ event: String, _ data: [String: Any]) {
    emitter?(event, data)
  }

  // MARK: - types

  private static func quantityType(_ metric: WearHealthMetric) -> HKQuantityType {
    switch metric {
    case .heartRate: return HKQuantityType(.heartRate)
    case .steps: return HKQuantityType(.stepCount)
    case .activeEnergy: return HKQuantityType(.activeEnergyBurned)
    }
  }

  /// The types read for a daily metric; energy is active plus basal.
  private static func dailyTypes(_ metric: WearHealthDaily) -> [HKQuantityType] {
    switch metric {
    case .steps: return [HKQuantityType(.stepCount)]
    case .distance: return [HKQuantityType(.distanceWalkingRunning)]
    case .energy: return [HKQuantityType(.activeEnergyBurned), HKQuantityType(.basalEnergyBurned)]
    }
  }

  private static func dailyUnit(_ metric: WearHealthDaily) -> HKUnit {
    switch metric {
    case .steps: return .count()
    case .distance: return .meter()
    case .energy: return .kilocalorie()
    }
  }

  private static func unit(_ metric: WearHealthMetric) -> HKUnit {
    switch metric {
    case .heartRate: return HKUnit.count().unitDivided(by: .minute())
    case .steps: return .count()
    case .activeEnergy: return .kilocalorie()
    }
  }

  private static func metric(of type: HKQuantityType) -> WearHealthMetric? {
    WearHealthMetric.allCases.first { quantityType($0) == type }
  }

  private static func activityType(_ activity: WearHealthActivity) -> HKWorkoutActivityType {
    switch activity {
    case .running: return .running
    case .walking: return .walking
    case .cycling: return .cycling
    case .swimming: return .swimming
    case .other: return .other
    }
  }

  private static func activity(of type: HKWorkoutActivityType) -> WearHealthActivity {
    switch type {
    case .running: return .running
    case .walking: return .walking
    case .cycling: return .cycling
    case .swimming: return .swimming
    default: return .other
    }
  }

  // MARK: - permissions

  /// A workout needs permission to save workouts, so that is always asked for;
  /// the metrics are asked for reading. HealthKit does not tell an app whether
  /// read access was refused (only that the request completed), so \`granted\`
  /// is the list of requested metrics once the request finished without an
  /// error; a metric the user refused delivers no samples. \`daily\` answers the
  /// same way for the daily totals.
  private func requestPermissions(
    _ args: [String: Any], _ complete: @escaping (String?, String?) -> Void
  ) {
    let metrics = WearHealthModel.metrics(args["read"])
    var read: Set<HKObjectType> = [HKObjectType.workoutType()]
    for metric in metrics { read.insert(Self.quantityType(metric)) }
    let daily = WearHealthModel.dailyMetrics(args["daily"])
    for metric in daily { for type in Self.dailyTypes(metric) { read.insert(type) } }
    store.requestAuthorization(toShare: [HKObjectType.workoutType()], read: read) {
      success, error in
      self.queue.async {
        if let error = error {
          complete(nil, Self.failure("Health.requestPermissions failed", error))
        } else {
          let answer = WearHealthModel.granted(success ? metrics : [], daily: success ? daily : [])
          complete(WearHealthModel.json(answer), nil)
        }
      }
    }
  }

  // MARK: - updates

  private func startUpdates(_ args: [String: Any], _ complete: @escaping (String?, String?) -> Void) {
    guard let name = args["metric"] as? String, let metric = WearHealthMetric(rawValue: name) else {
      complete(nil, "Health.startUpdates needs a metric: heartRate, steps or activeEnergy")
      return
    }
    streaming.insert(metric)
    totals[metric] = 0
    if state.phase == .idle { startQuery(metric) }
    complete(nil, nil)
  }

  private func stopUpdates(_ args: [String: Any], _ complete: @escaping (String?, String?) -> Void) {
    guard let name = args["metric"] as? String, let metric = WearHealthMetric(rawValue: name) else {
      complete(nil, "Health.stopUpdates needs a metric: heartRate, steps or activeEnergy")
      return
    }
    streaming.remove(metric)
    if metric == .heartRate { liveHeartRate = nil }
    stopQuery(metric)
    complete(nil, nil)
  }

  /// Readings outside a workout: new samples of the type, from now on. HealthKit
  /// has no sensor session here, so heart rate arrives at the system's own
  /// sampling rate, not at workout frequency.
  private func startQuery(_ metric: WearHealthMetric) {
    stopQuery(metric)
    let type = Self.quantityType(metric)
    let predicate = HKQuery.predicateForSamples(withStart: Date(), end: nil, options: .strictStartDate)
    let query = HKAnchoredObjectQuery(
      type: type, predicate: predicate, anchor: nil, limit: HKObjectQueryNoLimit
    ) { [weak self] _, samples, _, _, _ in
      self?.deliver(metric, samples)
    }
    query.updateHandler = { [weak self] _, samples, _, _, _ in
      self?.deliver(metric, samples)
    }
    queries[metric] = query
    store.execute(query)
  }

  private func stopQuery(_ metric: WearHealthMetric) {
    if let query = queries.removeValue(forKey: metric) { store.stop(query) }
  }

  private func deliver(_ metric: WearHealthMetric, _ samples: [HKSample]?) {
    queue.async {
      guard self.streaming.contains(metric), self.state.phase == .idle else { return }
      let unit = Self.unit(metric)
      for case let sample as HKQuantitySample in samples ?? [] {
        let reading = sample.quantity.doubleValue(for: unit)
        if metric == .heartRate { self.liveHeartRate = (reading, sample.endDate) }
        var value = reading
        if metric != .heartRate {
          // Steps and energy are cumulative since the updates started.
          value = (self.totals[metric] ?? 0) + reading
          self.totals[metric] = value
        }
        self.emit("sample", WearHealthModel.sample(metric, value: value, at: sample.endDate))
      }
    }
  }

  // MARK: - heart-rate reading

  /// The live value of a stream or a workout when there is one, otherwise the
  /// newest stored sample. Outside a workout HealthKit has no on-demand reading.
  private func readHeartRate(_ args: [String: Any], _ complete: @escaping (String?, String?) -> Void) {
    let maxAge = args["maxAgeMs"] as? Double
    let answer: (Double?, Date, String) -> Void = { bpm, date, source in
      let reply = WearHealthModel.heartRate(
        bpm: bpm, at: date, source: source, maxAgeMs: maxAge, now: Date())
      complete(WearHealthModel.json(reply), nil)
    }
    let type = Self.quantityType(.heartRate)
    let unit = Self.unit(.heartRate)
    if state.phase == .active, let builder = builder,
      let statistics = builder.statistics(for: type),
      let quantity = statistics.mostRecentQuantity()
    {
      answer(quantity.doubleValue(for: unit), statistics.endDate, "measured")
      return
    }
    if streaming.contains(.heartRate), let live = liveHeartRate {
      answer(live.bpm, live.date, "measured")
      return
    }
    let sort = NSSortDescriptor(key: HKSampleSortIdentifierEndDate, ascending: false)
    let query = HKSampleQuery(sampleType: type, predicate: nil, limit: 1, sortDescriptors: [sort]) {
      _, samples, error in
      self.queue.async {
        if let error = error {
          if (error as? HKError)?.code == .errorNoData {
            answer(nil, Date(), "stored")
          } else {
            complete(nil, Self.failure("Health.readHeartRate failed", error))
          }
          return
        }
        guard let sample = (samples as? [HKQuantitySample])?.first else {
          answer(nil, Date(), "stored")
          return
        }
        answer(sample.quantity.doubleValue(for: unit), sample.endDate, "stored")
      }
    }
    store.execute(query)
  }

  // MARK: - daily totals

  /// The sum of one type from \`start\` to \`end\`; nil when it has no data.
  private func sum(
    _ type: HKQuantityType, unit: HKUnit, from start: Date, to end: Date,
    _ done: @escaping (Double?, Error?) -> Void
  ) {
    let predicate = HKQuery.predicateForSamples(withStart: start, end: end, options: .strictStartDate)
    let query = HKStatisticsQuery(
      quantityType: type, quantitySamplePredicate: predicate, options: .cumulativeSum
    ) { _, statistics, error in
      if let error = error, (error as? HKError)?.code != .errorNoData {
        done(nil, error)
      } else {
        done(statistics?.sumQuantity()?.doubleValue(for: unit), nil)
      }
    }
    store.execute(query)
  }

  /// One statistics query per type of each metric. The queries answer on
  /// background queues; the result is handed back on \`queue\` once, after all
  /// of them finished, with the first error if there was one.
  private func readDailyTotals(
    _ metrics: [WearHealthDaily], _ done: @escaping ([String: Any]?, Error?) -> Void
  ) {
    let now = Date()
    let start = Calendar.current.startOfDay(for: now)
    let group = DispatchGroup()
    let lock = NSLock()
    var sums: [WearHealthDaily: Double] = [:]
    var failure: Error?
    for metric in metrics {
      for type in Self.dailyTypes(metric) {
        group.enter()
        sum(type, unit: Self.dailyUnit(metric), from: start, to: now) { value, error in
          lock.lock()
          if let error = error {
            if failure == nil { failure = error }
          } else if let value = value {
            sums[metric] = (sums[metric] ?? 0) + value
          }
          lock.unlock()
          group.leave()
        }
      }
    }
    group.notify(queue: queue) {
      if let failure = failure {
        done(nil, failure)
      } else {
        done(WearHealthModel.dailyTotals(sums, from: start, updatedAt: now), nil)
      }
    }
  }

  private func getDailyTotals(_ args: [String: Any], _ complete: @escaping (String?, String?) -> Void) {
    let metrics = WearHealthModel.dailyMetrics(args["metrics"])
    readDailyTotals(metrics) { totals, error in
      if let error = error {
        if (error as? HKError)?.code == .errorAuthorizationNotDetermined {
          complete(
            nil,
            "Health.getDailyTotals failed: call requestPermissions with { daily: [...] } first")
        } else {
          complete(nil, Self.failure("Health.getDailyTotals failed", error))
        }
        return
      }
      complete(WearHealthModel.json(totals ?? [:]), nil)
      self.observeDaily(metrics)
    }
  }

  // MARK: - daily totals while in front

  /// After a call, the totals are read again when the store changes, while the
  /// app is in front. An observer query reports a change of a type; the
  /// update is the same shape as the answer.
  private func observeDaily(_ metrics: [WearHealthDaily]) {
    dailyRequested = metrics
    startObservers()
  }

  private func startObservers() {
    stopObservers()
    guard inFront, !dailyRequested.isEmpty else { return }
    var seen = Set<HKQuantityType>()
    for metric in dailyRequested {
      for type in Self.dailyTypes(metric) where seen.insert(type).inserted {
        let query = HKObserverQuery(sampleType: type, predicate: nil) {
          [weak self] _, completion, error in
          completion()
          guard error == nil else { return }
          self?.queue.async { self?.refreshDaily() }
        }
        observers.append(query)
        store.execute(query)
      }
    }
  }

  private func stopObservers() {
    for query in observers { store.stop(query) }
    observers = []
  }

  private func refreshDaily() {
    guard inFront, !observers.isEmpty else { return }
    readDailyTotals(dailyRequested) { totals, _ in
      guard self.inFront, !self.observers.isEmpty, let totals = totals else { return }
      self.emit("dailyTotals", totals)
    }
  }

  private func setInFront(_ value: Bool) {
    guard inFront != value else { return }
    inFront = value
    if value { startObservers() } else { stopObservers() }
  }

  // MARK: - workout

  private func startWorkout(_ args: [String: Any], _ complete: @escaping (String?, String?) -> Void) {
    guard let activity = WearHealthModel.activity(args["activity"]) else {
      complete(
        nil,
        "Health.startWorkout needs an activity: running, walking, cycling, swimming or other")
      return
    }
    if let refusal = state.requestStart(activity) {
      complete(nil, "Health.startWorkout failed: \\(refusal)")
      return
    }
    let configuration = HKWorkoutConfiguration()
    configuration.activityType = Self.activityType(activity)
    configuration.locationType = .unknown
    do {
      let session = try HKWorkoutSession(healthStore: store, configuration: configuration)
      let builder = session.associatedWorkoutBuilder()
      let source = HKLiveWorkoutDataSource(healthStore: store, workoutConfiguration: configuration)
      // Steps are not collected for every activity by default.
      source.enableCollection(for: Self.quantityType(.steps), predicate: nil)
      builder.dataSource = source
      session.delegate = self
      builder.delegate = self
      self.session = session
      self.builder = builder
      // The workout takes over the readings of its metrics.
      for metric in streaming {
        stopQuery(metric)
        totals[metric] = 0
      }
      let start = Date()
      session.startActivity(with: start)
      builder.beginCollection(withStart: start) { success, error in
        self.queue.async {
          if success {
            if self.state.started() {
              self.emit("workout", WearHealthModel.workout(active: true, activity: activity))
            }
            complete(nil, nil)
          } else {
            self.abandon()
            complete(
              nil,
              error.map { Self.failure("Health.startWorkout failed", $0) }
                ?? "Health.startWorkout failed: the workout could not begin")
          }
        }
      }
    } catch {
      state.startFailed()
      complete(nil, Self.failure("Health.startWorkout failed", error))
    }
  }

  /// \`save\` (default true) keeps the finished workout in Health; false discards it.
  private func endWorkout(_ args: [String: Any], _ complete: @escaping (String?, String?) -> Void) {
    if let refusal = state.requestEnd() {
      complete(nil, "Health.endWorkout failed: \\(refusal)")
      return
    }
    saveOnEnd = WearHealthModel.save(args)
    endAnswer = complete
    session?.end()
  }

  /// The session reached .ended: close the builder, then keep or drop the workout.
  private func finish(_ builder: HKLiveWorkoutBuilder, date: Date) {
    let save = saveOnEnd
    builder.endCollection(withEnd: date) { _, collectionError in
      self.queue.async {
        let done: (String?) -> Void = { failure in
          self.queue.async {
            let answer = self.endAnswer
            self.endAnswer = nil
            self.abandon()
            // The system's text is not matched against the wording rules.
            answer?(nil, failure.map { WearError.message(.nativeError, "Health.endWorkout failed: \\($0)") })
          }
        }
        if let collectionError = collectionError {
          done(collectionError.localizedDescription)
        } else if save {
          builder.finishWorkout { _, error in done(error?.localizedDescription) }
        } else {
          builder.discardWorkout()
          done(nil)
        }
      }
    }
  }

  /// Drops the session and tells the app the workout is over, once. Readings
  /// requested before or during the workout continue as plain queries.
  private func abandon() {
    session = nil
    builder = nil
    let wasRunning = state.ended()
    if !streaming.contains(.heartRate) { liveHeartRate = nil }
    if wasRunning { emit("workout", WearHealthModel.workout(active: false, activity: nil)) }
    for metric in streaming {
      totals[metric] = 0
      startQuery(metric)
    }
  }

  // MARK: - recovery

  /// The app delegate's handleActiveWorkoutRecovery: the app was relaunched
  /// while a workout session was active. The session and its builder come back
  /// in their earlier state, so neither is started again. The script of the
  /// relaunched app starts without any stream: it gets a \`workout\` event and
  /// asks for its metrics again.
  func recoverActiveWorkout() {
    store.recoverActiveWorkoutSession { session, error in
      self.queue.async {
        guard let session = session else { return }
        let activity = Self.activity(of: session.workoutConfiguration.activityType)
        guard self.state.recovered(activity) else { return }
        let builder = session.associatedWorkoutBuilder()
        builder.dataSource = HKLiveWorkoutDataSource(
          healthStore: self.store, workoutConfiguration: session.workoutConfiguration)
        session.delegate = self
        builder.delegate = self
        self.session = session
        self.builder = builder
        self.announceOnCall = true
        self.emit("workout", WearHealthModel.workout(active: true, activity: activity))
      }
    }
  }

  // MARK: - HKWorkoutSessionDelegate

  func workoutSession(
    _ workoutSession: HKWorkoutSession, didChangeTo toState: HKWorkoutSessionState,
    from fromState: HKWorkoutSessionState, date: Date
  ) {
    guard toState == .ended else { return }
    queue.async {
      guard let builder = self.builder, workoutSession === self.session else { return }
      // Ended by the system or from outside rather than by endWorkout.
      if self.state.phase == .active { _ = self.state.requestEnd() }
      self.finish(builder, date: date)
    }
  }

  func workoutSession(_ workoutSession: HKWorkoutSession, didFailWithError error: Error) {
    queue.async {
      guard workoutSession === self.session else { return }
      let answer = self.endAnswer
      self.endAnswer = nil
      self.abandon()
      answer?(nil, Self.failure("Health.endWorkout failed", error))
    }
  }

  // MARK: - HKLiveWorkoutBuilderDelegate

  func workoutBuilder(
    _ workoutBuilder: HKLiveWorkoutBuilder, didCollectDataOf collectedTypes: Set<HKSampleType>
  ) {
    queue.async {
      for type in collectedTypes {
        guard let quantityType = type as? HKQuantityType,
          let metric = Self.metric(of: quantityType), self.streaming.contains(metric),
          let statistics = workoutBuilder.statistics(for: quantityType)
        else { continue }
        let quantity: HKQuantity? =
          metric == .heartRate ? statistics.mostRecentQuantity() : statistics.sumQuantity()
        guard let reading = quantity?.doubleValue(for: Self.unit(metric)) else { continue }
        if metric == .heartRate { self.liveHeartRate = (reading, statistics.endDate) }
        self.emit(
          "sample",
          WearHealthModel.sample(metric, value: reading, at: statistics.endDate))
      }
    }
  }

  func workoutBuilderDidCollectEvent(_ workoutBuilder: HKLiveWorkoutBuilder) {}
}
`
