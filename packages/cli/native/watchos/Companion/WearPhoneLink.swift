import Foundation
import WatchConnectivity

/// The iPhone end of the wear.js phone link. The watch app (the PhoneLink
/// plugin of @wearjs/plugin-phone-link) talks to this class: it receives the
/// watch's messages and context, and sends messages and context back. The
/// iPhone app that wear.js generates uses it, and so can your own iPhone app:
/// this file is compiled into the Companion target, so `WearPhoneLink.shared`
/// is available to any Swift file in it.
///
/// A message and a context are JSON objects, carried as UTF-8 JSON of at most
/// 65536 bytes. Every live message from the watch is answered with an empty
/// reply, which is what lets the watch's `send` resolve. `transfer` queues a
/// message the system delivers whenever the watch app runs. The callbacks run
/// on the main queue.
public final class WearPhoneLink: NSObject, WCSessionDelegate {
  public static let shared = WearPhoneLink()

  /// Called for every message the watch sent, live or queued, on the main
  /// queue. A message can arrive while the app runs in the background, before
  /// any screen has set this: until it is set, messages wait in a stored inbox
  /// and are handed over in the order they were sent as soon as it is.
  public var onMessage: (([String: Any]) -> Void)? {
    didSet {
      if onMessage != nil { drainInbox() }
    }
  }
  /// A context the watch published, on the main queue. Also called once the
  /// session is active with the context the watch left while the app was
  /// closed.
  public var onContext: (([String: Any]) -> Void)?
  /// The watch app became reachable or unreachable, on the main queue. Also
  /// called once the session is active.
  public var onReachabilityChange: ((Bool) -> Void)?

  /// The message the watch sent most recently, if any. It is kept on disk: the
  /// system may end an app that a message woke in the background before anyone
  /// opens it.
  public private(set) var latestMessage: [String: Any]? = WearPhoneLink.storedMessage()

  private static let messageKey = "wearjs.phoneLink.latestMessage"
  private static let inboxKey = "wearjs.phoneLink.inbox"
  /// The most messages kept while no one listens; the lowest ids are dropped.
  private static let inboxCapacity = 100
  /// The messages not handed to `onMessage` yet (id to JSON text). Only
  /// touched on the main queue.
  private var inbox: [String: String] = WearPhoneLink.storedInbox()

  private static func storedInbox() -> [String: String] {
    guard let text = UserDefaults.standard.string(forKey: inboxKey),
      let stored = (try? JSONSerialization.jsonObject(with: Data(text.utf8))) as? [String: String]
    else { return [:] }
    return stored
  }

  private func saveInbox() {
    let data = try? JSONSerialization.data(withJSONObject: inbox, options: [.sortedKeys])
    UserDefaults.standard.set(
      data.flatMap { String(data: $0, encoding: .utf8) }, forKey: WearPhoneLink.inboxKey)
  }

  private static func storedMessage() -> [String: Any]? {
    guard let text = UserDefaults.standard.string(forKey: messageKey) else { return nil }
    return WearPhoneLinkCodec.decode(Data(text.utf8))
  }

  /// Whether the watch app can receive a message right now.
  public var isReachable: Bool {
    WCSession.isSupported() && WCSession.default.isReachable
  }

  /// The context the watch published most recently, if any.
  public var latestContext: [String: Any]? {
    guard WCSession.isSupported(),
      let text = WCSession.default.receivedApplicationContext["json"] as? String
    else { return nil }
    return WearPhoneLinkCodec.decode(Data(text.utf8))
  }

  /// Activates the session. Call it at launch; calling it again is harmless.
  public func activate() {
    guard WCSession.isSupported() else { return }
    let session = WCSession.default
    session.delegate = self
    session.activate()
  }

  /// Sends a message to the watch app. `completion` runs on the main queue
  /// with nil once the watch app has received it, or with the reason it did not.
  public func send(_ message: [String: Any], completion: ((Error?) -> Void)? = nil) {
    func finish(_ error: Error?) {
      guard let completion = completion else { return }
      DispatchQueue.main.async { completion(error) }
    }
    let encoded = WearPhoneLinkCodec.encode(message, method: "send")
    guard let data = encoded.data else {
      finish(WearPhoneLink.failure(encoded.error ?? "the message cannot be sent"))
      return
    }
    guard WCSession.isSupported(), WCSession.default.isReachable else {
      finish(WearPhoneLink.failure("the watch is not reachable"))
      return
    }
    WCSession.default.sendMessageData(
      data, replyHandler: { _ in finish(nil) }, errorHandler: { error in finish(error) })
  }

