import Foundation
import UserNotifications
//#wear if push
import WatchKit
//#wear end

/// The notification center's delegate and the calls of the Notifications
/// plugin (@wearjs/plugin-notifications). The app delegate sets it as the
/// center's delegate when the app finishes launching; the center keeps its
/// delegate weakly, so the static instance keeps it alive.
final class WearNotifications: NSObject, UNUserNotificationCenterDelegate {
  static let shared = WearNotifications()

  /// The most notifications an app may have pending; the same text as the JS plugin.
  static let pendingLimit = 64
  /// The most chosen actions held until the script takes them; the oldest is dropped.
  static let heldLimit = 20
  /// The category definitions kept across launches, newest last. The shell's
  /// own keys use the "wearjs." prefix: "wear." belongs to the Storage plugin,
  /// whose clear() removes every key that starts with it.
  static let categoriesKey = "wearjs.notifications.categories"

  /// The code a UserNotifications error stands for, else that of a Foundation error.
  static func code(of error: Error) -> WearErrorCode {
    (error as? UNError)?.code == .notificationsNotAllowed ? .permissionDenied : WearErrorCode.of(error)
  }
  private static let categoryLimit = 32

  private let queue = DispatchQueue(label: "wear-notifications")
  private var held: [[String: Any]] = []
  private var emitter: (() -> Void)?
//#wear if push
  /// The latest device token of this process, hex encoded. On `queue`.
  private var pushToken: String?
  /// Calls of registerForPush waiting for the push service. On `queue`.
  private var pushWaiters: [WearCompletion] = []
  private var pushTimeout: DispatchWorkItem?
  /// Seconds a call waits for the push service; the first registration after an install can take minutes.
  static let pushTimeoutSeconds = 300
  /// The push categories of the last registerForPush that named any, as the
  /// JSON text of `[{ name, actions }]`. Each category's identifier is its name.
  static let pushCategoriesKey = "wearjs.notifications.pushCategories"

//#wear end

  private var center: UNUserNotificationCenter { UNUserNotificationCenter.current() }

  // MARK: - app wiring

  /// Called when the app finishes launching: becomes the center's delegate and
  /// registers the categories of earlier launches, so the buttons of a
  /// notification scheduled before the app was terminated still work, and
  /// those of the push categories, which a push can name at any time.
  func activate() {
    center.delegate = self
    queue.async {
      var stored = self.storedCategories().map { Self.category(id: $0.id, actions: $0.actions) }
//#wear if push
      stored += self.storedPushCategories().compactMap { entry in
        (entry["name"] as? String).map { Self.category(id: $0, actions: Self.actionList(entry)) }
      }
//#wear end
      guard !stored.isEmpty else { return }
      self.center.getNotificationCategories { existing in
        self.queue.async { self.center.setNotificationCategories(Self.merged(existing, stored)) }
      }
    }
  }

  /// Called by the runtime when it registers the plugin. The callback tells
  /// the script that an action is waiting; actions held before are announced.
  func attach(_ emit: @escaping () -> Void) {
    queue.async {
      self.emitter = emit
      if !self.held.isEmpty { emit() }
    }
  }

  // MARK: - UNUserNotificationCenterDelegate

  /// Without this the system does not show a notification while the app is in front.
  func userNotificationCenter(
    _ center: UNUserNotificationCenter, willPresent notification: UNNotification,
    withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void
  ) {
    let priority = Self.payload(of: notification.request.content.userInfo)?["priority"] as? String
    completionHandler(priority == "low" ? [.list] : [.banner, .list, .sound])
  }

