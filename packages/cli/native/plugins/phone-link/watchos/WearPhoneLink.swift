import Foundation
import WatchConnectivity

__WEAR_TOKEN_PHONE_LINK_CODEC__
/// The queued messages the watch has received and the app has not
/// acknowledged: id to the JSON text of the message. Pure value logic, so the
/// rules are in one place; the source stores it in a file.
struct WearPhoneLinkInbox {
  /// The most messages kept; the lowest ids are dropped beyond it.
  static let capacity = 100

  private(set) var entries: [String: String]

  init(entries: [String: String] = [:]) {
    self.entries = entries
  }

  /// Adds a message unless its id is known. True when the inbox changed.
  mutating func add(id: String, json: String) -> Bool {
    guard entries[id] == nil else { return false }
    entries[id] = json
    let excess = entries.count - WearPhoneLinkInbox.capacity
    if excess > 0 {
      for key in entries.keys.sorted().prefix(excess) { entries[key] = nil }
    }
    return true
  }

  /// Removes the ids that are present; unknown ids are ignored.
  mutating func remove(_ ids: [String]) {
    for id in ids { entries[id] = nil }
  }

  /// The messages in id order, which is the order they were sent in.
  var ordered: [(id: String, json: String)] {
    entries.keys.sorted().map { (id: $0, json: entries[$0] ?? "{}") }
  }
}

/// Owns the watch's WCSession and answers the PhoneLink plugin: `send`,
/// `transfer`, `takeQueued`, `ackQueued`,
/// `updateContext` and `isReachable`. One instance serves the whole process.
/// The app activates the session at launch, before the runtime exists, so a
/// message that wakes the app is not lost; the runtime attaches its event
/// emitter when it registers the plugin.
///
/// WatchConnectivity calls its delegate on arbitrary queues. Every change of
/// state happens on `queue`; events leave through `emitter` (the runtime's
/// emitPluginEvent), and answers through the `complete` closure of the call,
/// which the runtime drops when the script that asked has been replaced.
final class WearPhoneLinkSource: NSObject, WCSessionDelegate {
  static let shared = WearPhoneLinkSource()

  /// The code a WatchConnectivity error stands for, else that of a Foundation error.
  static func code(of error: Error) -> WearErrorCode {
    switch (error as? WCError)?.code {
    case .notReachable?, .deviceNotPaired?, .companionAppNotInstalled?, .sessionNotActivated?,
      .sessionNotSupported?, .sessionInactive?:
      return .unavailable
    case .messageReplyTimedOut?, .transferTimedOut?: return .timeout
    case .payloadTooLarge?, .payloadUnsupportedTypes?, .invalidParameter?: return .invalidArgument
    default: return WearErrorCode.of(error)
    }
  }

  /// The failure of a payload the codec cannot carry: one that is not a JSON
  /// object, or one larger than the limit. The texts are the codec's, which
  /// the companion app reports as well.
  static func refusal(method: String, size: Int?) -> WearResult {
    let what = WearPhoneLinkCodec.noun(method)
    if let size = size {
      let limit = WearPhoneLinkCodec.maxPayloadBytes
      return .fail(.invalidArgument, "PhoneLink.\(method) failed: the \(what) is \(size) bytes as JSON; the limit is \(limit)")
    }
    return .fail(.invalidArgument, "PhoneLink.\(method) needs a \(what) that is a JSON object")
  }

  private let queue = DispatchQueue(label: "wear-phone-link")
  private var emitter: ((String, [String: Any]) -> Void)?
  private var activated = false
  /// The context the phone left while the app was closed is announced once
  /// when both the session and the emitter exist, and again with the first
  /// call of a new script, which was not listening yet.
  private var contextPending = true
  private var announceOnCall = false
  private var inbox: WearPhoneLinkInbox?

  /// The queued messages survive the process in this file.
  private static let inboxURL: URL? = FileManager.default
    .urls(for: .applicationSupportDirectory, in: .userDomainMask).first?
    .appendingPathComponent("wearjs/phone-link-inbox.json")

