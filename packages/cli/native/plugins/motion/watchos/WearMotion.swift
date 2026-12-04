import CoreMotion
import Foundation
import WatchKit

/// The calls of the Motion plugin (@wearjs/plugin-motion). What the script
/// asked for is kept in `wanted`; the hardware runs only while the app is in
/// front, so sensors stop when it leaves and start again when it returns.
/// State is touched on the main queue; axis readings arrive on `queue` and
/// wait in `buffers` for the next flush.
final class WearMotion {
  static let shared = WearMotion()

  /// Axis readings are sent in one event every flushInterval seconds.
  static let flushInterval: TimeInterval = 0.1
  static let defaultHz = 10.0
  static let maxHz = 50.0
  static let sensors = ["accelerometer", "gyroscope", "steps", "altitude"]

  private let manager = CMMotionManager()
  private let pedometer = CMPedometer()
  private let altimeter = CMAltimeter()
  private let queue: OperationQueue = {
    let queue = OperationQueue()
    queue.name = "wear.motion"
    queue.maxConcurrentOperationCount = 1
    return queue
  }()
  private let lock = NSLock()
  private var buffers: [String: [[String: Any]]] = [:]

  /// Sensor -> requested rate (0 for steps and altitude).
  private var wanted: [String: Double] = [:]
  /// The sensors whose updates were started and not stopped since. Only these
  /// are stopped: a call to the pedometer or the altimeter, also one that
  /// stops updates, makes watchOS ask for motion access, and the app asks for
  /// it only through requestPermissions.
  private var running: Set<String> = []
  private var inFront = true
  private var flushTimer: DispatchSourceTimer?
  private var stepsFrom = Date()
  /// Altitude is reported relative to the first reading since the start; the
  /// offset keeps it continuous when the altimeter restarts after a pause.
  private var altitudeOffset = 0.0
  private var altitudeLast = 0.0
  private var altitudeRebase = false
  private var emitter: ((String, [String: Any]) -> Void)?

  private init() {
    let center = NotificationCenter.default
    center.addObserver(
      forName: WKApplication.willResignActiveNotification, object: nil, queue: .main
    ) { [weak self] _ in self?.setFront(false) }
    center.addObserver(
      forName: WKApplication.didBecomeActiveNotification, object: nil, queue: .main
    ) { [weak self] _ in self?.setFront(true) }
  }

  /// Called by the runtime when it registers the plugin. A new script starts
  /// without sensors: the listeners of the old one are gone.
  func attach(_ emit: @escaping (String, [String: Any]) -> Void) {
    DispatchQueue.main.async {
      self.emitter = emit
      self.stopHardware()
      self.wanted.removeAll()
      self.inFront = WKApplication.shared().applicationState == .active
    }
  }

  static func json(_ object: [String: Any]) -> String {
    (try? JSONSerialization.data(
      withJSONObject: object, options: [.sortedKeys, .withoutEscapingSlashes]))
      .flatMap { String(data: $0, encoding: .utf8) } ?? "{}"
  }

  /// Core Motion stamps readings in seconds since boot; the plugin sends epoch milliseconds.
  static func epochMillis(_ sinceBoot: TimeInterval) -> Int64 {
    let bootEpoch = Date().timeIntervalSince1970 - ProcessInfo.processInfo.systemUptime
    return Int64(((bootEpoch + sinceBoot) * 1000).rounded())
  }

  static func display(_ status: CMAuthorizationStatus) -> String {
    switch status {
    case .authorized: return "granted"
    case .denied, .restricted: return "denied"
    default: return "prompt"
    }
  }

  private static func available() -> [String: Bool] {
    let manager = CMMotionManager()
    return [
      "accelerometer": manager.isAccelerometerAvailable,
      "gyroscope": manager.isGyroAvailable || manager.isDeviceMotionAvailable,
      "steps": CMPedometer.isStepCountingAvailable(),
      "altitude": CMAltimeter.isRelativeAltitudeAvailable(),
    ]
  }

  // MARK: - plugin calls

  func handle(method: String, argsJson: String, complete: @escaping WearCompletion) {
    let args =
      (try? JSONSerialization.jsonObject(with: Data(argsJson.utf8)) as? [String: Any]) ?? [:]
    DispatchQueue.main.async {
      switch method {
      case "getAvailability": complete(.json(Self.json(Self.available())))
      case "requestPermissions": self.requestPermissions(complete)
      case "checkPermissions":
        complete(.json(Self.json(["display": Self.display(CMPedometer.authorizationStatus())])))
      case "startUpdates": self.start(args, complete)
      case "stopUpdates": self.stop(args, complete)
      default: complete(.fail(.notImplemented, "Motion.\(method) is not supported"))
      }
    }
  }

  private func requestPermissions(_ complete: @escaping WearCompletion) {
    let answer = {
      DispatchQueue.main.async {
        complete(.json(Self.json(["display": Self.display(CMPedometer.authorizationStatus())])))
      }
    }
    guard CMPedometer.authorizationStatus() == .notDetermined else {
      answer()
      return
    }
    // A short query is what makes the system show the motion prompt.
    let now = Date()
    pedometer.queryPedometerData(from: now.addingTimeInterval(-60), to: now) { _, _ in answer() }
  }

