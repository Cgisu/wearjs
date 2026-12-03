import Foundation
//#wear if secureStorage
import Security
//#wear end
import WatchKit

/// Trampoline for the C host callback (C function pointers cannot capture).
private func wearHostTrampoline(
  op: UnsafePointer<CChar>?, payload: UnsafePointer<CChar>?
) -> UnsafeMutablePointer<CChar>? {
  guard let op = op else { return nil }
  let opString = String(cString: op)
  let payloadString = payload.map { String(cString: $0) } ?? ""
  guard let result = WearRuntime.shared?.handleHost(op: opString, payload: payloadString) else {
    return nil
  }
  return strdup(result)
}

/// Hosts the app may reach (wear.config.json network.allow). Empty allows any
/// HTTPS host; "*.example.com" matches subdomains of example.com.
private let wearNetworkAllow: [String] = __WEAR_TOKEN_NETWORK_ALLOW__

/// Returns why a request must not be sent, or nil when the policy allows it.
/// Release builds allow https only; debug builds also allow http to loopback.
private func wearNetworkViolation(_ url: URL) -> String? {
  let scheme = (url.scheme ?? "").lowercased()
  var host = (url.host ?? "").lowercased()
  if host.hasSuffix(".") { host.removeLast() }
  if host.isEmpty { return "URL has no host" }
  if scheme != "https" {
    #if DEBUG
    if scheme == "http" && ["localhost", "127.0.0.1", "::1"].contains(host) { return nil }
    #endif
    return "only https URLs are allowed"
  }
  return wearHostAllowed(host, wearNetworkAllow) ? nil : "host \(host) is not in network.allow"
}

/// Known plugins whose handler is not generated, with the capability that enables each.
private let wearDisabledPlugins: [String: String] = __WEAR_TOKEN_DISABLED_PLUGINS__

/// The host part of the network policy alone: why `url`'s host is outside a
/// non-empty network.allow, or nil. Sign-in checks its authorization URL with it.
func wearAllowListViolation(_ url: URL) -> String? {
  let host = (url.host ?? "").lowercased()
  if host.isEmpty { return wearNetworkAllow.isEmpty ? nil : "URL has no host" }
  return wearHostAllowed(host, wearNetworkAllow) ? nil : "host \(host) is not in network.allow"
}

/// One fetch. Applies the network policy to every redirect target: a rejected
/// redirect is not followed, and the reason is kept so the fetch reports it as
/// a policy error. Follows at most wearMaxRedirects redirects, and once a
/// redirect leaves the host of the hop before it, the Authorization and Cookie
/// headers the script set are no longer sent (WearRedirects), as on Wear OS.
/// Collects the body up to wearMaxFetchBodyBytes and cancels the request beyond
/// it. Its callbacks run on the session's serial delegate queue.
private final class WearFetchDelegate: NSObject, URLSessionDataDelegate {
  private var violation: String?
  private var tooManyRedirects = false
  private var redirects: WearRedirects
  private var body = WearBoundedBody()
  private let done: (_ status: Int, _ body: String, _ error: String) -> Void

  init(origin: URL, done: @escaping (_ status: Int, _ body: String, _ error: String) -> Void) {
    self.redirects = WearRedirects(origin: origin)
    self.done = done
  }

  func urlSession(
    _ session: URLSession, dataTask: URLSessionDataTask, didReceive response: URLResponse,
    completionHandler: @escaping (URLSession.ResponseDisposition) -> Void
  ) {
    completionHandler(body.accept(expectedLength: response.expectedContentLength) ? .allow : .cancel)
  }

  func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive data: Data) {
    if !body.append(data) { dataTask.cancel() }
  }

  func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
    if let reason = violation {
      done(0, "", "blocked by network policy: \(reason)")
    } else if tooManyRedirects {
      done(0, "", "too many redirects")
    } else if body.exceeded {
      done(0, "", wearFetchLimitMessage(body.limit))
    } else {
      let status = (task.response as? HTTPURLResponse)?.statusCode ?? 0
      done(status, String(data: body.data, encoding: .utf8) ?? "", error?.localizedDescription ?? "")
    }
  }

  func urlSession(
    _ session: URLSession, task: URLSessionTask,
    willPerformHTTPRedirection response: HTTPURLResponse,
    newRequest request: URLRequest,
    completionHandler: @escaping (URLRequest?) -> Void
  ) {
    if let url = request.url, let reason = wearNetworkViolation(url) {
      violation = reason
      completionHandler(nil)
    } else if let url = request.url {
      guard redirects.follow(to: url) else {
        tooManyRedirects = true
        completionHandler(nil)
        return
      }
      var next = request
      if redirects.dropsCredentials {
        next.setValue(nil, forHTTPHeaderField: "Authorization")
        next.setValue(nil, forHTTPHeaderField: "Cookie")
      }
      completionHandler(next)
    } else {
      violation = "redirect has no URL"
      completionHandler(nil)
    }
  }
}