  // MARK: - plugin wiring

  /// Activates the session. Safe to call again.
  func activate() {
    queue.async {
      guard WCSession.isSupported() else { return }
      let session = WCSession.default
      session.delegate = self
      session.activate()
    }
  }

  /// Called by the runtime when it registers the plugin.
  func attach(_ emit: @escaping (String, [String: Any]) -> Void) {
    queue.async {
      self.emitter = emit
      self.announceReceivedContext()
    }
  }

  /// Runs `done` on the main queue after the work queued so far, such as the
  /// writes of the inbox, has finished.
  func afterWrites(_ done: @escaping () -> Void) {
    queue.async { done() }
  }

  func handle(method: String, argsJson: String, complete: @escaping WearCompletion) {
    let args =
      (try? JSONSerialization.jsonObject(with: Data(argsJson.utf8)) as? [String: Any]) ?? [:]
    queue.async {
      if self.announceOnCall {
        self.announceOnCall = false
        self.announceReceivedContext(force: true)
      }
      guard WCSession.isSupported() else {
        complete(.fail(.unavailable, "PhoneLink.\(method) failed: WatchConnectivity is not available on this device"))
        return
      }
      let session = WCSession.default
      switch method {
      case "send": self.send(args["message"], session, complete)
      case "transfer": self.transfer(args["message"], session, complete)
      case "takeQueued": self.takeQueued(complete)
      case "ackQueued": self.ackQueued(args["ids"], complete)
      case "updateContext": self.updateContext(args["context"], session, complete)
      case "isReachable":
        complete(.json(WearPhoneLinkCodec.json(["reachable": session.isReachable])))
      default: complete(.fail(.notImplemented, "PhoneLink.\(method) is not supported"))
      }
    }
  }

  private func emit(_ event: String, _ data: [String: Any]) {
    emitter?(event, data)
  }

  // MARK: - calls

  private func send(
    _ message: Any?, _ session: WCSession, _ complete: @escaping WearCompletion
  ) {
    let encoded = WearPhoneLinkCodec.encode(message, method: "send")
    guard let data = encoded.data else {
      complete(Self.refusal(method: "send", size: encoded.size))
      return
    }
    // Checked before sending: without it the system would queue or fail late.
    guard session.isReachable else {
      complete(.fail(.unavailable, "PhoneLink.send failed: the phone is not reachable"))
      return
    }
    session.sendMessageData(
      data,
      replyHandler: { _ in complete(.ok) },
      errorHandler: { error in
        complete(.fail(Self.code(of: error), "PhoneLink.send failed: \(error.localizedDescription)"))
      })
  }

  /// Queues the message with the system, which delivers it whenever the phone
  /// app runs. Needs no reachable phone.
  private func transfer(
    _ message: Any?, _ session: WCSession, _ complete: @escaping WearCompletion
  ) {
    let encoded = WearPhoneLinkCodec.encode(message, method: "transfer")
    guard let data = encoded.data, let text = String(data: data, encoding: .utf8) else {
      complete(Self.refusal(method: "transfer", size: encoded.size))
      return
    }
    _ = session.transferUserInfo(["id": WearPhoneLinkCodec.newQueueId(), "json": text])
    complete(.ok)
  }

  /// The queued messages in id order. Nothing is removed until `ackQueued`.
  private func takeQueued(_ complete: @escaping WearCompletion) {
    let messages: [[String: Any]] = loadInbox().ordered.compactMap { entry in
      guard let object = WearPhoneLinkCodec.decode(Data(entry.json.utf8)) else { return nil }
      return ["id": entry.id, "message": object]
    }
    complete(.json(WearPhoneLinkCodec.json(["messages": messages])))
  }

  private func ackQueued(_ ids: Any?, _ complete: @escaping WearCompletion) {
    if let ids = ids as? [String], !ids.isEmpty {
      var current = loadInbox()
      current.remove(ids)
      store(current)
    }
    complete(.ok)
  }

  // MARK: - inbox file