  func userNotificationCenter(
    _ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse,
    withCompletionHandler completionHandler: @escaping () -> Void
  ) {
    defer { completionHandler() }
    let actionId: String
    switch response.actionIdentifier {
    case UNNotificationDefaultActionIdentifier: actionId = "tap"
    case UNNotificationDismissActionIdentifier: return
    case let identifier:
      // The identifier is "<category id>|<action id>".
      if let bar = identifier.firstIndex(of: "|") {
        actionId = String(identifier[identifier.index(after: bar)...])
      } else {
        actionId = identifier
      }
    }
    let request = response.notification.request
    let payload = Self.payload(of: request.content.userInfo)
    let data = payload?["data"] as? [String: Any] ?? [:]
    let id = payload?["id"] as? String ?? request.identifier
    // An open request for every choice: the place is the chosen button's
    // `open`, else the notification's; without one it names no place. The
    // action event below still fires.
    var buttons = payload?["actions"] as? [[String: Any]]
//#wear if push
    // A pushed notification names its category; the buttons are the app's.
    if buttons == nil, let name = payload?["category"] as? String {
      buttons = storedPushCategories().first { $0["name"] as? String == name }?["actions"] as? [[String: Any]]
    }
//#wear end
    let chosen = buttons?.first { $0["id"] as? String == actionId }
    let place = (chosen?["open"] as? [String: Any]) ?? (payload?["open"] as? [String: Any])
    WearOpen.shared.submit(
      source: "notification", route: place?["route"] as? String,
      params: place?["params"] as? [String: Any] ?? [:],
      detail: ["id": id, "actionId": actionId, "data": data])
    queue.async {
      self.held.append(["id": id, "actionId": actionId, "data": data])
      if self.held.count > Self.heldLimit { self.held.removeFirst(self.held.count - Self.heldLimit) }
      self.emitter?()
    }
  }

  // MARK: - plugin calls

  func handle(method: String, argsJson: String, complete: @escaping WearCompletion) {
    let args =
      (try? JSONSerialization.jsonObject(with: Data(argsJson.utf8)) as? [String: Any]) ?? [:]
    switch method {
    case "checkPermissions": permission(request: false, complete)
    case "requestPermissions": permission(request: true, complete)
    case "schedule": schedule(args["notifications"] as? [[String: Any]] ?? [], complete)
    case "cancel":
      let ids = (args["ids"] as? [String] ?? []).flatMap { WearNotificationRepeat.identifiers(of: $0) }
      center.removePendingNotificationRequests(withIdentifiers: ids)
      center.removeDeliveredNotifications(withIdentifiers: ids)
      complete(.ok)
    case "getPending": getPending(complete)
//#wear if push
    case "registerForPush": registerForPush(args["categories"] as? [[String: Any]], complete)
//#wear else
    case "registerForPush":
      complete(.fail(.disabled, "Notifications.registerForPush is disabled: set \"capabilities\": { \"push\": true } in wear.config.json and run wear sync"))
//#wear end
    case "takeActions":
      queue.async {
        let actions = self.held
        self.held = []
        complete(.json(Self.json(["actions": actions])))
      }
    default: complete(.fail(.notImplemented, "Notifications.\(method) is not supported"))
    }
  }

  private func permission(request: Bool, _ complete: @escaping WearCompletion) {
    let answer = {
      self.center.getNotificationSettings { settings in
        let display: String
        switch settings.authorizationStatus {
        case .notDetermined: display = "prompt"
        case .denied: display = "denied"
        default: display = "granted"
        }
        complete(.json(Self.json(["display": display])))
      }
    }
    guard request else { return answer() }
    center.requestAuthorization(options: [.alert, .sound]) { _, error in
      if let error = error {
        complete(.fail(Self.code(of: error), "Notifications.requestPermissions failed: \(error.localizedDescription)"))
      } else {
        answer()
      }
    }
  }

  private func schedule(_ notifications: [[String: Any]], _ complete: @escaping WearCompletion) {
    center.getPendingNotificationRequests { pending in
      self.queue.async {
        let nowMs = Date().timeIntervalSince1970 * 1000
        let ids = Set(notifications.compactMap { $0["id"] as? String })
        // A repeat on some weekdays is a request, and a place, for each of them.
        let kept = pending.filter { !ids.contains(WearNotificationRepeat.id(in: $0.identifier)) }.count
        let later = notifications.reduce(0) { count, notification in
          let repeats = WearNotificationRepeat.triggers(of: notification, id: "")?.count
          return count + (repeats ?? (Self.at(notification) > nowMs ? 1 : 0))
        }
        if kept + later > Self.pendingLimit {
          complete(.fail(.invalidArgument, "Notifications.schedule failed: at most 64 notifications can be pending"))
          return
        }
        // The categories are set before the requests are added, so the buttons exist when one shows.
        self.registerCategories(for: notifications) { self.queue.async { self.add(notifications, nowMs: nowMs, complete) } }
      }
    }
  }