/// A plugin method handler. Completes with (dataJson, errorMessage).
typealias WearPluginHandler =
  (_ method: String, _ argsJson: String, _ complete: @escaping (String?, String?) -> Void) -> Void

/// The JavaScript runtime for the wear.js watchOS shell: a vendored QuickJS
/// engine plus the host operations bootstrap.js multiplexes through
/// __wearHost (console, timers, fetch, the plugin bridge).
final class WearRuntime {
  static var shared: WearRuntime?

  private let model: RenderModel
  /// All engine access happens on this serial executor — QuickJS is not
  /// thread-safe, and long-running app JS must never block the UI thread. It is
  /// one thread with a 4 MiB stack (WearPolicy.swift), not a dispatch queue,
  /// whose worker threads have too little stack for deep app code.
  private let jsQueue = WearJsThread(name: "wear-js")
  private var engine: UnsafeMutableRawPointer?
  private var timers: [Int: DispatchWorkItem] = [:] // accessed on jsQueue only
  private var plugins: [String: WearPluginHandler] = [:]
  /// The plugins the shell registered itself, whose messages are classified by
  /// their wording (WearError.classify). Set once they are registered.
  private var builtInPlugins = Set<String>()
  /// The snapshot a JS app saved for a relaunch (see WearSnapshot.swift).
  private let snapshots = WearSnapshotFile.standard()
  /// Identifies the running script. A timer, a fetch or a plugin call remembers
  /// the value it was started under, and its answer is dropped when the value
  /// has moved on: ids such as timer 1 or callback 1 are reused by a new script.
  private let generationLock = NSLock()
  private var scriptGeneration = 0
  /// Plugin state that belongs to one script, reset when a development reload
  /// replaces it. Most native state stays across that; these hooks stop what
  /// would otherwise go on for a script that is gone. Appended to while the
  /// plugins register, run on the JS queue.
  private var scriptResetHooks: [() -> Void] = []
  private var generation: Int {
    generationLock.lock()
    defer { generationLock.unlock() }
    return scriptGeneration
  }
#if DEBUG
  /// Development builds only: the link to the dev server (see WearDevChannel).
  private var devChannel: WearDevChannel?
#endif

  init(model: RenderModel) {
    self.model = model
    WearRuntime.shared = self
    wear_set_host(wearHostTrampoline)

    registerUiPlugin()
//#wear if haptics
    registerHapticsPlugin()
//#wear else
    // haptics capability off (wear.config.json capabilities.haptics)
//#wear end
//#wear if storage
    registerStoragePlugin()
//#wear else
    // storage capability off (wear.config.json capabilities.storage)
//#wear end
//#wear if health
    registerHealthPlugin()
//#wear else
    // health capability off (wear.config.json capabilities.health)
//#wear end
//#wear if secureStorage
    registerSecureStoragePlugin()
//#wear else
    // secureStorage capability off (wear.config.json capabilities.secureStorage)
//#wear end
//#wear if phoneLink
    registerPhoneLinkPlugin()
//#wear end
//#wear if notifications
    registerNotificationsPlugin()
//#wear end
//#wear if sessions
    registerSessionsPlugin()
//#wear end
//#wear if motion
    registerMotionPlugin()
//#wear end
//#wear if location
    registerLocationPlugin()
//#wear end
//#wear if buttons
    registerButtonsPlugin()
//#wear end
//#wear if speech
    registerSpeechPlugin()
//#wear end
//#wear if signIn
    registerSignInPlugin()
//#wear end
//#wear if attestation
    registerAttestationPlugin()
//#wear end
    builtInPlugins = Set(plugins.keys)
    // App-owned handlers (Native/AppPlugins.swift).
    registerAppPlugins(self)

#if DEBUG
    // Started before the bootstrap script runs, so the script can see whether
    // a channel exists. Absent without WEAR_DEV_TRANSPORT in the environment.
    if let config = WearDevChannel.Config.fromEnvironment() {
      let channel = WearDevChannel(config: config, runtime: self)
      devChannel = channel
      channel.start()
    }
#endif

    jsQueue.async { [self] in
      engine = wear_engine_new()
      loadBundledScript(name: "bootstrap", subdirectory: nil)
#if DEBUG
      // Gives the developer-tools hook its transport; only when a channel exists.
      if devChannel != nil {
        evaluateNow(WearDevChannel.bootstrapScript, filename: "devchannel.js")
      }
#endif
      // A snapshot the app saved when it left the front, offered to the app
      // before its bundle runs. It is read once: the file is gone after this.
      if let restored = snapshots.take(
        now: Date(), version: WearSnapshot.appVersion(), build: WearSnapshot.appBuild())
      {
        // The scroll positions reach the render model before any render of the
        // app does: both go through the main queue, in this order.
        if !restored.scroll.isEmpty {
          let positions = restored.scroll
          let generation = self.generation
          DispatchQueue.main.async { [weak self] in
            if let self = self, self.generation == generation {
              self.model.scroll.restore(positions)
            }
          }
        }
        evaluateNow(WearSnapshot.restoreScript(restored.snapshot), filename: "restore.js")
      }
      if !loadBundledScript(name: "app", subdirectory: "app") {
        print("[wear] no app/app.js in the bundle — run \"wear sync\"")
      }
    }
  }