  private func start(_ args: [String: Any], _ complete: @escaping WearCompletion) {
    guard let sensor = args["sensor"] as? String, Self.sensors.contains(sensor) else {
      complete(.fail(.invalidArgument, "Motion.startUpdates failed: unknown sensor"))
      return
    }
    guard Self.available()[sensor] == true else {
      complete(.fail(.unavailable, "Motion.startUpdates failed: this watch has no \(sensor) sensor"))
      return
    }
    let isAxis = sensor == "accelerometer" || sensor == "gyroscope"
    if !isAxis && CMPedometer.authorizationStatus() != .authorized {
      complete(.fail(.permissionDenied, "Motion.startUpdates failed: call requestPermissions first"))
      return
    }
    var hz = (args["hz"] as? NSNumber)?.doubleValue ?? Self.defaultHz
    if !(hz > 0) { hz = Self.defaultHz }
    hz = min(hz, Self.maxHz)
    stopSensor(sensor)
    wanted[sensor] = isAxis ? hz : 0
    if sensor == "steps" { stepsFrom = Date() }
    if sensor == "altitude" {
      altitudeOffset = 0
      altitudeLast = 0
      altitudeRebase = true
    }
    if inFront { startSensor(sensor) }
    complete(.ok)
  }

  private func stop(_ args: [String: Any], _ complete: @escaping WearCompletion) {
    guard let sensor = args["sensor"] as? String, Self.sensors.contains(sensor) else {
      complete(.fail(.invalidArgument, "Motion.stopUpdates failed: unknown sensor"))
      return
    }
    stopSensor(sensor)
    wanted[sensor] = nil
    updateFlushTimer()
    complete(.ok)
  }

  // MARK: - front and back

  private func setFront(_ front: Bool) {
    guard front != inFront else { return }
    inFront = front
    if front {
      for sensor in wanted.keys { startSensor(sensor) }
    } else {
      stopHardware()
    }
  }

  private func stopHardware() {
    for sensor in Self.sensors { stopSensor(sensor) }
    updateFlushTimer()
  }

  // MARK: - sensors

  private func startSensor(_ sensor: String) {
    let hz = wanted[sensor] ?? Self.defaultHz
    running.insert(sensor)
    switch sensor {
    case "accelerometer":
      manager.accelerometerUpdateInterval = 1 / hz
      manager.startAccelerometerUpdates(to: queue) { [weak self] data, _ in
        guard let data = data else { return }
        let a = data.acceleration
        self?.record("accelerometer", a.x, a.y, a.z, data.timestamp)
      }
    case "gyroscope":
      if manager.isGyroAvailable {
        manager.gyroUpdateInterval = 1 / hz
        manager.startGyroUpdates(to: queue) { [weak self] data, _ in
          guard let data = data else { return }
          let r = data.rotationRate
          self?.record("gyroscope", r.x, r.y, r.z, data.timestamp)
        }
      } else {
        manager.deviceMotionUpdateInterval = 1 / hz
        manager.startDeviceMotionUpdates(to: queue) { [weak self] data, _ in
          guard let data = data else { return }
          let r = data.rotationRate
          self?.record("gyroscope", r.x, r.y, r.z, data.timestamp)
        }
      }
    case "steps":
      // Counts from the start of the updates, so steps taken while paused are included.
      pedometer.startUpdates(from: stepsFrom) { [weak self] data, _ in
        guard let data = data else { return }
        let steps = data.numberOfSteps.intValue
        let t = Int64((data.endDate.timeIntervalSince1970 * 1000).rounded())
        DispatchQueue.main.async {
          guard self?.wanted["steps"] != nil else { return }
          self?.emitter?("steps", ["steps": steps, "t": t])
        }
      }
    case "altitude":
      altitudeRebase = true
      altimeter.startRelativeAltitudeUpdates(to: queue) { [weak self] data, _ in
        guard let data = data else { return }
        let raw = data.relativeAltitude.doubleValue
        let pressure = data.pressure.doubleValue
        let t = Self.epochMillis(data.timestamp)
        DispatchQueue.main.async {
          guard let self = self, self.wanted["altitude"] != nil else { return }
          if self.altitudeRebase {
            self.altitudeOffset = self.altitudeLast - raw
            self.altitudeRebase = false
          }
          self.altitudeLast = raw + self.altitudeOffset
          self.emitter?(
            "altitude", ["relativeAltitude": self.altitudeLast, "pressure": pressure, "t": t])
        }
      }
    default:
      break
    }
    updateFlushTimer()
  }

  private func stopSensor(_ sensor: String) {
    if running.remove(sensor) != nil {
      switch sensor {
      case "accelerometer": manager.stopAccelerometerUpdates()
      case "gyroscope":
        manager.stopGyroUpdates()
        manager.stopDeviceMotionUpdates()
      case "steps": pedometer.stopUpdates()
      case "altitude": altimeter.stopRelativeAltitudeUpdates()
      default: break
      }
    }
    lock.lock()
    buffers[sensor] = nil
    lock.unlock()
  }

  // MARK: - batching

  private func record(_ sensor: String, _ x: Double, _ y: Double, _ z: Double, _ timestamp: TimeInterval) {
    let sample: [String: Any] = ["x": x, "y": y, "z": z, "t": Self.epochMillis(timestamp)]
    lock.lock()
    buffers[sensor, default: []].append(sample)
    lock.unlock()
  }

  private func updateFlushTimer() {
    let needed = inFront && (wanted["accelerometer"] != nil || wanted["gyroscope"] != nil)
    if needed && flushTimer == nil {
      let timer = DispatchSource.makeTimerSource(queue: .main)
      timer.schedule(deadline: .now() + Self.flushInterval, repeating: Self.flushInterval)
      timer.setEventHandler { [weak self] in self?.flush() }
      flushTimer = timer
      timer.resume()
    } else if !needed, let timer = flushTimer {
      timer.cancel()
      flushTimer = nil
    }
  }

  private func flush() {
    lock.lock()
    let pending = buffers
    buffers.removeAll()
    lock.unlock()
    for sensor in ["accelerometer", "gyroscope"] {
      guard wanted[sensor] != nil, let samples = pending[sensor], !samples.isEmpty else { continue }
      emitter?(sensor, ["samples": samples])
    }
  }
}