  /// Replaces and adds the requests. On `queue`.
  private func add(_ notifications: [[String: Any]], nowMs: Double, _ complete: @escaping WearCompletion) {
    let group = DispatchGroup()
    var failure: WearResult?
    for notification in notifications {
      guard let id = notification["id"] as? String else { continue }
      let earlier = WearNotificationRepeat.identifiers(of: id)
      center.removePendingNotificationRequests(withIdentifiers: earlier)
      center.removeDeliveredNotifications(withIdentifiers: earlier)
      for request in Self.requests(for: notification, id: id, nowMs: nowMs) {
        group.enter()
        center.add(request) { error in
          self.queue.async {
            if let error = error, failure == nil {
              failure = .fail(Self.code(of: error), "Notifications.schedule failed: \(error.localizedDescription)")
            }
            group.leave()
          }
        }
      }
    }
    group.notify(queue: queue) {
      if let failure = failure {
        complete(failure)
      } else {
        complete(.json(Self.json(["ids": notifications.compactMap { $0["id"] as? String }])))
      }
    }
  }

  /// One entry for each notification; `at` of one that repeats is the next time any of its requests is due.
  private func getPending(_ complete: @escaping WearCompletion) {
    center.getPendingNotificationRequests { pending in
      var notifications: [String: [String: Any]] = [:]
      for request in pending {
        guard var notification = Self.payload(of: request.content.userInfo) else { continue }
        let id = WearNotificationRepeat.id(in: request.identifier)
        if let next = (request.trigger as? UNCalendarNotificationTrigger)?.nextTriggerDate() {
          let at = (next.timeIntervalSince1970 * 1000).rounded()
          notification["at"] = notifications[id].map { min(Self.at($0), at) } ?? at
        }
        notifications[id] = notification
      }
      let sorted = notifications.values.sorted { Self.at($0) < Self.at($1) }
      complete(.json(Self.json(["notifications": sorted])))
    }
  }

//#wear if push

  // MARK: - push

  /// Called by the app delegate with the token the push service issued. The
  /// token is hex encoded, kept for this process, and written for tools.
  func pushRegistered(token: Data) {
    let hex = token.map { String(format: "%02x", $0) }.joined()
    queue.async {
      self.pushToken = hex
      self.writePushToken(hex)
      self.finishPush(.json(Self.json(["token": hex, "platform": "apns", "environment": Self.pushEnvironment])))
    }
  }

  /// Called by the app delegate when registration failed.
  func pushFailed(_ error: Error) {
    queue.async {
      self.finishPush(.fail(Self.code(of: error), "Notifications.registerForPush failed: \(error.localizedDescription)"))
    }
  }

  private static var pushEnvironment: String {
    #if DEBUG
    return "development"
    #else
    return "production"
    #endif
  }

  /// Answers at once when a token arrived in this process; otherwise asks the
  /// system to register and answers when a callback arrives.
  /// Sets the push categories when the call names any, then asks for the token.
  private func registerForPush(_ categories: [[String: Any]]?, _ complete: @escaping WearCompletion) {
    guard let categories = categories else { return requestToken(complete) }
    queue.async { self.setPushCategories(categories) { self.requestToken(complete) } }
  }