  deinit {
#if DEBUG
    devChannel?.stop()
#endif
    let engine = self.engine
    jsQueue.async {
      if let engine = engine {
        wear_engine_free(engine)
      }
    }
  }

#if DEBUG
  /// Development builds only. Runs `source` as the app script in place of the
  /// current one, on the JS queue:
  ///
  /// - the generation moves on, so no answer to a request of the old script
  ///   (fetch, plugin call, render) reaches the new one, and every timer of the
  ///   old script is cancelled and forgotten (their ids start again at 1);
  /// - the QuickJS runtime and context of the old script are freed and a new
  ///   engine is created; globals, closures and pending jobs are gone with it;
  /// - the dev channel says hello again and drops what the old script posted;
  /// - the render model forgets the old screens;
  /// - bootstrap.js, the transport script and then `source` are evaluated;
  /// - a snapshot saved for a relaunch is discarded, and none is offered: the
  ///   new script starts fresh.
  ///
  /// What stays: registered plugins and their native state (storage values,
  /// a running health stream, which the new script subscribes to again) and
  /// the dev channel, except the per-script state each plugin resets through
  /// scriptResetHooks (the speech and cue that are playing, a sign-in that
  /// waits, attestation calls that wait). When `source` throws while
  /// loading, the error goes through the channel and the screen says that the
  /// reload failed; the next successful reload recovers.
  func restartScript(_ source: String, build: String) {
    jsQueue.async { [self] in
      generationLock.lock()
      scriptGeneration += 1
      generationLock.unlock()
      for work in timers.values { work.cancel() }
      timers.removeAll()
      for hook in scriptResetHooks { hook() }
      snapshots.remove()
      if let old = engine {
        engine = nil
        wear_engine_free(old)
      }
      devChannel?.scriptRestarting()
      DispatchQueue.main.async { [weak self] in self?.model.resetForReload() }
      engine = wear_engine_new()
      loadBundledScript(name: "bootstrap", subdirectory: nil)
      if devChannel != nil {
        evaluateNow(WearDevChannel.bootstrapScript, filename: "devchannel.js")
      }
      if let error = evaluateNow(source, filename: "app.js") {
        reportReloadFailure(build: build, message: error)
      }
    }
  }

  private func reportReloadFailure(build: String, message: String) {
    let event: [String: Any] = [
      "type": "error",
      "at": Int64(Date().timeIntervalSince1970 * 1000),
      "context": "reload of build \(build)",
      "name": "Error",
      "message": message,
    ]
    if let data = try? JSONSerialization.data(withJSONObject: [event]),
      let json = String(data: data, encoding: .utf8)
    {
      devChannel?.post(json)
    }
    DispatchQueue.main.async { [weak self] in self?.model.showReloadFailure() }
  }
#endif

  /// Register a native plugin so JS calls through @wearjs/core reach it. A
  /// handler registered here after the built-in ones (registerAppPlugins)
  /// replaces a built-in one of the same name, and its unmarked error
  /// messages reach the script as NATIVE_ERROR.
  func registerPlugin(_ name: String, handler: @escaping WearPluginHandler) {
    plugins[name] = handler
    builtInPlugins.remove(name)
  }

  /// Send a plugin event to its JS listeners. `dataJson` is a JSON object as
  /// text. May be called from any thread.
  func emitPluginEvent(_ plugin: String, _ event: String, dataJson: String) {
    jsQueue.async { [weak self] in
      self?.callGlobal("__wearNativeEvent", [plugin, event, dataJson])
    }
  }

  /// Tell the JS app its phase: "active", "inactive" or "background". May be
  /// called from any thread. The report is handled in one job on the JS queue,
  /// so a snapshot saved while handling an earlier pause is in place before the
  /// one removed here, once the app is in front again; the snapshot that
  /// outlives a later pause is therefore the newest. Leaving the front keeps
  /// the process running until the JS queue has handled the report (the app's
  /// onPause and its save).
  func reportPhase(_ phase: String) {
    jsQueue.async { [weak self] in
      guard let self = self else { return }
      self.evaluateNow(
        "typeof __wearNativeEvent === 'function' && __wearNativeEvent('Ui', 'lifecycle', '{\"phase\":\"\(phase)\"}')",
        filename: "lifecycle.js")
      if phase == "active" { self.snapshots.remove() }
    }
    if phase != "active" {
      ProcessInfo.processInfo.performExpiringActivity(withReason: "wear.lifecycle") { [weak self] expired in
        if !expired { self?.jsQueue.sync {} }
      }
    }
  }

  /// Must be called on jsQueue.
  @discardableResult
  private func loadBundledScript(name: String, subdirectory: String?) -> Bool {
    guard
      let url = Bundle.main.url(forResource: name, withExtension: "js", subdirectory: subdirectory),
      let source = try? String(contentsOf: url, encoding: .utf8)
    else { return false }
    evaluateNow(source, filename: url.lastPathComponent)
    return true
  }

