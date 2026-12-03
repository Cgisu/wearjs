/**
 * Swift sources of the PhoneLink plugin on watchOS, generated into the shell
 * only when `capabilities.phoneLink` is on: the watch side of the
 * WatchConnectivity link, the iPhone side the container app is built from, and
 * the sample iPhone app. A message and a context are JSON objects carried as
 * UTF-8 JSON bytes, so both sides agree on what survives the trip.
 */

/**
 * The payload rules and JSON conversions both sides share. It holds no
 * WatchConnectivity, so the same text is compiled into the watch app and
 * into the iPhone app.
 */
const codecSwift = `/// The payload rules of the phone link. The messages are the ones the JS plugin
/// rejects with, so a call fails the same way whichever side notices first.
enum WearPhoneLinkCodec {
  /// The largest message or context, in bytes of its UTF-8 JSON.
  static let maxPayloadBytes = 65536

  /// The UTF-8 JSON of a message (\`method\` "send" or "transfer") or a context
  /// (\`method\` "updateContext"), or the reason it cannot be carried.
  static func encode(_ value: Any?, method: String) -> (data: Data?, error: String?) {
    let noun = method == "send" || method == "transfer" ? "message" : "context"
    guard let object = value as? [String: Any], JSONSerialization.isValidJSONObject(object),
      let data = try? JSONSerialization.data(
        withJSONObject: object, options: [.sortedKeys, .withoutEscapingSlashes])
    else {
      return (nil, "PhoneLink.\\(method) needs a \\(noun) that is a JSON object")
    }
    if data.count > maxPayloadBytes {
      return (
        nil,
        "PhoneLink.\\(method) failed: the \\(noun) is \\(data.count) bytes as JSON; the limit is \\(maxPayloadBytes)"
      )
    }
    return (data, nil)
  }

  /// The JSON object in received bytes; nil when they hold anything else.
  static func decode(_ data: Data) -> [String: Any]? {
    (try? JSONSerialization.jsonObject(with: data)) as? [String: Any]
  }

  /// The id of a queued message: 13 digits of milliseconds since 1970, a dash
  /// and 8 lowercase hex digits. Ids sort as text in the order they were made.
  static func newQueueId() -> String {
    let millis = String(Int64(Date().timeIntervalSince1970 * 1000))
    let suffix = String(UInt32.random(in: 0...UInt32.max), radix: 16)
    return String(repeating: "0", count: max(0, 13 - millis.count)) + millis + "-"
      + String(repeating: "0", count: 8 - suffix.count) + suffix
  }

  /// A JSON object as text, for an event payload or a display.
  static func json(_ object: [String: Any]) -> String {
    (try? JSONSerialization.data(
      withJSONObject: object, options: [.sortedKeys, .withoutEscapingSlashes]))
      .flatMap { String(data: $0, encoding: .utf8) } ?? "{}"
  }
}
`