  private func loadInbox() -> WearPhoneLinkInbox {
    if let inbox = inbox { return inbox }
    var entries: [String: String] = [:]
    if let url = WearPhoneLinkSource.inboxURL, let data = try? Data(contentsOf: url),
      let stored = (try? JSONSerialization.jsonObject(with: data)) as? [String: String]
    {
      entries = stored
    }
    let loaded = WearPhoneLinkInbox(entries: entries)
    inbox = loaded
    return loaded
  }

  /// Keeps the inbox in memory and writes it to its file, atomically. Call on
  /// `queue`.
  private func store(_ value: WearPhoneLinkInbox) {
    inbox = value
    guard let url = WearPhoneLinkSource.inboxURL else { return }
    do {
      try FileManager.default.createDirectory(
        at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
      let data = try JSONSerialization.data(withJSONObject: value.entries, options: [.sortedKeys])
      try data.write(to: url, options: .atomic)
    } catch {
      // The copy in memory still serves this run.
    }
  }

  private func updateContext(
    _ context: Any?, _ session: WCSession, _ complete: @escaping WearCompletion
  ) {
    let encoded = WearPhoneLinkCodec.encode(context, method: "updateContext")
    guard let data = encoded.data, let text = String(data: data, encoding: .utf8) else {
      complete(Self.refusal(method: "updateContext", size: encoded.size))
      return
    }
    do {
      try session.updateApplicationContext(["json": text])
      complete(.ok)
    } catch {
      complete(.fail(Self.code(of: error), "PhoneLink.updateContext failed: \(error.localizedDescription)"))
    }
  }

  // MARK: - events

  /// Emits the context the phone sent most recently, if the session is active
  /// and an emitter is attached. Once per attach unless `force` is set.
  private func announceReceivedContext(force: Bool = false) {
    guard activated, emitter != nil, WCSession.isSupported() else { return }
    guard contextPending || force else { return }
    contextPending = false
    announceOnCall = !force
    if let text = WCSession.default.receivedApplicationContext["json"] as? String,
      let object = WearPhoneLinkCodec.decode(Data(text.utf8))
    {
      emit("context", object)
    }
  }

  func session(
    _ session: WCSession, activationDidCompleteWith activationState: WCSessionActivationState,
    error: Error?
  ) {
    queue.async {
      self.activated = activationState == .activated
      self.announceReceivedContext()
    }
  }

  func session(
    _ session: WCSession, didReceiveMessageData messageData: Data,
    replyHandler: @escaping (Data) -> Void
  ) {
    // The phone is told the message arrived, whatever the app does with it.
    replyHandler(Data())
    receive(messageData)
  }

  func session(_ session: WCSession, didReceiveMessageData messageData: Data) {
    receive(messageData)
  }

  private func receive(_ data: Data) {
    queue.async {
      if let object = WearPhoneLinkCodec.decode(data) {
        self.emit("message", object)
      }
    }
  }

  /// A queued message from the phone. The system may call this on a background
  /// launch, before any runtime exists; the message waits in the inbox.
  func session(_ session: WCSession, didReceiveUserInfo userInfo: [String: Any] = [:]) {
    guard let id = userInfo["id"] as? String, let json = userInfo["json"] as? String,
      WearPhoneLinkCodec.decode(Data(json.utf8)) != nil
    else { return }
    queue.async {
      var current = self.loadInbox()
      guard current.add(id: id, json: json) else { return }
      self.store(current)
      self.emit("queued", [:])
    }
  }

  func session(_ session: WCSession, didReceiveApplicationContext applicationContext: [String: Any]) {
    queue.async {
      if let text = applicationContext["json"] as? String,
        let object = WearPhoneLinkCodec.decode(Data(text.utf8))
      {
        self.emit("context", object)
      }
    }
  }

  func sessionReachabilityDidChange(_ session: WCSession) {
    let reachable = session.isReachable
    queue.async {
      self.emit("reachabilityChange", ["reachable": reachable])
    }
  }
}
