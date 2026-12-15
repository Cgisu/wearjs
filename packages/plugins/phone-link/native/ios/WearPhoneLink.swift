import Foundation
import WatchConnectivity

/// A failure of the phone link: a wear.js error code and the message, the
/// ones the PhoneLink failure table of @wearjs/plugin-phone-link lists for
/// the iPhone. `localizedDescription` is the message.
public struct WearPhoneLinkError: LocalizedError {
  /// The wear.js error codes the iPhone side fails with.
  public enum Code: String {
    case invalidArgument = "INVALID_ARGUMENT"
    case nativeError = "NATIVE_ERROR"
    case timeout = "TIMEOUT"
    case unavailable = "UNAVAILABLE"
  }

  public let code: Code
  public let message: String

  public var errorDescription: String? { message }

  static func fail(_ code: Code, _ message: String) -> WearPhoneLinkError {
    WearPhoneLinkError(code: code, message: message)
  }

  /// The code a WatchConnectivity error stands for.
  static func code(of error: Error) -> Code {
    switch (error as? WCError)?.code {
    case .notReachable?, .deviceNotPaired?, .watchAppNotInstalled?, .sessionNotActivated?,
      .sessionNotSupported?, .sessionInactive?:
      return .unavailable
    case .messageReplyTimedOut?, .transferTimedOut?: return .timeout
    case .payloadTooLarge?, .payloadUnsupportedTypes?, .invalidParameter?: return .invalidArgument
    default: return .nativeError
    }
  }

  /// The failure of a payload the codec cannot carry: one that is not a JSON
  /// object, or one larger than the limit.
  static func refusal(method: String, size: Int?) -> WearPhoneLinkError {
    let what = WearPhoneLinkCodec.noun(method)
    if let size = size {
      let limit = WearPhoneLinkCodec.maxPayloadBytes
      return .fail(.invalidArgument, "PhoneLink.\(method) failed: the \(what) is \(size) bytes as JSON; the limit is \(limit)")
    }
    return .fail(.invalidArgument, "PhoneLink.\(method) needs a \(what) that is a JSON object")
  }

  /// WatchConnectivity is missing on this device.
  static func notAvailable(method: String) -> WearPhoneLinkError {
    .fail(.unavailable, "PhoneLink.\(method) failed: WatchConnectivity is not available on this device")
  }
}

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
/// on the main queue. A failure is a `WearPhoneLinkError`.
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
  /// Called on the main queue when a message was stored in the inbox because
  /// `onMessage` is not set. Take the waiting messages with `takeQueued`, and
  /// acknowledge them with `ackQueued` once they are handled.
  public var onQueued: (() -> Void)?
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
  /// The messages not handed over yet. Only touched on the main queue.
  private let inbox = WearPhoneLinkInbox()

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
      finish(WearPhoneLinkError.refusal(method: "send", size: encoded.size))
      return
    }
    guard WCSession.isSupported(), WCSession.default.isReachable else {
      finish(WearPhoneLinkError.fail(.unavailable, "PhoneLink.send failed: the watch is not reachable"))
      return
    }
    WCSession.default.sendMessageData(
      data, replyHandler: { _ in finish(nil) },
      errorHandler: { error in
        finish(WearPhoneLinkError.fail(WearPhoneLinkError.code(of: error), "PhoneLink.send failed: \(error.localizedDescription)"))
      })
  }

  /// Publishes a context the watch app receives, now or when it next runs; a
  /// newer context replaces an older one that was not delivered yet.
  public func updateContext(_ context: [String: Any]) throws {
    let encoded = WearPhoneLinkCodec.encode(context, method: "updateContext")
    guard let data = encoded.data, let text = String(data: data, encoding: .utf8) else {
      throw WearPhoneLinkError.refusal(method: "updateContext", size: encoded.size)
    }
    guard WCSession.isSupported() else {
      throw WearPhoneLinkError.notAvailable(method: "updateContext")
    }
    do {
      try WCSession.default.updateApplicationContext(["json": text])
    } catch {
      throw WearPhoneLinkError.fail(WearPhoneLinkError.code(of: error), "PhoneLink.updateContext failed: \(error.localizedDescription)")
    }
  }

  /// Queues a message the watch app receives whenever it next runs, even when
  /// it is not reachable now. Throws when the message cannot be carried; it
  /// does not wait for delivery.
  public func transfer(_ message: [String: Any]) throws {
    let encoded = WearPhoneLinkCodec.encode(message, method: "transfer")
    guard let data = encoded.data, let text = String(data: data, encoding: .utf8) else {
      throw WearPhoneLinkError.refusal(method: "transfer", size: encoded.size)
    }
    guard WCSession.isSupported() else {
      throw WearPhoneLinkError.notAvailable(method: "transfer")
    }
    _ = WCSession.default.transferUserInfo(["id": WearPhoneLinkCodec.newQueueId(), "json": text])
  }

  /// The messages waiting in the inbox, in the order they were sent, given to
  /// `completion` on the main queue. Nothing is removed until `ackQueued`, so
  /// a message whose handling did not finish is taken again.
  public func takeQueued(_ completion: @escaping ([(id: String, message: [String: Any])]) -> Void) {
    DispatchQueue.main.async {
      completion(
        self.inbox.take().compactMap { entry in
          WearPhoneLinkCodec.decode(Data(entry.json.utf8)).map { (id: entry.id, message: $0) }
        })
    }
  }

  /// Removes handled messages from the inbox; ids it does not hold are ignored.
  public func ackQueued(_ ids: [String]) {
    DispatchQueue.main.async { self.inbox.ack(ids) }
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
      } else if self.inbox.add(id: id, json: text) {
        self.onQueued?()
      }
    }
  }

  /// Hands the waiting messages to `onMessage` in id order, removing each once
  /// it was handed over.
  private func drainInbox() {
    DispatchQueue.main.async {
      for entry in self.inbox.take() {
        guard let handler = self.onMessage else { return }
        if let message = WearPhoneLinkCodec.decode(Data(entry.json.utf8)) { handler(message) }
        self.inbox.ack([entry.id])
      }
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
