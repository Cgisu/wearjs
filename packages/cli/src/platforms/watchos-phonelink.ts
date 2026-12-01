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

  /// The UTF-8 JSON of a message (\`method\` "send") or a context
  /// (\`method\` "updateContext"), or the reason it cannot be carried.
  static func encode(_ value: Any?, method: String) -> (data: Data?, error: String?) {
    let noun = method == "send" ? "message" : "context"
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
/// Owns the watch's WCSession and answers the PhoneLink plugin: \`send\`,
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

  private let queue = DispatchQueue(label: "wear-phone-link")
  private var emitter: ((String, [String: Any]) -> Void)?
  private var activated = false
  /// The context the phone left while the app was closed is announced once
  /// when both the session and the emitter exist, and again with the first
  /// call of a new script, which was not listening yet.
  private var contextPending = true
  private var announceOnCall = false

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
        complete(nil, "PhoneLink.send failed: \\(error.localizedDescription)")
      })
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
      complete(nil, "PhoneLink.updateContext failed: \\(error.localizedDescription)")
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
/// 65536 bytes. Every message from the watch is answered with an empty reply,
/// which is what lets the watch's \`send\` resolve. The callbacks run on the
/// main queue.
public final class WearPhoneLink: NSObject, WCSessionDelegate {
  public static let shared = WearPhoneLink()

  /// A message the watch sent, on the main queue. A message can arrive while
  /// the app runs in the background, before any screen has set this; read
  /// \`latestMessage\` when the screen appears.
  public var onMessage: (([String: Any]) -> Void)?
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

  private func deliverMessage(_ data: Data) {
    guard let object = WearPhoneLinkCodec.decode(data) else { return }
    UserDefaults.standard.set(
      String(data: data, encoding: .utf8), forKey: WearPhoneLink.messageKey)
    DispatchQueue.main.async {
      self.latestMessage = object
      self.onMessage?(object)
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
