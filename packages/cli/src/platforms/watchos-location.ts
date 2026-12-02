/**
 * Swift source of the Location plugin on watchOS, generated into the shell
 * only when `capabilities.location` is on. Two CLLocationManager instances,
 * both created on the main thread with their delegate there: one for the
 * running updates and one for the one-shot getCurrentPosition calls, so a
 * single position never disturbs the updates. The one-shot manager uses
 * startUpdatingLocation with a deadline of the call's own instead of
 * requestLocation, whose internal timeout would conflict with timeoutMs.
 */

export const wearLocationSwift = `import CoreLocation
import Foundation
import WatchKit

/// The calls of the Location plugin (@wearjs/plugin-location). All state is
/// touched on the main queue, where the managers deliver to the delegate.
/// Location is for the app in front: updates stop when it leaves (what the
/// script asked for is kept and resumes on return) and a getCurrentPosition
/// still waiting is rejected.
final class WearLocation: NSObject, CLLocationManagerDelegate {
  static let shared = WearLocation()

  private struct Pending {
    let start: Date
    let accuracy: String
    let timer: DispatchSourceTimer
    let complete: (String?, String?) -> Void
  }

  /// Created on the main thread, with the delegate set there.
  private lazy var updatesManager: CLLocationManager = {
    let manager = CLLocationManager()
    manager.delegate = self
    return manager
  }()
  private lazy var currentManager: CLLocationManager = {
    let manager = CLLocationManager()
    manager.delegate = self
    return manager
  }()

  private var pending: [Int: Pending] = [:]
  private var nextId = 0
  private var permissionWaiters: [(String?, String?) -> Void] = []
  /// What startUpdates asked for; kept while the app is away.
  private var updatesOptions: (accuracy: String, distanceFilter: Double)?
  private var available = true
  private var inFront = true
  private var emitter: ((String, [String: Any]) -> Void)?

  private override init() {
    super.init()
    let center = NotificationCenter.default
    center.addObserver(
      forName: WKApplication.willResignActiveNotification, object: nil, queue: .main
    ) { [weak self] _ in self?.setFront(false) }
    center.addObserver(
      forName: WKApplication.didBecomeActiveNotification, object: nil, queue: .main
    ) { [weak self] _ in self?.setFront(true) }
  }

  /// Called by the runtime when it registers the plugin. A new script starts
  /// without updates and without waiting calls: the old one is gone.
  func attach(_ emit: @escaping (String, [String: Any]) -> Void) {
    DispatchQueue.main.async {
      self.emitter = emit
      self.updatesOptions = nil
      self.updatesManager.stopUpdatingLocation()
      for (_, call) in self.pending { call.timer.cancel() }
      self.pending.removeAll()
      self.currentManager.stopUpdatingLocation()
      self.permissionWaiters.removeAll()
      // Inactive at launch still counts as in front; leaving is signalled by
      // willResignActive.
      self.inFront = WKApplication.shared().applicationState != .background
    }
  }

  static func json(_ object: [String: Any]) -> String {
    (try? JSONSerialization.data(
      withJSONObject: object, options: [.sortedKeys, .withoutEscapingSlashes]))
      .flatMap { String(data: $0, encoding: .utf8) } ?? "{}"
  }

  static func desiredAccuracy(_ accuracy: String) -> CLLocationAccuracy {
    accuracy == "high" ? kCLLocationAccuracyBest : kCLLocationAccuracyHundredMeters
  }

  static func position(_ location: CLLocation) -> [String: Any] {
    var position: [String: Any] = [
      "latitude": location.coordinate.latitude,
      "longitude": location.coordinate.longitude,
      "accuracy": location.horizontalAccuracy,
      "timestamp": Int64((location.timestamp.timeIntervalSince1970 * 1000).rounded()),
    ]
    if location.verticalAccuracy > 0 {
      position["altitude"] = location.altitude
      position["altitudeAccuracy"] = location.verticalAccuracy
    }
    if location.speed >= 0 { position["speed"] = location.speed }
    if location.course >= 0 { position["heading"] = location.course }
    return position
  }

  // MARK: - plugin calls

  func handle(method: String, argsJson: String, complete: @escaping (String?, String?) -> Void) {
    let args =
      (try? JSONSerialization.jsonObject(with: Data(argsJson.utf8)) as? [String: Any]) ?? [:]
    DispatchQueue.main.async {
      switch method {
      case "checkPermissions": complete(Self.json(self.permission()), nil)
      case "requestPermissions": self.requestPermissions(complete)
      case "getCurrentPosition":
        self.whenReady(method, complete) { self.getCurrentPosition(args, complete) }
      case "startUpdates":
        self.whenReady(method, complete) { self.startUpdates(args, complete) }
      case "stopUpdates": self.stopUpdates(complete)
      default: complete(nil, "Location.\\(method) is not supported")
      }
    }
  }

  // MARK: - permission

  private func permission() -> [String: Any] {
    let manager = updatesManager
    switch manager.authorizationStatus {
    case .denied, .restricted: return ["location": "denied", "precise": false]
    case .authorizedWhenInUse, .authorizedAlways:
      return ["location": "granted", "precise": manager.accuracyAuthorization == .fullAccuracy]
    default: return ["location": "prompt", "precise": false]
    }
  }

  private var granted: Bool {
    (permission()["location"] as? String) == "granted"
  }

  private func requestPermissions(_ complete: @escaping (String?, String?) -> Void) {
    guard updatesManager.authorizationStatus == .notDetermined else {
      complete(Self.json(permission()), nil)
      return
    }
    // Answered from locationManagerDidChangeAuthorization once the user chose.
    permissionWaiters.append(complete)
    if permissionWaiters.count == 1 { updatesManager.requestWhenInUseAuthorization() }
  }

  func locationManagerDidChangeAuthorization(_ manager: CLLocationManager) {
    guard manager.authorizationStatus != .notDetermined, !permissionWaiters.isEmpty else { return }
    let waiters = permissionWaiters
    permissionWaiters.removeAll()
    let answer = Self.json(permission())
    for complete in waiters { complete(answer, nil) }
  }

  /// Location off first, then missing permission; the service state is asked
  /// off the main thread because the call can block.
  private func whenReady(
    _ method: String, _ complete: @escaping (String?, String?) -> Void,
    _ then: @escaping () -> Void
  ) {
    DispatchQueue.global().async {
      let on = CLLocationManager.locationServicesEnabled()
      DispatchQueue.main.async {
        if !on {
          complete(nil, "Location.\\(method) failed: location is off")
        } else if !self.granted {
          complete(nil, "Location.\\(method) failed: call requestPermissions first")
        } else {
          then()
        }
      }
    }
  }

  // MARK: - one position

  private func getCurrentPosition(
    _ args: [String: Any], _ complete: @escaping (String?, String?) -> Void
  ) {
    guard inFront else {
      complete(nil, "Location.getCurrentPosition failed: the app left the front")
      return
    }
    let accuracy = (args["accuracy"] as? String) == "high" ? "high" : "balanced"
    let timeoutMs = max(1, (args["timeoutMs"] as? NSNumber)?.intValue ?? 30000)
    let maxAgeMs = (args["maxAgeMs"] as? NSNumber)?.doubleValue ?? 0
    if maxAgeMs > 0 {
      let known = [updatesManager.location, currentManager.location].compactMap { $0 }.filter {
        $0.horizontalAccuracy >= 0 && Date().timeIntervalSince($0.timestamp) * 1000 <= maxAgeMs
      }
      if let latest = known.max(by: { $0.timestamp < $1.timestamp }) {
        complete(Self.json(Self.position(latest)), nil)
        return
      }
    }
    let id = nextId
    nextId += 1
    let timer = DispatchSource.makeTimerSource(queue: .main)
    timer.schedule(deadline: .now() + .milliseconds(timeoutMs))
    timer.setEventHandler { [weak self] in
      self?.finish(id, nil, "Location.getCurrentPosition failed: no position within \\(timeoutMs) ms")
    }
    pending[id] = Pending(start: Date(), accuracy: accuracy, timer: timer, complete: complete)
    timer.resume()
    currentManager.desiredAccuracy = pending.values.contains { $0.accuracy == "high" }
      ? Self.desiredAccuracy("high") : Self.desiredAccuracy("balanced")
    currentManager.distanceFilter = kCLDistanceFilterNone
    currentManager.startUpdatingLocation()
  }

  private func finish(_ id: Int, _ result: String?, _ error: String?) {
    guard let call = pending.removeValue(forKey: id) else { return }
    call.timer.cancel()
    if pending.isEmpty { currentManager.stopUpdatingLocation() }
    call.complete(result, error)
  }

  // MARK: - updates

  private func startUpdates(_ args: [String: Any], _ complete: @escaping (String?, String?) -> Void) {
    let accuracy = (args["accuracy"] as? String) == "high" ? "high" : "balanced"
    let distanceFilter = max(0, (args["distanceFilter"] as? NSNumber)?.doubleValue ?? 0)
    updatesOptions = (accuracy, distanceFilter)
    available = true
    if inFront { runUpdates() }
    complete(nil, nil)
  }

  private func runUpdates() {
    guard let options = updatesOptions else { return }
    updatesManager.desiredAccuracy = Self.desiredAccuracy(options.accuracy)
    updatesManager.distanceFilter =
      options.distanceFilter > 0 ? options.distanceFilter : kCLDistanceFilterNone
    updatesManager.startUpdatingLocation()
  }

  private func stopUpdates(_ complete: @escaping (String?, String?) -> Void) {
    updatesOptions = nil
    updatesManager.stopUpdatingLocation()
    complete(nil, nil)
  }

  private func setAvailable(_ value: Bool) {
    guard updatesOptions != nil, available != value else { return }
    available = value
    emitter?("availability", ["available": value])
  }

  // MARK: - front and back

  private func setFront(_ front: Bool) {
    guard front != inFront else { return }
    inFront = front
    if front {
      runUpdates()
    } else {
      updatesManager.stopUpdatingLocation()
      currentManager.stopUpdatingLocation()
      for id in Array(pending.keys) {
        finish(id, nil, "Location.getCurrentPosition failed: the app left the front")
      }
    }
  }

  // MARK: - CLLocationManagerDelegate

  func locationManager(_ manager: CLLocationManager, didUpdateLocations locations: [CLLocation]) {
    let fixes = locations.filter { $0.horizontalAccuracy >= 0 }
    if manager === updatesManager {
      guard updatesOptions != nil else { return }
      for fix in fixes {
        setAvailable(true)
        emitter?("position", Self.position(fix))
      }
    } else if manager === currentManager {
      for (id, call) in pending {
        if let fix = fixes.last(where: { $0.timestamp >= call.start }) {
          finish(id, Self.json(Self.position(fix)), nil)
        }
      }
    }
  }

  func locationManager(_ manager: CLLocationManager, didFailWithError error: Error) {
    guard let code = (error as? CLError)?.code else { return }
    if code == .denied {
      if manager === currentManager {
        for id in Array(pending.keys) {
          finish(id, nil, "Location.getCurrentPosition failed: call requestPermissions first")
        }
      } else {
        setAvailable(false)
        updatesOptions = nil
        updatesManager.stopUpdatingLocation()
      }
    } else if code == .locationUnknown, manager === updatesManager {
      // A one-shot call keeps waiting; the updates report the lost fix.
      setAvailable(false)
    }
  }
}
`