  /// Thread-safe: hops to the JS queue. With `generation`, the code is dropped
  /// when the script it was meant for has been replaced.
  func evaluate(_ code: String, filename: String = "<eval>", generation: Int? = nil) {
    jsQueue.async { [self] in
      if let generation = generation, generation != self.generation { return }
      evaluateNow(code, filename: filename)
    }
  }

  /// Must be called on jsQueue. Returns the engine's error message, if any.
  @discardableResult
  private func evaluateNow(_ code: String, filename: String = "<eval>") -> String? {
    guard let engine = engine else { return nil }
    guard let error = wear_engine_eval(engine, code, filename) else { return nil }
    let message = String(cString: error)
#if DEBUG
    print("[wear js error] \(message)")
#else
    // Release builds print no script-provided text.
    print("[wear js error] in \(filename)")
#endif
    free(error)
    return message
  }

  /// Call a JS global with JSON-encoded arguments (safe quoting).
  func callGlobal(_ name: String, _ args: [Any], generation: Int? = nil) {
    let encoded = args.map { argument -> String in
      let data = try? JSONSerialization.data(withJSONObject: argument, options: [.fragmentsAllowed])
      return data.flatMap { String(data: $0, encoding: .utf8) } ?? "null"
    }
    evaluate(
      "typeof \(name) === 'function' && \(name)(\(encoded.joined(separator: ",")))",
      generation: generation)
  }

  /// Forward a UI action (tap/select/back) into the JS app.
  func sendAction(handlerId: String, value: String?, renderId: Int? = nil) {
    var action: [String: Any] = ["handlerId": handlerId]
    if let value = value {
      action["value"] = value
    }
    if let renderId = renderId {
      action["renderId"] = renderId
    }
    let data = try? JSONSerialization.data(withJSONObject: action)
    let json = data.flatMap { String(data: $0, encoding: .utf8) } ?? "{}"
    callGlobal("__wearNativeEvent", ["Ui", "action", json])
  }

  // MARK: - host operations (called from JS via __wearHost)

  func handleHost(op: String, payload: String) -> String? {
    switch op {
    case "console":
      // Script console output reaches standard output in debug builds only.
#if DEBUG
      print("[wear js] \(payload)")
#endif
      return nil
    case "bridge":
      handleBridgeMessage(payload)
      return nil
    case "timer.set":
      scheduleTimer(payload)
      return nil
    case "timer.clear":
      if let id = Int(payload) {
        timers.removeValue(forKey: id)?.cancel()
      }
      return nil
    case "fetch":
      startFetch(payload)
      return nil
#if DEBUG
    case "devchannel.post":
      devChannel?.post(payload)
      return nil
#endif
    default:
      return nil
    }
  }

  // MARK: - timers (jsQueue only — scheduleTimer is called during eval)

  private func scheduleTimer(_ payload: String) {
    guard
      let data = payload.data(using: .utf8),
      let spec = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
      let id = spec["id"] as? Int
    else { return }
    armTimer(
      id: id, ms: (spec["ms"] as? Double) ?? 0, repeats: (spec["repeat"] as? Bool) ?? false,
      generation: generation)
  }

  /// Arms one cycle; repeating timers re-arm with a fresh work item.
  private func armTimer(id: Int, ms: Double, repeats: Bool, generation: Int) {
    let work = DispatchWorkItem { [weak self] in
      guard let self = self, self.generation == generation, self.timers[id] != nil else { return }
      if repeats {
        self.armTimer(id: id, ms: ms, repeats: true, generation: generation)
      } else {
        self.timers.removeValue(forKey: id)
      }
      self.evaluateNow("typeof __wearTimerFire === 'function' && __wearTimerFire(\(id))")
    }
    timers[id] = work
    jsQueue.asyncAfter(deadline: .now() + max(ms, 0) / 1000, execute: work)
  }

  // MARK: - fetch

  private func startFetch(_ payload: String) {
    guard
      let data = payload.data(using: .utf8),
      let spec = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
      let id = spec["id"] as? Int
    else { return }
    // Read on the JS queue, where the request was made: the answer is for this script only.
    let generation = self.generation
    // A URL that Foundation cannot parse rejects the fetch, like one the policy refuses.
    guard let urlString = spec["url"] as? String, let url = URL(string: urlString) else {
      callGlobal("__wearFetchDone", [id, 0, "", "invalid URL"], generation: generation)
      return
    }
    if let reason = wearNetworkViolation(url) {
      callGlobal("__wearFetchDone", [id, 0, "", "blocked by network policy: \(reason)"], generation: generation)
      return
    }
    var request = URLRequest(url: url)
    request.httpMethod = (spec["method"] as? String) ?? "GET"
    // bootstrap.js sends every value as text; a value of another type is sent
    // as its description rather than dropping the other headers with it.
    if let headers = spec["headers"] as? [String: Any] {
      for (name, value) in headers where !(value is NSNull) {
        request.setValue((value as? String) ?? String(describing: value), forHTTPHeaderField: name)
      }
    }
    if let body = spec["body"] as? String {
      request.httpBody = body.data(using: .utf8)
    }
    // One session per request so its delegate can vet each redirect target and
    // bound the body. callGlobal hops to the JS queue itself; no main-thread detour.
    let delegate = WearFetchDelegate(origin: url) { [weak self] status, body, error in
      self?.callGlobal("__wearFetchDone", [id, status, body, error], generation: generation)
    }
    // A request fails after 30 seconds without an answer or data, as on Wear OS.
    let configuration = URLSessionConfiguration.default
    configuration.timeoutIntervalForRequest = wearFetchTimeoutSeconds
    request.timeoutInterval = wearFetchTimeoutSeconds
    let session = URLSession(configuration: configuration, delegate: delegate, delegateQueue: nil)
    session.dataTask(with: request).resume()
    session.finishTasksAndInvalidate()
  }

