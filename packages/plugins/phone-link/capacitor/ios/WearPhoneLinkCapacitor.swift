import Capacitor
import Foundation

/// The Capacitor plugin `PhoneLink`: the iPhone side of the wear.js phone link
/// (`WearPhoneLink.shared`, native/ios) for the `@wearjs/plugin-phone-link/phone`
/// API. The watch's messages wait in the inbox of `WearPhoneLink`; the API takes
/// them with `takeQueued` when the `queued` event says they are there, and
/// removes them with `ackQueued` once its listeners have them. A failure is
/// rejected with the code and the message of the `WearPhoneLinkError`.
@objc(WearPhoneLinkCapacitorPlugin)
public class WearPhoneLinkCapacitorPlugin: CAPPlugin, CAPBridgedPlugin {
  public let identifier = "WearPhoneLinkCapacitorPlugin"
  public let jsName = "PhoneLink"
  public let pluginMethods: [CAPPluginMethod] = [
    CAPPluginMethod(name: "send", returnType: CAPPluginReturnPromise),
    CAPPluginMethod(name: "transfer", returnType: CAPPluginReturnPromise),
    CAPPluginMethod(name: "updateContext", returnType: CAPPluginReturnPromise),
    CAPPluginMethod(name: "isReachable", returnType: CAPPluginReturnPromise),
    CAPPluginMethod(name: "takeQueued", returnType: CAPPluginReturnPromise),
    CAPPluginMethod(name: "ackQueued", returnType: CAPPluginReturnPromise),
  ]

  private let link = WearPhoneLink.shared

  override public func load() {
    // onMessage stays unset, so every message of the watch waits in the inbox
    // until the API has handed it to its listeners.
    link.onQueued = { [weak self] in self?.notifyListeners("queued", data: [:]) }
    link.onContext = { [weak self] context in self?.notifyListeners("context", data: context) }
    link.onReachabilityChange = { [weak self] reachable in
      self?.notifyListeners("reachabilityChange", data: ["reachable": reachable])
    }
    link.activate()
  }

  private func reject(_ call: CAPPluginCall, _ error: Error) {
    if let failure = error as? WearPhoneLinkError {
      call.reject(failure.message, failure.code.rawValue)
    } else {
      call.reject(error.localizedDescription)
    }
  }

  /// The JSON object under `key`, or the refusal the codec gives for what is there.
  private func payload(_ call: CAPPluginCall, _ key: String, method: String) -> [String: Any]? {
    if let object = call.options[key] as? [String: Any] { return object }
    reject(call, WearPhoneLinkError.refusal(method: method, size: nil))
    return nil
  }

  @objc public func send(_ call: CAPPluginCall) {
    guard let message = payload(call, "message", method: "send") else { return }
    link.send(message) { [weak self] error in
      if let error = error { self?.reject(call, error) } else { call.resolve() }
    }
  }

  @objc public func transfer(_ call: CAPPluginCall) {
    guard let message = payload(call, "message", method: "transfer") else { return }
    do {
      try link.transfer(message)
      call.resolve()
    } catch {
      reject(call, error)
    }
  }

  @objc public func updateContext(_ call: CAPPluginCall) {
    guard let context = payload(call, "context", method: "updateContext") else { return }
    do {
      try link.updateContext(context)
      call.resolve()
    } catch {
      reject(call, error)
    }
  }

  @objc public func isReachable(_ call: CAPPluginCall) {
    call.resolve(["reachable": link.isReachable])
  }

  @objc public func takeQueued(_ call: CAPPluginCall) {
    link.takeQueued { entries in
      call.resolve(["messages": entries.map { ["id": $0.id, "message": $0.message] }])
    }
  }

  @objc public func ackQueued(_ call: CAPPluginCall) {
    let ids = (call.options["ids"] as? [Any])?.compactMap { $0 as? String } ?? []
    link.ackQueued(ids)
    call.resolve()
  }
}