  /// Replaces the push categories of an earlier call with these and keeps them
  /// for the next launch; the categories of scheduled notifications stay. `done`
  /// runs once they are set. On `queue`.
  private func setPushCategories(_ categories: [[String: Any]], done: @escaping () -> Void) {
    let earlier = Set(storedPushCategories().compactMap { $0["name"] as? String })
    UserDefaults.standard.set(Self.json(categories), forKey: Self.pushCategoriesKey)
    let added = categories.compactMap { entry in
      (entry["name"] as? String).map { Self.category(id: $0, actions: Self.actionList(entry)) }
    }
    center.getNotificationCategories { existing in
      self.center.setNotificationCategories(
        Self.merged(existing.filter { !earlier.contains($0.identifier) }, added))
      done()
    }
  }

  /// The push categories kept by the last call that named any.
  private func storedPushCategories() -> [[String: Any]] {
    guard let text = UserDefaults.standard.string(forKey: Self.pushCategoriesKey) else { return [] }
    return (try? JSONSerialization.jsonObject(with: Data(text.utf8))) as? [[String: Any]] ?? []
  }

  private func requestToken(_ complete: @escaping WearCompletion) {
    queue.async {
      if let token = self.pushToken {
        complete(.json(Self.json(["token": token, "platform": "apns", "environment": Self.pushEnvironment])))
        return
      }
      self.pushWaiters.append(complete)
      guard self.pushWaiters.count == 1 else { return }
      let timeout = DispatchWorkItem {
        self.finishPush(
          .fail(.timeout, "Notifications.registerForPush failed: no answer from the push service within \(Self.pushTimeoutSeconds) seconds"))
      }
      self.pushTimeout = timeout
      self.queue.asyncAfter(deadline: .now() + .seconds(Self.pushTimeoutSeconds), execute: timeout)
      DispatchQueue.main.async { WKApplication.shared().registerForRemoteNotifications() }
    }
  }

  /// Completes every waiting call once. On `queue`.
  private func finishPush(_ result: WearResult) {
    pushTimeout?.cancel()
    pushTimeout = nil
    let waiters = pushWaiters
    pushWaiters = []
    for waiter in waiters { waiter(result) }
  }

  /// Library/Application Support/wearjs/push-token.json, rewritten at every registration. On `queue`.
  private func writePushToken(_ hex: String) {
    guard
      let base = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first
    else { return }
    let folder = base.appendingPathComponent("wearjs", isDirectory: true)
    let record: [String: Any] = [
      "token": hex,
      "environment": Self.pushEnvironment,
      "topic": Bundle.main.bundleIdentifier ?? "",
      "updated": Int64(Date().timeIntervalSince1970 * 1000),
    ]
    do {
      try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
      try Data(Self.json(record).utf8).write(
        to: folder.appendingPathComponent("push-token.json"), options: .atomic)
    } catch {}
  }
//#wear end

  // MARK: - notifications

  /// One request, or one for each weekday of a repeat.
  private static func requests(for notification: [String: Any], id: String, nowMs: Double) -> [UNNotificationRequest] {
    let priority = notification["priority"] as? String ?? "default"
    let content = UNMutableNotificationContent()
    content.title = notification["title"] as? String ?? ""
    content.body = notification["body"] as? String ?? ""
    content.sound = priority == "low" ? nil : .default
    switch priority {
    case "low": content.interruptionLevel = .passive
    case "high": content.interruptionLevel = .timeSensitive
    default: content.interruptionLevel = .active
    }
    content.userInfo = ["wearjs": json(notification)]
    let actions = actionList(notification)
    if !actions.isEmpty { content.categoryIdentifier = categoryId(for: actions) }
    if let triggers = WearNotificationRepeat.triggers(of: notification, id: id) {
      return triggers.map {
        UNNotificationRequest(
          identifier: $0.identifier, content: content,
          trigger: UNCalendarNotificationTrigger(dateMatching: $0.date, repeats: true))
      }
    }
    let at = Self.at(notification)
    let trigger: UNNotificationTrigger? =
      at <= nowMs ? nil : UNTimeIntervalNotificationTrigger(timeInterval: max(1, (at - nowMs) / 1000), repeats: false)
    return [UNNotificationRequest(identifier: id, content: content, trigger: trigger)]
  }