  /// Publishes a context the watch app receives, now or when it next runs; a
  /// newer context replaces an older one that was not delivered yet.
  public func updateContext(_ context: [String: Any]) throws {
    let encoded = WearPhoneLinkCodec.encode(context, method: "updateContext")
    guard let data = encoded.data, let text = String(data: data, encoding: .utf8) else {
      throw WearPhoneLink.failure(encoded.error ?? "the context cannot be sent")
    }
    guard WCSession.isSupported() else {
      throw WearPhoneLink.failure("WatchConnectivity is not available on this device")
    }
    try WCSession.default.updateApplicationContext(["json": text])
  }

  /// Queues a message the watch app receives whenever it next runs, even when
  /// it is not reachable now. Throws when the message cannot be carried; it
  /// does not wait for delivery.
  public func transfer(_ message: [String: Any]) throws {
    let encoded = WearPhoneLinkCodec.encode(message, method: "transfer")
    guard let data = encoded.data, let text = String(data: data, encoding: .utf8) else {
      throw WearPhoneLink.failure(encoded.error ?? "the message cannot be sent")
    }
    guard WCSession.isSupported() else {
      throw WearPhoneLink.failure("WatchConnectivity is not available on this device")
    }
    _ = WCSession.default.transferUserInfo(["id": WearPhoneLinkCodec.newQueueId(), "json": text])
  }

  private static func failure(_ reason: String) -> NSError {
    NSError(domain: "WearPhoneLink", code: 1, userInfo: [NSLocalizedDescriptionKey: reason])
  }

  // MARK: - WCSessionDelegate

  public func session(
    _ session: WCSession, activationDidCompleteWith activationState: WCSessionActivationState,
    error: Error?
  ) {
    guard activationState == .activated else { return }
    // The stored context exists only once the session is active.
    let context = latestContext
    let reachable = session.isReachable
    DispatchQueue.main.async {
      if let context = context { self.onContext?(context) }
      self.onReachabilityChange?(reachable)
    }
  }

  public func sessionDidBecomeInactive(_ session: WCSession) {}

  /// The user switched to another paired watch; a new session must be activated.
  public func sessionDidDeactivate(_ session: WCSession) {
    activate()
  }

  public func session(
    _ session: WCSession, didReceiveMessageData messageData: Data,
    replyHandler: @escaping (Data) -> Void
  ) {
    replyHandler(Data())
    deliverMessage(messageData)
  }

  public func session(_ session: WCSession, didReceiveMessageData messageData: Data) {
    deliverMessage(messageData)
  }

  /// A queued message from the watch, possibly delivered while the app runs in
  /// the background.
  public func session(_ session: WCSession, didReceiveUserInfo userInfo: [String: Any] = [:]) {
    guard let id = userInfo["id"] as? String, let json = userInfo["json"] as? String else { return }
    deliverMessage(Data(json.utf8), id: id)
  }

  private func deliverMessage(_ data: Data, id: String = WearPhoneLinkCodec.newQueueId()) {
    guard let object = WearPhoneLinkCodec.decode(data), let text = String(data: data, encoding: .utf8)
    else { return }
    UserDefaults.standard.set(text, forKey: WearPhoneLink.messageKey)
    DispatchQueue.main.async {
      self.latestMessage = object
      if let handler = self.onMessage {
        handler(object)
      } else if self.inbox[id] == nil {
        self.inbox[id] = text
        let excess = self.inbox.count - WearPhoneLink.inboxCapacity
        if excess > 0 {
          for key in self.inbox.keys.sorted().prefix(excess) { self.inbox[key] = nil }
        }
        self.saveInbox()
      }
    }
  }

  /// Hands the waiting messages to `onMessage` in id order, then forgets them.
  private func drainInbox() {
    DispatchQueue.main.async {
      guard !self.inbox.isEmpty else { return }
      let waiting = self.inbox.keys.sorted().compactMap { id in
        self.inbox[id].flatMap { WearPhoneLinkCodec.decode(Data($0.utf8)) }
      }
      self.inbox = [:]
      self.saveInbox()
      for message in waiting { self.onMessage?(message) }
    }
  }

  public func session(
    _ session: WCSession, didReceiveApplicationContext applicationContext: [String: Any]
  ) {
    guard let text = applicationContext["json"] as? String,
      let object = WearPhoneLinkCodec.decode(Data(text.utf8))
    else { return }
    DispatchQueue.main.async { self.onContext?(object) }
  }

  public func sessionReachabilityDidChange(_ session: WCSession) {
    let reachable = session.isReachable
    DispatchQueue.main.async { self.onReachabilityChange?(reachable) }
  }
}

__WEAR_TOKEN_PHONE_LINK_CODEC__