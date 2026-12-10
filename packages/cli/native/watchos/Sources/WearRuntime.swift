import Foundation

/// Trampoline for the C host callback (C function pointers cannot capture).
/// Each payload arrives with its length, so text that holds NUL is kept whole.
private func wearHostTrampoline(
  op: UnsafePointer<CChar>?, argc: Int32, argv: UnsafePointer<UnsafePointer<CChar>?>?,
  lengths: UnsafePointer<Int>?
) -> UnsafeMutablePointer<CChar>? {
  guard let op = op else { return nil }
  var payloads: [String] = []
  if let argv = argv, let lengths = lengths {
    for index in 0..<Int(max(argc, 0)) {
      let bytes = UnsafeRawBufferPointer(start: argv[index].map { UnsafeRawPointer($0) }, count: lengths[index])
      payloads.append(String(decoding: bytes, as: UTF8.self))
    }
  }
  guard let result = WearRuntime.shared?.handleHost(op: String(cString: op), payloads: payloads) else {
    return nil
  }
  return strdup(result)
}

/// The platform name the shell's own failures quote.
private let wearPlatformName = "watchos"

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
  return wearHostAllowed(host, WearGenerated.networkAllow) ? nil : "host \(host) is not in network.allow"
}

/// The host part of the network policy alone: why `url`'s host is outside a
/// non-empty network.allow, or nil. Sign-in checks its authorization URL with it.
func wearAllowListViolation(_ url: URL) -> String? {
  let host = (url.host ?? "").lowercased()
  if host.isEmpty { return WearGenerated.networkAllow.isEmpty ? nil : "URL has no host" }
  return wearHostAllowed(host, WearGenerated.networkAllow) ? nil : "host \(host) is not in network.allow"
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

/// The JavaScript runtime for the wear.js watchOS shell: a vendored QuickJS
/// engine plus the host operations bootstrap.js multiplexes through
/// __wearHost (console, timers, fetch, the plugin bridge).
///
/// The shell enters the script by evaluating a whole script file
/// (bootstrap.js, the developer-tools transport, the app bundle) or by
/// calling a global function of the script with argument values (callGlobal),
/// and by nothing else. No script text is built from data.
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
  /// What the plugins run when the app reports its phase (onPhase); appended
  /// to while the plugins register.
  private var phaseHooks: [(String) -> Void] = []
  /// Whether an entry into the engine is running, and the entries that arrived
  /// while it ran, in arrival order (jsQueue only; see enter).
  private var entering = false
  private var waitingEntries: [() -> Void] = []
  /// Set when the script reported that it speaks another protocol version than
  /// this shell; every later bridge request of that script is dropped (jsQueue only).
  private var incompatible = false
  /// The phase the script was told last (jsQueue only). A development reload
  /// tells the new script the same phase, as a launch tells it one.
  private var lastPhase: String?
  /// The data of the display event the script was told last while the screen
  /// is dimmed, nil while it is on (jsQueue only). A development reload tells
  /// the new script before its phase.
  private var lastDisplay: String?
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
    // The enabled plugins, from the generated registry (Sources/WearPlugins.swift).
    registerWearPlugins(self)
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
    // An open request named in the environment of the launch, for the checks
    // that start the app with one (WEAR_OPEN_REQUEST, raw request text).
    if let text = ProcessInfo.processInfo.environment["WEAR_OPEN_REQUEST"] {
      WearOpen.shared.submit(text: text)
    }
#endif

    jsQueue.async { [self] in
      engine = wear_engine_new()
      loadBundledScript(name: "bootstrap", subdirectory: nil)
      WearPerf.engineReady()
#if DEBUG
      // Gives the developer-tools hook its transport; only when a channel exists.
      if devChannel != nil {
        evaluateScript(WearDevChannel.bootstrapScript, filename: "devchannel.js")
      }
#endif
      offerSnapshot()
      offerOpen()
      if !loadBundledScript(name: "app", subdirectory: "app") {
        print("[wear] no app/app.js in the bundle — run \"wear sync\"")
      }
      WearPerf.bundleLoaded()
    }
  }

  /// Must be called on jsQueue, after bootstrap.js and before the app script.
  /// Offers the script about to run the snapshot the app saved when it left
  /// the front. It is read once: the file is gone after this.
  private func offerSnapshot() {
    guard
      let restored = snapshots.take(
        now: Date(), version: WearSnapshot.appVersion(), build: WearSnapshot.appBuild())
    else { return }
    // The scroll positions reach the render model before any render of the
    // script does: both go through the main queue, in this order.
    if !restored.scroll.isEmpty {
      let positions = restored.scroll
      let generation = self.generation
      DispatchQueue.main.async { [weak self] in
        if let self = self, self.generation == generation {
          self.model.scroll.restore(positions)
        }
      }
    }
    // The text is passed as a value; bootstrap.js parses it.
    callNow("__wearRestore", [.string(restored.snapshot)])
  }

  /// Must be called on jsQueue, after offerSnapshot and before the app script.
  /// Offers the script about to run the open request WearOpen holds for it,
  /// as a string value that bootstrap.js keeps for the script. In the same
  /// step this runtime becomes the one WearOpen tells of a request submitted
  /// later: the script hears the Ui event `open` and takes the request with
  /// Ui.takeOpen. An event sent while the app script loads waits behind it on
  /// this queue, and the script asks once after its first render anyway.
  private func offerOpen() {
    let request = WearOpen.shared.offer { [weak self] in
      self?.emitPluginEvent("Ui", "open", dataJson: "{}")
    }
    guard let text = request else { return }
    callNow("__wearOpen", [.string(text)])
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
  /// - when the app is in front, the old script is told that the app leaves
  ///   the front, as when the user leaves it: its onPause runs and, with
  ///   `restore`, it saves its snapshot. Away from the front it did that when
  ///   the app left;
  /// - the generation moves on, so no answer to a request of the old script
  ///   (fetch, plugin call, render) reaches the new one, and every timer of the
  ///   old script is cancelled and forgotten (their ids start again at 1);
  /// - the QuickJS runtime and context of the old script are freed and a new
  ///   engine is created; globals, closures and pending jobs are gone with it;
  /// - the dev channel says hello again and drops what the old script posted;
  /// - the render model forgets the old screens;
  /// - bootstrap.js and the transport script are evaluated, the snapshot is
  ///   offered as a launch offers it (offerSnapshot), as is the open request
  ///   held for the app (offerOpen), and `source` is
  ///   evaluated: an app with `restore` comes back on the screens it showed,
  ///   with its state, within the limits of a relaunch. With `keepSnapshot`
  ///   (the reload of a test run) the snapshot stays where it is and none is
  ///   offered; the open request held for the app is offered either way;
  /// - once `source` has loaded, it is told the phase the app is in, as a
  ///   launch tells it. The script ignores the first phase it is told, so
  ///   without this its first move away from the front would run no onPause
  ///   and save no snapshot.
  ///
  /// What stays: registered plugins and their native state (storage values,
  /// a running health stream, which the new script subscribes to again) and
  /// the dev channel, except the per-script state each plugin resets through
  /// scriptResetHooks (the speech and cue that are playing, a sign-in that
  /// waits, attestation calls that wait). When `source` throws while
  /// loading, the error goes through the channel and the screen says that the
  /// reload failed; the next successful reload recovers.
  func restartScript(_ source: String, build: String, keepSnapshot: Bool = false) {
    jsQueue.async { [self] in
      let phase = lastPhase
      if phase == "active" { sendPhase("inactive") }
      generationLock.lock()
      scriptGeneration += 1
      generationLock.unlock()
      for work in timers.values { work.cancel() }
      timers.removeAll()
      for hook in scriptResetHooks { hook() }
      incompatible = false
      if let old = engine {
        engine = nil
        wear_engine_free(old)
      }
      devChannel?.scriptRestarting()
      DispatchQueue.main.async { [weak self] in self?.model.resetForReload() }
      engine = wear_engine_new()
      loadBundledScript(name: "bootstrap", subdirectory: nil)
      if devChannel != nil {
        evaluateScript(WearDevChannel.bootstrapScript, filename: "devchannel.js")
      }
      // A reload of a test run keeps the snapshot for the app and offers none.
      if !keepSnapshot { offerSnapshot() }
      // The open request held for the app is offered to every new script:
      // the request of a test run's relaunch comes this way.
      offerOpen()
      // A script that throws while loading is reported once, as the error
      // event of this reload (runEntry).
      if evaluateScript(source, filename: "app.js", context: "reload of build \(build)") != nil {
        DispatchQueue.main.async { [weak self] in self?.model.showReloadFailure() }
      } else if let phase = phase {
        if let display = lastDisplay { tellDisplay(display) }
        tellPhase(phase)
      }
    }
  }

  /// Development builds only: the development channel's display instruction.
  func forceDisplay(dimmed: Bool) {
    DispatchQueue.main.async { [weak self] in self?.model.forceDimmed(dimmed) }
  }

  /// Development builds only: an `error` event for the developer tools.
  private func postErrorEvent(context: String, message: String) {
    let event: [String: Any] = [
      "type": "error",
      "at": Int64(Date().timeIntervalSince1970 * 1000),
      "context": context,
      "name": "Error",
      "message": message,
    ]
    if let data = try? JSONSerialization.data(withJSONObject: [event]),
      let json = String(data: data, encoding: .utf8)
    {
      devChannel?.post(json)
    }
  }
#endif

  // MARK: - the API of native plugins (built-in ones and Native/AppPlugins.swift)

  /// Register a native plugin so JS calls through @wearjs/core reach it. A
  /// handler registered here after the built-in ones (registerAppPlugins)
  /// replaces a built-in one of the same name.
  func registerPlugin(_ name: String, handler: @escaping WearPluginHandler) {
    plugins[name] = handler
  }

  /// Send a plugin event to its JS listeners. `dataJson` is a JSON object as
  /// text. May be called from any thread.
  func emitPluginEvent(_ plugin: String, _ event: String, dataJson: String) {
    callGlobal("__wearNativeEvent", [.string(plugin), .string(event), .string(dataJson)])
  }

  /// Runs `hook` on the JS queue each time a development reload replaces the
  /// script, before the new one starts: a plugin drops there what belongs to
  /// the old script (a call it waits on, a sound that plays). Call it while
  /// registering.
  func onScriptReset(_ hook: @escaping () -> Void) {
    scriptResetHooks.append(hook)
  }

  /// Runs `hook` with the app's phase ("active", "inactive" or "background")
  /// each time the app reports one, on the thread that reports it. A plugin
  /// may also observe the app's notifications itself. Call it while registering.
  func onPhase(_ hook: @escaping (String) -> Void) {
    phaseHooks.append(hook)
  }

  /// Why `url`'s host is outside a non-empty network.allow, or nil. A plugin
  /// that opens a connection of its own checks its URL with it.
  func networkViolation(_ url: URL) -> String? {
    wearAllowListViolation(url)
  }

  /// Tell the JS app its phase: "active", "inactive" or "background". May be
  /// called from any thread. The report is handled in one job on the JS queue,
  /// so a snapshot saved while handling an earlier pause is in place before the
  /// one removed here, once the app is in front again; the snapshot that
  /// outlives a later pause is therefore the newest. Leaving the front keeps
  /// the process running until the JS queue has handled the report (the app's
  /// onPause and its save).
  func reportPhase(_ phase: String) {
    for hook in phaseHooks { hook(phase) }
    jsQueue.async { [weak self] in
      guard let self = self else { return }
      self.tellPhase(phase)
      if phase == "active" { self.snapshots.remove() }
    }
    if phase != "active" {
      ProcessInfo.processInfo.performExpiringActivity(withReason: "wear.lifecycle") { [weak self] expired in
        if !expired { self?.jsQueue.sync {} }
      }
    }
  }

  /// Tell the JS app that the screen dimmed or is on again: `json` is the data
  /// of the Ui display event (WearDisplay.event). May be called from any
  /// thread; handled on the JS queue ahead of a phase reported after it.
  func reportDisplay(_ json: String) {
    jsQueue.async { [weak self] in self?.tellDisplay(json) }
  }

  /// Must be called on jsQueue. Hands the display event to the script and
  /// remembers a dimmed one for a development reload.
  private func tellDisplay(_ json: String) {
    lastDisplay = json.contains(#""state":"dimmed""#) ? json : nil
    callNow("__wearNativeEvent", [.string("Ui"), .string("display"), .string(json)])
  }

  /// Must be called on jsQueue. Hands `phase` to the script as a Ui lifecycle
  /// event and remembers it for a development reload.
  private func tellPhase(_ phase: String) {
    lastPhase = phase
    sendPhase(phase)
  }

  /// Must be called on jsQueue. The Ui lifecycle event alone: a development
  /// reload pauses the old script with it and leaves `lastPhase` as it is.
  private func sendPhase(_ phase: String) {
    // `phase` is one of the shell's three constants.
    callNow("__wearNativeEvent", [.string("Ui"), .string("lifecycle"), .string("{\"phase\":\"\(phase)\"}")])
  }

  /// Must be called on jsQueue.
  @discardableResult
  private func loadBundledScript(name: String, subdirectory: String?) -> Bool {
    guard
      let url = Bundle.main.url(forResource: name, withExtension: "js", subdirectory: subdirectory),
      let source = try? String(contentsOf: url, encoding: .utf8)
    else { return false }
    evaluateScript(source, filename: url.lastPathComponent)
    return true
  }

  /// Evaluates a whole script file: bootstrap.js, the developer-tools transport
  /// or the app bundle. Must be called on jsQueue. Returns the engine's error
  /// message, if any. `context` names the evaluation in the error event of a
  /// development build (runEntry).
  @discardableResult
  private func evaluateScript(_ source: String, filename: String, context: String? = nil) -> String? {
    enter(filename, context: context) { engine in wear_engine_eval(engine, source, filename) }
  }

  /// Calls a global function of the script with values. Thread-safe: always
  /// queued on the JS thread, never run inline. With `generation`, the call is
  /// dropped when the script it was meant for has been replaced; the check and
  /// the call run in the same job, so no reload falls between them.
  func callGlobal(_ name: String, _ args: [WearArg], generation: Int? = nil) {
    jsQueue.async { [self] in
      if let generation = generation, generation != self.generation { return }
      callNow(name, args)
    }
  }

  /// Must be called on jsQueue, as a job of its own. A name that is not a
  /// function of the script is skipped.
  @discardableResult
  private func callNow(_ name: String, _ args: [WearArg]) -> String? {
    enter(name) { engine in
      guard let call = wear_call_begin(engine, name) else { return nil }
      for argument in args {
        switch argument {
        case let .string(text):
          var text = text
          text.withUTF8 { bytes in
            wear_call_string(
              call, UnsafeRawPointer(bytes.baseAddress)?.assumingMemoryBound(to: CChar.self), bytes.count)
          }
        case let .number(value): wear_call_number(call, value)
        case let .bool(value): wear_call_bool(call, value ? 1 : 0)
        case .undefined: wear_call_undefined(call)
        }
      }
      return wear_call_invoke(call)
    }
  }

  /// The one entry into the engine; must be called on jsQueue. `body` runs one
  /// evaluation or one call, which drains the promise jobs it queued within
  /// the same time limit. An entry that is asked for while another one runs (a
  /// handler that reaches back into the script while the script is calling the
  /// shell) is not run inside it: it waits, and runs after the running entry
  /// and its drain, in arrival order, as an entry of its own with its own
  /// limit. The waiting entries run from the outermost call only, one after
  /// another, so a chain of them does not nest. Returns the entry's error
  /// message, or nil (always nil for an entry that waited).
  @discardableResult
  private func enter(
    _ label: String, context: String? = nil,
    _ body: @escaping (UnsafeMutableRawPointer) -> UnsafeMutablePointer<CChar>?
  ) -> String? {
    if entering {
      waitingEntries.append { [weak self] in _ = self?.runEntry(label, context: context, body) }
      return nil
    }
    let message = runEntry(label, context: context, body)
    while !waitingEntries.isEmpty {
      waitingEntries.removeFirst()()
    }
    return message
  }

  /// One entry: `body`, the report of its error, and the report of the
  /// rejections no handler took. `entering` is true for its whole length. A
  /// development build also sends the error to the developer tools as an
  /// `error` event, whose context is `context`, or the entry's label.
  private func runEntry(
    _ label: String, context: String? = nil,
    _ body: (UnsafeMutableRawPointer) -> UnsafeMutablePointer<CChar>?
  ) -> String? {
    guard let engine = engine else { return nil }
    entering = true
    defer { entering = false }
    var message: String?
    if let error = body(engine) {
      message = String(cString: error)
      free(error)
    }
    if let message = message {
#if DEBUG
      print("[wear js error] \(message)")
      // After a protocol mismatch the shell's event of the mismatch stands for
      // the error the script throws because of it (handleIncompatible).
      if !incompatible {
        postErrorEvent(context: context ?? "uncaught error in \(label)", message: message)
      }
#else
      // Release builds print no script-provided text.
      print("[wear js error] in \(label)")
#endif
    }
    while let report = wear_engine_take_rejection(engine) {
      reportUnhandledRejection(String(cString: report))
      free(report)
    }
    return message
  }

  /// A promise rejection no handler took: reported as an uncaught error is,
  /// never thrown into the script.
  private func reportUnhandledRejection(_ message: String) {
#if DEBUG
    print("[wear js error] \(message)")
    postErrorEvent(context: "unhandled promise rejection", message: message)
#else
    print("[wear js error] unhandled promise rejection")
#endif
  }

#if WEAR_MEASURE
  /// The bytes the engine holds, read on the JS thread: the measure build's
  /// sample of the engine's memory.
  func engineMemoryUsed(_ done: @escaping (Int) -> Void) {
    jsQueue.async { [self] in
      done(engine.map { Int(wear_engine_memory_used($0)) } ?? 0)
    }
  }
#endif

  /// Forward a UI action (tap/select/back) into the JS app.
  func sendAction(handlerId: String, value: String?, renderId: Int? = nil) {
    WearPerf.actionSent()
    var action: [String: Any] = ["handlerId": handlerId]
    if let value = value {
      action["value"] = value
    }
    if let renderId = renderId {
      action["renderId"] = renderId
    }
    let data = try? JSONSerialization.data(withJSONObject: action)
    let json = data.flatMap { String(data: $0, encoding: .utf8) } ?? "{}"
    callGlobal("__wearNativeEvent", [.string("Ui"), .string("action"), .string(json)])
  }

  // MARK: - host operations (called from JS via __wearHost)

  func handleHost(op: String, payloads: [String]) -> String? {
    let payload = payloads.first ?? ""
    switch op {
    case "console":
      // Script console output reaches standard output in debug builds only.
#if DEBUG
      print("[wear js] \(payload)")
#endif
      return nil
    case "bridge":
      guard payloads.count == 4 else {
        print("[wear] malformed bridge message")
        return nil
      }
      handleBridgeMessage(
        callbackId: payloads[0], plugin: payloads[1], method: payloads[2], argsJson: payloads[3])
      return nil
    case "incompatible":
      handleIncompatible(protocol: payload, scriptVersion: payloads.count > 1 ? payloads[1] : "")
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
    case "devchannel.open":
      // An open request of a test run on a device session, submitted as a
      // shell's source submits one; only while a development channel exists.
      if devChannel != nil { WearOpen.shared.submit(text: payload) }
      return nil
#endif
    default:
      return nil
    }
  }

  /// The script speaks another version of a protocol than this shell
  /// (@wearjs/core checks the bridge version when it starts). The app stops:
  /// the render model records it for the mismatch screen, and every later
  /// bridge request of this script is dropped.
  private func handleIncompatible(protocol name: String, scriptVersion: String) {
    let shellVersions = [
      "bridge": WearGenerated.bridgeVersion,
      "schema": WearGenerated.schemaVersion,
      "devtools": WearGenerated.devtoolsVersion,
    ]
    let known = shellVersions[name] != nil
    let message = WearMismatch.debugText(
      protocolName: name, script: scriptVersion,
      shell: shellVersions[name].map { String($0) } ?? "none")
    incompatible = true
#if DEBUG
    postErrorEvent(context: "incompatible \(name) protocol", message: message)
#endif
    // Release builds name the protocol only when it is one the shell knows.
    let protocolName = known ? name : "unknown"
    DispatchQueue.main.async { [weak self] in
      self?.model.recordIncompatible(protocolName, message: message)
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
      self.callNow("__wearTimerFire", [.number(Double(id))])
    }
    timers[id] = work
    jsQueue.asyncAfter(deadline: .now() + max(ms, 0) / 1000, execute: work)
  }

  // MARK: - fetch

  /// Answers a fetch: the body is passed once, as a value.
  private func fetchDone(_ id: Int, _ status: Int, _ body: String, _ error: String, generation: Int) {
    callGlobal(
      "__wearFetchDone", [.number(Double(id)), .number(Double(status)), .string(body), .string(error)],
      generation: generation)
  }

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
      fetchDone(id, 0, "", "invalid URL", generation: generation)
      return
    }
    if let reason = wearNetworkViolation(url) {
      fetchDone(id, 0, "", "blocked by network policy: \(reason)", generation: generation)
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
      self?.fetchDone(id, status, body, error, generation: generation)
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

  /// A bridge request: four strings, with the arguments as JSON text handed to
  /// the handler as they arrived.
  private func handleBridgeMessage(callbackId: String, plugin: String, method: String, argsJson: String) {
    // A script that speaks another protocol version is not served.
    if incompatible { return }
    let generation = self.generation
    guard let handler = plugins[plugin] else {
      if let setting = WearGenerated.disabledPlugins[plugin] {
        respond(
          callbackId: callbackId,
          result: .fail(.disabled, "\(plugin) is disabled: set \(setting) in wear.config.json and run wear sync"),
          generation: generation)
      } else {
        respond(
          callbackId: callbackId,
          result: .fail(.notImplemented, "\(plugin).\(method) is not implemented on \(wearPlatformName)"),
          generation: generation)
      }
      return
    }
    handler(method, argsJson) { [weak self] result in
      // respond → callGlobal is thread-safe (hops to the JS queue).
      self?.respond(callbackId: callbackId, result: result, generation: generation)
    }
  }

  /// Answers a bridge call through __wearNativeResponse(callbackId, dataJson,
  /// errorCode, errorMessage).
  private func respond(callbackId: String, result: WearResult, generation: Int) {
    callGlobal("__wearNativeResponse", wearResponseArgs(callbackId: callbackId, result: result), generation: generation)
  }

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
      case "takeOpen":
        // The held open request, handed over once; no data when none is held.
        if let text = WearOpen.shared.take() {
          complete(.json(text))
        } else {
          complete(.ok)
        }
        return
      default:
        break
      }
      guard method == "render", let data = argsJson.data(using: .utf8) else {
        complete(.fail(.notImplemented, "Ui.\(method) is not supported"))
        return
      }
      // The script that rendered; a render of a replaced script is not drawn.
      let generation = self?.generation
      let applying = WearPerf.begin(.renderApply)
      do {
        // A payload of another schema version that does not decode arrives
        // as an empty payload of its version.
        let payload = try RenderPayload.decode(from: data)
        // A payload of another schema version is a protocol mismatch, handled
        // as the one the script reports: the mismatch screen, one log line,
        // and no later bridge request of this script is served.
        guard payload.matchesSchema else {
          self?.handleIncompatible(protocol: "schema", scriptVersion: String(payload.version))
          WearPerf.end(applying)
          complete(.ok)
          return
        }
        DispatchQueue.main.async {
          if let self = self, self.generation == generation {
            self.model.apply(payload)
          }
          WearPerf.end(applying)
          complete(.ok)
        }
      } catch {
        WearPerf.end(applying)
        complete(.fail(.invalidArgument, "invalid render payload: \(error.localizedDescription)"))
      }
    }
  }

  /// Ui.saveSnapshot: keep the app's snapshot for a relaunch. Runs on jsQueue.
  private func saveSnapshot(_ argsJson: String, _ complete: @escaping WearCompletion) {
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
      complete(.fail(.invalidArgument, "invalid snapshot"))
      return
    }
    if snapshots.write(envelope) {
      complete(.ok)
    } else {
      complete(.fail(.nativeError, "the snapshot could not be written"))
    }
  }

  /// Ui.seedLevels: the payloads of the screens below the top one, before the
  /// first render of a restored stack or of one an open request made, or
  /// after it, when a request replaced the stack. `scroll: "drop"`: the stack
  /// replaced the restored one, and the restored scroll positions above the
  /// root are dropped. `levels` may be empty.
  private func seedLevels(_ argsJson: String, _ complete: @escaping WearCompletion) {
    struct Seed: Decodable {
      let levels: [RenderPayload]
      let scroll: String?
    }
    guard
      let data = argsJson.data(using: .utf8),
      let seed = try? JSONDecoder().decode(Seed.self, from: data)
    else {
      complete(.fail(.invalidArgument, "invalid levels"))
      return
    }
    let generation = self.generation
    DispatchQueue.main.async { [weak self] in
      if let self = self, self.generation == generation {
        if seed.scroll == "drop" { self.model.scroll.dropRestored(levelsAbove: 0) }
        self.model.seed(seed.levels)
      }
      complete(.ok)
    }
  }
}