/** The watch side: the WCSession owner and the handler behind the PhoneLink plugin. */
export const wearPhoneLinkSwift = `import Foundation
import WatchConnectivity

${codecSwift}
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

/// Owns the watch's WCSession and answers the PhoneLink plugin: \`send\`,
/// \`transfer\`, \`takeQueued\`, \`ackQueued\`,
/// \`updateContext\` and \`isReachable\`. One instance serves the whole process.
/// The app activates the session at launch, before the runtime exists, so a
/// message that wakes the app is not lost; the runtime attaches its event
/// emitter when it registers the plugin.
///
/// WatchConnectivity calls its delegate on arbitrary queues. Every change of
/// state happens on \`queue\`; events leave through \`emitter\` (the runtime's
/// emitPluginEvent), and answers through the \`complete\` closure of the call,
/// which the runtime drops when the script that asked has been replaced.
final class WearPhoneLinkSource: NSObject, WCSessionDelegate {
  static let shared = WearPhoneLinkSource()

  static let unreachableMessage = "PhoneLink.send failed: the phone is not reachable"

  /// \`prefix\`, then the error's text, marked with the code its
  /// WatchConnectivity error stands for (WearError in WearPolicy.swift).
  static func failure(_ prefix: String, _ error: Error) -> String {
    let code: WearErrorCode
    switch (error as? WCError)?.code {
    case .notReachable?, .deviceNotPaired?, .companionAppNotInstalled?, .sessionNotActivated?,
      .sessionNotSupported?, .sessionInactive?:
      code = .unavailable
    case .messageReplyTimedOut?, .transferTimedOut?: code = .timeout
    case .payloadTooLarge?, .payloadUnsupportedTypes?, .invalidParameter?: code = .invalidArgument
    default: code = WearError.code(for: error)
    }
    return WearError.message(code, "\\(prefix): \\(error.localizedDescription)")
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

  /// Runs \`done\` on the main queue after the work queued so far, such as the
  /// writes of the inbox, has finished.
  func afterWrites(_ done: @escaping () -> Void) {
    queue.async { done() }
  }

  func handle(method: String, argsJson: String, complete: @escaping (String?, String?) -> Void) {
    let args =
      (try? JSONSerialization.jsonObject(with: Data(argsJson.utf8)) as? [String: Any]) ?? [:]
    queue.async {
      if self.announceOnCall {
        self.announceOnCall = false
        self.announceReceivedContext(force: true)
      }
      guard WCSession.isSupported() else {
        complete(nil, "PhoneLink.\\(method) failed: WatchConnectivity is not available on this device")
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
        complete(WearPhoneLinkCodec.json(["reachable": session.isReachable]), nil)
      default: complete(nil, "PhoneLink.\\(method) is not supported")
      }
    }
  }

  private func emit(_ event: String, _ data: [String: Any]) {
    emitter?(event, data)
  }

  // MARK: - calls

  private func send(
    _ message: Any?, _ session: WCSession, _ complete: @escaping (String?, String?) -> Void
  ) {
    let encoded = WearPhoneLinkCodec.encode(message, method: "send")
    guard let data = encoded.data else {
      complete(nil, encoded.error)
      return
    }
    // Checked before sending: without it the system would queue or fail late.
    guard session.isReachable else {
      complete(nil, WearPhoneLinkSource.unreachableMessage)
      return
    }
    session.sendMessageData(
      data,
      replyHandler: { _ in complete(nil, nil) },
      errorHandler: { error in
        complete(nil, Self.failure("PhoneLink.send failed", error))
      })
  }

  /// Queues the message with the system, which delivers it whenever the phone
  /// app runs. Needs no reachable phone.
  private func transfer(
    _ message: Any?, _ session: WCSession, _ complete: @escaping (String?, String?) -> Void
  ) {
    let encoded = WearPhoneLinkCodec.encode(message, method: "transfer")
    guard let data = encoded.data, let text = String(data: data, encoding: .utf8) else {
      complete(nil, encoded.error)
      return
    }
    _ = session.transferUserInfo(["id": WearPhoneLinkCodec.newQueueId(), "json": text])
    complete(nil, nil)
  }

  /// The queued messages in id order. Nothing is removed until \`ackQueued\`.
  private func takeQueued(_ complete: @escaping (String?, String?) -> Void) {
    let messages: [[String: Any]] = loadInbox().ordered.compactMap { entry in
      guard let object = WearPhoneLinkCodec.decode(Data(entry.json.utf8)) else { return nil }
      return ["id": entry.id, "message": object]
    }
    complete(WearPhoneLinkCodec.json(["messages": messages]), nil)
  }

  private func ackQueued(_ ids: Any?, _ complete: @escaping (String?, String?) -> Void) {
    if let ids = ids as? [String], !ids.isEmpty {
      var current = loadInbox()
      current.remove(ids)
      store(current)
    }
    complete(nil, nil)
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
  /// \`queue\`.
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
    _ context: Any?, _ session: WCSession, _ complete: @escaping (String?, String?) -> Void
  ) {
    let encoded = WearPhoneLinkCodec.encode(context, method: "updateContext")
    guard let data = encoded.data, let text = String(data: data, encoding: .utf8) else {
      complete(nil, encoded.error)
      return
    }
    do {
      try session.updateApplicationContext(["json": text])
      complete(nil, nil)
    } catch {
      complete(nil, Self.failure("PhoneLink.updateContext failed", error))
    }
  }

  // MARK: - events

  /// Emits the context the phone sent most recently, if the session is active
  /// and an emitter is attached. Once per attach unless \`force\` is set.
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
`