  // MARK: - plugin bridge (protocol shared with @wearjs/core)

  private func handleBridgeMessage(_ message: String) {
    guard
      let data = message.data(using: .utf8),
      let request = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
      let callbackId = request["callbackId"] as? String,
      let plugin = request["plugin"] as? String,
      let method = request["method"] as? String
    else {
      print("[wear] malformed bridge message")
      return
    }
    let argsJson = (request["args"] as Any?)
      .flatMap { try? JSONSerialization.data(withJSONObject: $0, options: [.fragmentsAllowed]) }
      .flatMap { String(data: $0, encoding: .utf8) } ?? "{}"
    let generation = self.generation

    guard let handler = plugins[plugin] else {
      let message: String
      if let capability = wearDisabledPlugins[plugin] {
        message = WearError.message(
          .disabled,
          "\(plugin) is disabled: set \"capabilities\": { \"\(capability)\": true } in wear.config.json and run wear sync")
      } else {
        message = WearError.message(.notImplemented, "\(plugin).\(method) is not implemented on watchos")
      }
      respond(callbackId: callbackId, dataJson: nil, errorMessage: message, classify: false, generation: generation)
      return
    }
    // The wording of the built-in plugins' messages gives an unmarked one its code.
    let classify = builtInPlugins.contains(plugin)
    handler(method, argsJson) { [weak self] dataJson, errorMessage in
      // respond → callGlobal is thread-safe (hops to the JS queue).
      self?.respond(
        callbackId: callbackId, dataJson: dataJson, errorMessage: errorMessage, classify: classify,
        generation: generation)
    }
  }

  /// Answers a bridge call. An error goes with its code as the fourth argument
  /// (WearError in WearPolicy.swift); a success has three.
  private func respond(
    callbackId: String, dataJson: String?, errorMessage: String?, classify: Bool, generation: Int
  ) {
    guard let errorMessage = errorMessage else {
      callGlobal("__wearNativeResponse", [callbackId, dataJson ?? "", ""], generation: generation)
      return
    }
    let error = WearError.resolve(errorMessage, classify: classify)
    callGlobal(
      "__wearNativeResponse", [callbackId, dataJson ?? "", error.message, error.code.rawValue],
      generation: generation)
  }


//#wear if haptics
  // MARK: - built-in Haptics plugin (@wearjs/plugin-haptics)

  private func registerHapticsPlugin() {
    registerPlugin("Haptics") { method, argsJson, complete in
      guard method == "play" else {
        complete(nil, "Haptics.\(method) is not supported")
        return
      }
      let type = (try? JSONSerialization.jsonObject(with: Data(argsJson.utf8)) as? [String: Any])
        .flatMap { $0["type"] as? String } ?? "click"
      let haptic: WKHapticType
      switch type {
      case "success": haptic = .success
      case "warning": haptic = .retry
      case "failure": haptic = .failure
      case "start": haptic = .start
      case "stop": haptic = .stop
      default: haptic = .click
      }
      DispatchQueue.main.async {
        WKInterfaceDevice.current().play(haptic)
        complete(nil, nil)
      }
    }
  }


//#wear end
//#wear if storage
  // MARK: - built-in Storage plugin (@wearjs/plugin-storage)

  private func registerStoragePlugin() {
    let prefix = "wear."
    let defaults = UserDefaults.standard
    registerPlugin("Storage") { method, argsJson, complete in
      let args = (try? JSONSerialization.jsonObject(with: Data(argsJson.utf8)) as? [String: Any]) ?? [:]
      let key = (args["key"] as? String).map { prefix + $0 }
      switch method {
      case "get":
        guard let key = key else {
          complete(nil, "Storage.get needs a key")
          return
        }
        let value = defaults.string(forKey: key)
        let jsonValue: Any = value.map { $0 as Any } ?? (NSNull() as Any)
        let data = try? JSONSerialization.data(withJSONObject: ["value": jsonValue])
        complete(data.flatMap { String(data: $0, encoding: .utf8) } ?? "{}", nil)
      case "set":
        guard let key = key, let value = args["value"] as? String else {
          complete(nil, "Storage.set needs key and value")
          return
        }
        defaults.set(value, forKey: key)
        complete(nil, nil)
      case "remove":
        guard let key = key else {
          complete(nil, "Storage.remove needs a key")
          return
        }
        defaults.removeObject(forKey: key)
        complete(nil, nil)
      case "clear":
        for storedKey in defaults.dictionaryRepresentation().keys where storedKey.hasPrefix(prefix) {
          defaults.removeObject(forKey: storedKey)
        }
        complete(nil, nil)
      default:
        complete(nil, "Storage.\(method) is not supported")
      }
    }
  }

//#wear end
//#wear if secureStorage
  // MARK: - built-in SecureStorage plugin (@wearjs/plugin-secure-storage), opt-in