  private static func at(_ notification: [String: Any]) -> Double {
    (notification["at"] as? NSNumber)?.doubleValue ?? 0
  }

  /// The notification as scheduled, read back from the request's userInfo.
  private static func payload(of userInfo: [AnyHashable: Any]) -> [String: Any]? {
    guard let text = userInfo["wearjs"] as? String else { return nil }
    return (try? JSONSerialization.jsonObject(with: Data(text.utf8))) as? [String: Any]
  }

  // MARK: - categories

  private static func actionList(_ notification: [String: Any]) -> [(id: String, title: String)] {
    (notification["actions"] as? [[String: Any]] ?? []).compactMap {
      guard let id = $0["id"] as? String, let title = $0["title"] as? String else { return nil }
      return (id, title)
    }
  }

  /// "wearjs." and the FNV-1a hash of the action ids and titles: the same list
  /// is the same category, in every launch.
  private static func categoryId(for actions: [(id: String, title: String)]) -> String {
    var hash: UInt32 = 2166136261
    for byte in actions.map({ "\($0.id)\u{1}\($0.title)" }).joined(separator: "\u{2}").utf8 {
      hash = (hash ^ UInt32(byte)) &* 16777619
    }
    return "wearjs." + String(hash, radix: 16)
  }

  /// Every action's identifier is "<category id>|<action id>", unique across categories.
  private static func category(id: String, actions: [(id: String, title: String)]) -> UNNotificationCategory {
    UNNotificationCategory(
      identifier: id,
      actions: actions.map {
        UNNotificationAction(identifier: id + "|" + $0.id, title: $0.title, options: [.foreground])
      },
      intentIdentifiers: [], options: [])
  }

  /// Registers the categories of these notifications with the ones already
  /// set, and keeps their definitions for the next launch; `done` runs once they
  /// are set. On `queue`.
  private func registerCategories(for notifications: [[String: Any]], done: @escaping () -> Void) {
    var wanted: [(id: String, actions: [(id: String, title: String)])] = []
    for notification in notifications {
      let actions = Self.actionList(notification)
      let id = Self.categoryId(for: actions)
      if !actions.isEmpty && !wanted.contains(where: { $0.id == id }) { wanted.append((id, actions)) }
    }
    guard !wanted.isEmpty else { return done() }
    var stored = storedCategories().filter { old in !wanted.contains { $0.id == old.id } }
    stored.append(contentsOf: wanted)
    if stored.count > Self.categoryLimit { stored.removeFirst(stored.count - Self.categoryLimit) }
    UserDefaults.standard.set(
      stored.map { ["id": $0.id, "actions": $0.actions.map { ["id": $0.id, "title": $0.title] }] },
      forKey: Self.categoriesKey)
    center.getNotificationCategories { existing in
      self.center.setNotificationCategories(
        Self.merged(existing, wanted.map { Self.category(id: $0.id, actions: $0.actions) }))
      done()
    }
  }

  /// The categories already set, with those of `added` replacing any of the same identifier.
  private static func merged(_ existing: Set<UNNotificationCategory>, _ added: [UNNotificationCategory])
    -> Set<UNNotificationCategory>
  {
    let ids = Set(added.map { $0.identifier })
    return existing.filter { !ids.contains($0.identifier) }.union(added)
  }

  private func storedCategories() -> [(id: String, actions: [(id: String, title: String)])] {
    let list = UserDefaults.standard.array(forKey: Self.categoriesKey) as? [[String: Any]] ?? []
    return list.compactMap { entry in
      guard let id = entry["id"] as? String else { return nil }
      let actions = (entry["actions"] as? [[String: String]] ?? []).compactMap { action -> (id: String, title: String)? in
        guard let actionId = action["id"], let title = action["title"] else { return nil }
        return (actionId, title)
      }
      return (id, actions)
    }
  }

  static func json(_ object: Any) -> String {
    guard JSONSerialization.isValidJSONObject(object),
      let data = try? JSONSerialization.data(withJSONObject: object),
      let text = String(data: data, encoding: .utf8)
    else { return "{}" }
    return text
  }
}