/** The iPhone side: the class the container app and the developer's own iPhone code use. */
export const companionPhoneLinkSwift = `import Foundation
import WatchConnectivity

/// The iPhone end of the wear.js phone link. The watch app (the PhoneLink
/// plugin of @wearjs/plugin-phone-link) talks to this class: it receives the
/// watch's messages and context, and sends messages and context back. The
/// iPhone app that wear.js generates uses it, and so can your own iPhone app:
/// this file is compiled into the Companion target, so \`WearPhoneLink.shared\`
/// is available to any Swift file in it.
///
/// A message and a context are JSON objects, carried as UTF-8 JSON of at most
/// 65536 bytes. Every live message from the watch is answered with an empty
/// reply, which is what lets the watch's \`send\` resolve. \`transfer\` queues a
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
  /// The messages not handed to \`onMessage\` yet (id to JSON text). Only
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

  /// Sends a message to the watch app. \`completion\` runs on the main queue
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

  /// Hands the waiting messages to \`onMessage\` in id order, then forgets them.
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

${codecSwift}`

/** The sample iPhone app, written once and owned by the app afterwards. */
export const companionAppSwift = `import SwiftUI

/// The iPhone app that carries the watch app. It shows what the watch sends
/// and lets you send something back; replace it with your own iPhone app and
/// keep calling WearPhoneLink.shared.activate() at launch (WearPhoneLink.swift
/// is managed by wear.js and stays current with the watch side).
@main
struct CompanionApp: App {
  init() {
    WearPhoneLink.shared.activate()
  }

  var body: some Scene {
    WindowGroup {
      CompanionView()
    }
  }
}

struct CompanionView: View {
  @State private var reachable = false
  @State private var lastMessage = "none"
  @State private var lastContext = "none"
  @State private var status = ""

  private let link = WearPhoneLink.shared

  var body: some View {
    VStack(alignment: .leading, spacing: 12) {
      Text("Watch reachable: \\(reachable ? "yes" : "no")")
        .accessibilityIdentifier("phone.reachable")
      Text("Last message: \\(lastMessage)")
        .accessibilityIdentifier("phone.lastMessage")
      Text("Last context: \\(lastContext)")
        .accessibilityIdentifier("phone.lastContext")
      Button("Send to watch") {
        let message: [String: Any] = ["kind": "ping", "from": "phone", "at": Date().timeIntervalSince1970]
        link.send(message) { error in
          status = error.map { "Send failed: \\($0.localizedDescription)" } ?? "Sent"
        }
      }
      .accessibilityIdentifier("phone.send")
      Button("Queue to watch") {
        do {
          try link.transfer(["kind": "queued", "from": "phone", "at": Date().timeIntervalSince1970])
          status = "Queued"
        } catch {
          status = "Queue failed: \\(error.localizedDescription)"
        }
      }
      .accessibilityIdentifier("phone.transfer")
      Button("Update context") {
        do {
          try link.updateContext(["phoneTime": Date().timeIntervalSince1970])
          status = "Context updated"
        } catch {
          status = "Update failed: \\(error.localizedDescription)"
        }
      }
      .accessibilityIdentifier("phone.context")
      Text(status)
        .font(.footnote)
        .accessibilityIdentifier("phone.status")
    }
    .padding()
    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    .onAppear {
      reachable = link.isReachable
      if let message = link.latestMessage { lastMessage = Self.describe(message) }
      if let context = link.latestContext { lastContext = Self.describe(context) }
      link.onReachabilityChange = { reachable = $0 }
      link.onMessage = { lastMessage = Self.describe($0) }
      link.onContext = { lastContext = Self.describe($0) }
    }
  }

  private static func describe(_ object: [String: Any]) -> String {
    let data = try? JSONSerialization.data(withJSONObject: object, options: [.sortedKeys])
    return data.flatMap { String(data: $0, encoding: .utf8) } ?? "{}"
  }
}
`