  /// Keychain Services generic-password items, one per key, in the app's own
  /// access group: no keychain-sharing entitlement is involved
  /// (developer.apple.com/documentation/security/sharing-access-to-keychain-items-among-a-collection-of-apps).
  private func registerSecureStoragePlugin() {
    let service = (Bundle.main.bundleIdentifier ?? "wear") + ".wear.secure-storage"
    // The value is stored as a format byte followed by UTF-8, so an empty
    // string is still a non-empty item.
    let formatByte: UInt8 = 1
    let queue = DispatchQueue(label: "wear-secure-storage")

    func describe(_ operation: String, _ status: OSStatus) -> String {
      var text = "SecureStorage.\(operation) failed: Keychain status \(status)"
      if let detail = SecCopyErrorMessageString(status, nil) as String? {
        text += " (\(detail))"
      }
      // The system's text is not matched against the wording rules.
      return WearError.message(.nativeError, text)
    }

    // Every query is limited to this service and to items that stay on this device.
    func query(_ account: String?) -> [String: Any] {
      var query: [String: Any] = [
        kSecClass as String: kSecClassGenericPassword,
        kSecAttrService as String: service,
        kSecAttrSynchronizable as String: false,
      ]
      if let account = account { query[kSecAttrAccount as String] = account }
      return query
    }

    func json(_ object: [String: Any]) -> String {
      let data = try? JSONSerialization.data(withJSONObject: object)
      return data.flatMap { String(data: $0, encoding: .utf8) } ?? "{}"
    }

    registerPlugin("SecureStorage") { method, argsJson, complete in
      let args = (try? JSONSerialization.jsonObject(with: Data(argsJson.utf8)) as? [String: Any]) ?? [:]
      let key = (args["key"] as? String).flatMap { $0.isEmpty ? nil : $0 }
      queue.async {
        switch method {
        case "get":
          guard let key = key else {
            complete(nil, "SecureStorage.get needs a key")
            return
          }
          var lookup = query(key)
          lookup[kSecReturnData as String] = true
          lookup[kSecMatchLimit as String] = kSecMatchLimitOne
          var item: CFTypeRef?
          let status = SecItemCopyMatching(lookup as CFDictionary, &item)
          if status == errSecItemNotFound {
            complete(json(["value": NSNull()]), nil)
          } else if status != errSecSuccess {
            complete(nil, describe("get", status))
          } else if let data = item as? Data, data.first == formatByte,
            let value = String(data: data.dropFirst(), encoding: .utf8)
          {
            complete(json(["value": value]), nil)
          } else {
            complete(nil, "SecureStorage.get: the stored value for key \"\(key)\" is not in a known format")
          }
        case "set":
          guard let key = key, let value = args["value"] as? String else {
            complete(nil, "SecureStorage.set needs key and value")
            return
          }
          var data = Data([formatByte])
          data.append(Data(value.utf8))
          // Readable by the app after the first unlock and never leaves this
          // device (developer.apple.com/documentation/security/ksecattraccessibleafterfirstunlockthisdeviceonly).
          let accessible = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
          let updated = SecItemUpdate(
            query(key) as CFDictionary,
            [kSecValueData as String: data, kSecAttrAccessible as String: accessible] as CFDictionary)
          if updated == errSecSuccess {
            complete(nil, nil)
          } else if updated == errSecItemNotFound {
            var attributes = query(key)
            attributes[kSecValueData as String] = data
            attributes[kSecAttrAccessible as String] = accessible
            let added = SecItemAdd(attributes as CFDictionary, nil)
            complete(nil, added == errSecSuccess ? nil : describe("set", added))
          } else {
            complete(nil, describe("set", updated))
          }
        case "remove":
          guard let key = key else {
            complete(nil, "SecureStorage.remove needs a key")
            return
          }
          let status = SecItemDelete(query(key) as CFDictionary)
          complete(nil, status == errSecSuccess || status == errSecItemNotFound ? nil : describe("remove", status))
        case "clear":
          let status = SecItemDelete(query(nil) as CFDictionary)
          complete(nil, status == errSecSuccess || status == errSecItemNotFound ? nil : describe("clear", status))
        case "keys":
          var lookup = query(nil)
          lookup[kSecReturnAttributes as String] = true
          lookup[kSecMatchLimit as String] = kSecMatchLimitAll
          var items: CFTypeRef?
          let status = SecItemCopyMatching(lookup as CFDictionary, &items)
          if status == errSecItemNotFound {
            complete(json(["keys": [String]()]), nil)
          } else if status != errSecSuccess {
            complete(nil, describe("keys", status))
          } else {
            let rows = (items as? [[String: Any]]) ?? []
            complete(json(["keys": rows.compactMap { $0[kSecAttrAccount as String] as? String }.sorted()]), nil)
          }
        default:
          complete(nil, "SecureStorage.\(method) is not supported")
        }
      }
    }
  }

//#wear end
//#wear if health
  // MARK: - built-in Health plugin (@wearjs/plugin-health), opt-in

