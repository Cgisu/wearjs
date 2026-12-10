import Foundation

/// Open requests: what reaches the app from outside its code and names, or
/// may name, a screen to open it at (a tap on a notification or on one of its
/// buttons, for one). One holder for the process; `submit` is the one call of
/// the shell and of every plugin.
///
/// A request submitted before the script runs is offered to it through
/// `__wearOpen` (WearRuntime.offerOpen); one submitted later is held, the
/// runtime tells the script with the Ui event `open`, and the script takes it
/// with `Ui.takeOpen`. The holder keeps the newest request only: a person acts
/// on one place at a time. The script checks every request (its form, its
/// source, its route and the params the screen accepts), whoever submitted it.
///
/// The raw request is JSON text:
/// `{"v":1,"source":"…","route":"…","params":{…},"detail":{…}}`.
final class WearOpen {
  static let shared = WearOpen()

  /// The version of the raw request.
  static let version = 1
  /// The sources a native caller names. `script` is the app's own code and
  /// never comes from the shell.
  static let sources: Set<String> = ["notification", "surface", "url", "session", "plugin", "devtools", "test"]

  private let lock = NSLock()
  private var held: String?
  private var signal: (() -> Void)?

  /// Submits a request from native code. `source` is one of `sources`; for
  /// the source `plugin`, `plugin` is the bridge name of the plugin that
  /// submits it, which goes into `detail.plugin`. Without `route` the request
  /// opens the app without naming a place. `params` and `detail` are JSON
  /// objects. Returns false, with a log line, for a request that is not one.
  /// May be called from any thread.
  @discardableResult
  func submit(
    source: String, route: String? = nil, params: [String: Any] = [:], detail: [String: Any] = [:],
    plugin: String? = nil
  ) -> Bool {
    guard let text = WearOpen.request(source: source, route: route, params: params, detail: detail, plugin: plugin)
    else {
      print("[wear] open request not submitted: not a request of source \(WearOpen.sources.contains(source) ? source : "?")")
      return false
    }
    hold(text)
    return true
  }

  /// Submits a raw request as JSON text, as the development channel hands
  /// one over. Returns false, with a log line, for text that is not a JSON
  /// object of this version with a known source.
  @discardableResult
  func submit(text: String) -> Bool {
    guard let request = WearOpen.parse(text) else {
      print("[wear] open request not submitted: not a request")
      return false
    }
    hold(request)
    return true
  }

  /// The runtime, at the point where it offers the script about to run what
  /// waits for it: the request held so far, taken, for `__wearOpen`; and from
  /// now on `signal` runs for each request submitted later. One step, so that
  /// no request falls between the two.
  func offer(signal: @escaping () -> Void) -> String? {
    lock.lock()
    defer { lock.unlock() }
    self.signal = signal
    let text = held
    held = nil
    return text
  }

  /// Ui.takeOpen: the held request, handed over once; nil when none is held.
  func take() -> String? {
    lock.lock()
    defer { lock.unlock() }
    let text = held
    held = nil
    return text
  }

  /// Holds `text` in place of an older request, then tells the runtime when
  /// one has taken its offer.
  private func hold(_ text: String) {
    lock.lock()
    let replaced = held != nil
    held = text
    let signal = self.signal
    lock.unlock()
    if replaced { print("[wear] an open request was replaced by a newer one") }
    signal?()
  }

  /// The raw request as JSON text, or nil: an unknown source, a route that is
  /// empty, params or detail that are not JSON.
  static func request(
    source: String, route: String?, params: [String: Any], detail: [String: Any], plugin: String?
  ) -> String? {
    guard sources.contains(source) else { return nil }
    var detail = detail
    if source == "plugin" { detail["plugin"] = plugin ?? "" }
    var value: [String: Any] = ["v": version, "source": source, "params": params, "detail": detail]
    if let route = route {
      guard !route.isEmpty else { return nil }
      value["route"] = route
    }
    guard JSONSerialization.isValidJSONObject(value),
      let data = try? JSONSerialization.data(withJSONObject: value, options: [.sortedKeys])
    else { return nil }
    return String(decoding: data, as: UTF8.self)
  }

  /// A raw request read from text: a JSON object of this version with a
  /// known source, written again as JSON text; nil otherwise. The script
  /// checks the rest.
  static func parse(_ text: String) -> String? {
    guard
      let data = text.data(using: .utf8),
      let value = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
      (value["v"] as? NSNumber)?.intValue == version,
      let source = value["source"] as? String, sources.contains(source),
      let written = try? JSONSerialization.data(withJSONObject: value, options: [.sortedKeys])
    else { return nil }
    return String(decoding: written, as: UTF8.self)
  }
}