  /// The calls go to WearHealthSource (WearHealth.swift), which owns HealthKit.
  /// Answers go through `complete`, so the runtime drops one whose script has
  /// been replaced; events leave through emitPluginEvent.
  private func registerHealthPlugin() {
    let source = WearHealthSource.shared
    source.attach { [weak self] event, data in
      self?.emitPluginEvent("Health", event, dataJson: WearHealthModel.json(data))
    }
    registerPlugin("Health") { method, argsJson, complete in
      source.handle(method: method, argsJson: argsJson, complete: complete)
    }
  }

//#wear end
//#wear if phoneLink
  // MARK: - built-in PhoneLink plugin (@wearjs/plugin-phone-link), opt-in

  /// The calls go to WearPhoneLinkSource (WearPhoneLink.swift), which owns the
  /// WatchConnectivity session. Answers go through `complete`; events leave
  /// through emitPluginEvent.
  private func registerPhoneLinkPlugin() {
    let source = WearPhoneLinkSource.shared
    source.attach { [weak self] event, data in
      self?.emitPluginEvent("PhoneLink", event, dataJson: WearPhoneLinkCodec.json(data))
    }
    registerPlugin("PhoneLink") { method, argsJson, complete in
      source.handle(method: method, argsJson: argsJson, complete: complete)
    }
  }

//#wear end
//#wear if notifications
  // MARK: - built-in Notifications plugin (@wearjs/plugin-notifications), opt-in

  /// The calls go to WearNotifications (WearNotifications.swift), which the app
  /// owns because it receives a tap before this runtime exists. Answers go
  /// through `complete`; the event `actions` tells the script to take them.
  private func registerNotificationsPlugin() {
    let source = WearNotifications.shared
    source.attach { [weak self] in
      self?.emitPluginEvent("Notifications", "actions", dataJson: "{}")
    }
    registerPlugin("Notifications") { method, argsJson, complete in
      source.handle(method: method, argsJson: argsJson, complete: complete)
    }
  }

//#wear end
//#wear if sessions
  // MARK: - built-in Sessions plugin (@wearjs/plugin-sessions), opt-in

  /// The calls go to WearSessions (WearSessions.swift), which the app owns
  /// because the extended runtime session outlives a replaced script. Answers
  /// go through `complete`; `expiring` and `ended` leave through emitPluginEvent.
  private func registerSessionsPlugin() {
    let source = WearSessions.shared
    source.attach { [weak self] event, data in
      self?.emitPluginEvent("Sessions", event, dataJson: WearSessions.json(data))
    }
    registerPlugin("Sessions") { method, argsJson, complete in
      source.handle(method: method, argsJson: argsJson, complete: complete)
    }
  }

//#wear end
//#wear if motion
  // MARK: - built-in Motion plugin (@wearjs/plugin-motion), opt-in

  /// The calls go to WearMotion (WearMotion.swift), which owns Core Motion.
  /// Answers go through `complete`; the readings leave through emitPluginEvent.
  private func registerMotionPlugin() {
    let source = WearMotion.shared
    source.attach { [weak self] event, data in
      self?.emitPluginEvent("Motion", event, dataJson: WearMotion.json(data))
    }
    registerPlugin("Motion") { method, argsJson, complete in
      source.handle(method: method, argsJson: argsJson, complete: complete)
    }
  }

//#wear end
//#wear if location
  // MARK: - built-in Location plugin (@wearjs/plugin-location), opt-in

  /// The calls go to WearLocation (WearLocation.swift), which owns Core
  /// Location. Answers go through `complete`; positions and availability
  /// leave through emitPluginEvent.
  private func registerLocationPlugin() {
    let source = WearLocation.shared
    source.attach { [weak self] event, data in
      self?.emitPluginEvent("Location", event, dataJson: WearLocation.json(data))
    }
    registerPlugin("Location") { method, argsJson, complete in
      source.handle(method: method, argsJson: argsJson, complete: complete)
    }
  }

//#wear end
//#wear if buttons
  // MARK: - built-in Buttons plugin (@wearjs/plugin-buttons), opt-in

  /// watchOS gives apps no hardware buttons: the list is empty and capture
  /// has nothing to capture. Double Tap reaches a button through its
  /// primaryAction prop instead.
  private func registerButtonsPlugin() {
    registerPlugin("Buttons") { method, _, complete in
      switch method {
      case "getButtons": complete("{\"buttons\":[]}", nil)
      case "setCapture": complete(nil, nil)
      default: complete(nil, "Buttons.\(method) is not supported")
      }
    }
  }

//#wear end
//#wear if speech
  // MARK: - built-in Speech plugin (@wearjs/plugin-speech), opt-in

  /// The calls go to WearSpeech (WearSpeech.swift), which owns the speech
  /// synthesizer, the tone player and the audio session.
  private func registerSpeechPlugin() {
    let source = WearSpeech.shared
    // A reloaded script starts in silence: what the old one was saying stops.
    scriptResetHooks.append { source.reset() }
    registerPlugin("Speech") { method, argsJson, complete in
      source.handle(method: method, argsJson: argsJson, complete: complete)
    }
  }

//#wear end
//#wear if signIn
  // MARK: - built-in SignIn plugin (@wearjs/plugin-sign-in), opt-in

  /// The calls go to WearSignIn (WearSignIn.swift), which owns the Apple ID
  /// requests and the web session. Its results carry credentials and are
  /// never printed. `revoked` leaves through emitPluginEvent.
  private func registerSignInPlugin() {
    let source = WearSignIn.shared
    source.attach { [weak self] in
      self?.emitPluginEvent("SignIn", "revoked", dataJson: "{}")
    }
    // A sign-in the old script started is dropped when a reload replaces it.
    scriptResetHooks.append { source.reset() }
    registerPlugin("SignIn") { method, argsJson, complete in
      source.handle(method: method, argsJson: argsJson, complete: complete)
    }
  }

//#wear end
//#wear if attestation
  // MARK: - built-in Attestation plugin (@wearjs/plugin-attestation), opt-in

  /// The calls go to WearAttestation (WearAttestation.swift): App Attest and
  /// DeviceCheck. Its results carry key ids, attestations, assertions and
  /// tokens and are never printed.
  private func registerAttestationPlugin() {
    let source = WearAttestation.shared
    // Calls the old script waits for are dropped when a reload replaces it.
    scriptResetHooks.append { source.reset() }
    registerPlugin("Attestation") { method, argsJson, complete in
      source.handle(method: method, argsJson: argsJson, complete: complete)
    }
  }

//#wear end
  // MARK: - built-in Ui plugin (render-tree sink)

  private func registerUiPlugin() {
    registerPlugin("Ui") { [weak self] method, argsJson, complete in
      switch method {
      case "saveSnapshot":
        self?.saveSnapshot(argsJson, complete)
        return
      case "seedLevels":
        self?.seedLevels(argsJson, complete)
        return
      default:
        break
      }
      guard method == "render", let data = argsJson.data(using: .utf8) else {
        complete(nil, "Ui.\(method) is not supported")
        return
      }
      // The script that rendered; a render of a replaced script is not drawn.
      let generation = self?.generation
      do {
        // A payload from a newer schema that does not decode arrives as an
        // empty payload of its version: the view shows "update the shell".
        let payload = try RenderPayload.decode(from: data)
        DispatchQueue.main.async {
          if let self = self, self.generation == generation {
            self.model.apply(payload)
          }
          complete(nil, nil)
        }
      } catch {
        complete(nil, "invalid render payload: \(error.localizedDescription)")
      }
    }
  }

  /// Ui.saveSnapshot: keep the app's snapshot for a relaunch. Runs on jsQueue.
  private func saveSnapshot(_ argsJson: String, _ complete: @escaping (String?, String?) -> Void) {
    let positions = model.scroll.resolved()
#if DEBUG
    // Development builds only: which row each level saves and where it came from.
    for (level, position) in positions.enumerated() {
      if let position = position {
        let line = position.line.map { String(format: "%.1f", $0) } ?? "none"
        print("[wear] scroll save level=\(level) row=\(position.row) source=\(position.source.rawValue) line=\(line)")
      }
    }
#endif
    guard
      let data = argsJson.data(using: .utf8),
      let args = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
      let snapshot = args["snapshot"] as? String,
      let maxAge = args["maxAgeSeconds"] as? Double,
      let envelope = WearSnapshot.encode(
        snapshot: snapshot, maxAgeSeconds: maxAge, now: Date(),
        version: WearSnapshot.appVersion(), build: WearSnapshot.appBuild(),
        scroll: positions.map { $0?.row })
    else {
      complete(nil, "invalid snapshot")
      return
    }
    if snapshots.write(envelope) {
      complete(nil, nil)
    } else {
      complete(nil, "the snapshot could not be written")
    }
  }

  /// Ui.seedLevels: the payloads of the screens below the top one.
  private func seedLevels(_ argsJson: String, _ complete: @escaping (String?, String?) -> Void) {
    struct Seed: Decodable { let levels: [RenderPayload] }
    guard
      let data = argsJson.data(using: .utf8),
      let seed = try? JSONDecoder().decode(Seed.self, from: data)
    else {
      complete(nil, "invalid levels")
      return
    }
    let generation = self.generation
    DispatchQueue.main.async { [weak self] in
      if let self = self, self.generation == generation {
        self.model.seed(seed.levels)
      }
      complete(nil, nil)
    }
  }
}
