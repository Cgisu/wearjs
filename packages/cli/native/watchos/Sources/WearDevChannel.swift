#if DEBUG
import Foundation
import WatchKit
import notify

/// Development builds only. Carries the developer-tools events of the app to
/// the dev server and the server's commands back, over the transport the
/// process environment names (__WEAR_TOKEN_DEV_ENV_TRANSPORT__):
///
/// - "http": hello, event batches and a long-poll for commands against the
///   device routes of the dev server (a watch simulator shares the Mac's
///   loopback).
/// - "console": one "__WEAR_TOKEN_CONSOLE_EVENTS_PREFIX_WORD__ <JSON array>" line per batch on standard
///   output (read by devicectl --console on the Mac); commands are JSON files
///   the Mac copies into Documents/__WEAR_TOKEN_COMMANDS_DIR__/.
///
/// Without __WEAR_TOKEN_DEV_ENV_TRANSPORT__ the channel does not exist. It holds the runtime
/// weakly and a network or file error is retried, never raised. Over http the
/// channel gives up and stops for the rest of the process after
/// `WearDevFailures.limit` failed requests in a row, or when the server
/// answers that it does not know the session the channel registered: the
/// server it was started for is gone, and whatever listens on its address
/// later is not talked to.
///
/// A "reload" instruction, an item of the commands array with a "channel" key
/// that is never passed to JavaScript, makes the runtime restart its script
/// with a new bundle. It is read from the dev
/// server's bundle route (http) or from Documents/__WEAR_TOKEN_BUNDLE_DIR__/<id>.js
/// (console); nothing else can supply a script.
final class WearDevChannel {
  enum Kind {
    case http(server: URL, token: String)
    case console
  }

  struct Config {
    let kind: Kind
    let clientId: String

    static func fromEnvironment(
      _ env: [String: String] = ProcessInfo.processInfo.environment
    ) -> Config? {
      guard let transport = env["__WEAR_TOKEN_DEV_ENV_TRANSPORT__"], !transport.isEmpty else { return nil }
      let client = env["__WEAR_TOKEN_DEV_ENV_CLIENT__"].flatMap { $0.isEmpty ? nil : $0 } ?? UUID().uuidString
      switch transport {
      case "console":
        return Config(kind: .console, clientId: client)
      case "http":
        guard
          let server = env["__WEAR_TOKEN_DEV_ENV_SERVER__"].flatMap({ URL(string: $0) }),
          let scheme = server.scheme?.lowercased(), scheme == "http" || scheme == "https",
          let token = env["__WEAR_TOKEN_DEV_ENV_TOKEN__"], !token.isEmpty
        else {
          print("[wear] dev channel not started: the http transport needs __WEAR_TOKEN_DEV_ENV_SERVER__ and __WEAR_TOKEN_DEV_ENV_TOKEN__")
          return nil
        }
        return Config(kind: .http(server: server, token: token), clientId: client)
      default:
        print("[wear] dev channel not started: unknown __WEAR_TOKEN_DEV_ENV_TRANSPORT__ \(transport)")
        return nil
      }
    }
  }

  /// JavaScript that connects the app's developer-tools hook to this channel.
  static let bootstrapScript = """
__WEAR_TOKEN_DEV_TRANSPORT_SCRIPT__"""

  private static let pollSeconds = 25
  private static let maxOutbox = 100
  /// The largest script a development build loads.
  static let maxBundleBytes = __WEAR_TOKEN_MAX_BUNDLE_BYTES__

  private weak var runtime: WearRuntime?
  private let config: Config
  /// All state below is touched on this queue only.
  private let queue = DispatchQueue(label: "wear-dev-channel")
  private var stopped = false

  // http transport
  private var session: URLSession?
  private var sessionId: String?
  private var connecting = false
  private var outbox: [String] = []
  private var sending = false
  private var polling = false
  private var backoff: TimeInterval = 1
  private var failures = WearDevFailures()
  private var retry: DispatchWorkItem?
  /// The script restarted: say hello again (same client id) once no batch of the old script is in flight.
  private var rehello = false
  /// The build the running script was loaded from by a reload; sent with every later hello so the
  /// server can tell whether this app runs an older script than the newest build.
  private var loadedBundle: String?

  // console transport
  private var timer: DispatchSourceTimer?
  private var notifyToken: Int32 = 0
  private var notifyRegistered = false
  private var active = true
  private var lifecycle: [NSObjectProtocol] = []
  /// Command files already handed on, by name, with the time each was read.
  /// A file is deleted a few seconds after it was read, not at once: devicectl
  /// looks a file up again after writing it, and when the file is already gone
  /// the copy ends with an error on the Mac although the command arrived
  /// (measured: about one copy in thirty). Used on the channel queue only.
  private var deliveredCommands: [String: Date] = [:]
  private static let commandFileGrace: TimeInterval = 3

  init(config: Config, runtime: WearRuntime) {
    self.config = config
    self.runtime = runtime
  }

  func start() {
    queue.async { [weak self] in
      guard let self = self, !self.stopped else { return }
      switch self.config.kind {
      case .http: self.startHttp()
      case .console: self.startConsole()
      }
    }
  }

  func stop() {
    queue.async { [weak self] in
      guard let self = self else { return }
      self.stopped = true
      self.retry?.cancel()
      self.retry = nil
      self.session?.invalidateAndCancel()
      self.session = nil
      self.timer?.cancel()
      self.timer = nil
      if self.notifyRegistered {
        notify_cancel(self.notifyToken)
        self.notifyRegistered = false
      }
      for observer in self.lifecycle { NotificationCenter.default.removeObserver(observer) }
      self.lifecycle = []
      self.outbox = []
    }
  }

  /// One JSON array of events from JavaScript. Never blocks the caller.
  func post(_ json: String) {
    queue.async { [weak self] in
      guard let self = self, !self.stopped else { return }
      switch self.config.kind {
      case .http:
        self.outbox.append(json)
        if self.outbox.count > WearDevChannel.maxOutbox { self.outbox.removeFirst() }
        self.pump()
      case .console:
        self.writeEventsLine(json)
      }
    }
  }

  /// The script restarts with a new bundle. Everything the old script posted
  /// is dropped and the session says hello again: the relay clears its buffer
  /// for this client id, the tools start over, and the new script's starting
  /// snapshot follows. Called before the new script is evaluated, so its
  /// events queue up behind this.
  func scriptRestarting() {
    queue.async { [weak self] in
      guard let self = self, !self.stopped else { return }
      self.outbox = []
      switch self.config.kind {
      case .http:
        self.sessionId = nil
        self.rehello = true
        self.pump()
      case .console:
        // A second ready line from the same process: the Mac says hello again for it.
        self.writeLine("__WEAR_TOKEN_CONSOLE_READY_PREFIX__\(self.config.clientId) \(wearShellFingerprint)")
      }
    }
  }

  /// Hand commands (a JSON object or array) to JavaScript on its own queue,
  /// as one string value.
  private func deliver(_ json: String) {
    runtime?.callGlobal("__wearDevtoolsCommand", [.string(json)])
  }

  /// Split what the server or the Mac sent: items with a "channel" key are
  /// instructions for this class, the rest are protocol commands for JavaScript,
  /// passed on in their order. Without an instruction the text goes through unchanged.
  private func receive(_ json: String) {
    guard
      let data = json.data(using: .utf8),
      let parsed = try? JSONSerialization.jsonObject(with: data)
    else {
      deliver(json)
      return
    }
    let items = (parsed as? [Any]) ?? [parsed]
    let hasInstruction = items.contains { ($0 as? [String: Any])?["channel"] != nil }
    guard hasInstruction else {
      deliver(json)
      return
    }
    var commands: [Any] = []
    func passCommands(_ owner: WearDevChannel) {
      guard !commands.isEmpty,
        let data = try? JSONSerialization.data(withJSONObject: commands),
        let text = String(data: data, encoding: .utf8)
      else { return }
      commands = []
      owner.deliver(text)
    }
    for item in items {
      if let object = item as? [String: Any], let channel = object["channel"] as? String {
        passCommands(self)
        instruct(channel, object)
      } else {
        commands.append(item)
      }
    }
    passCommands(self)
  }

  private func instruct(_ channel: String, _ item: [String: Any]) {
    if channel == "display" {
      // Dims the screen as the always-on display does, or turns it on again.
      guard let state = item["state"] as? String, state == "dimmed" || state == "on" else {
        print("[wear] dev channel: ignored a display instruction without a state of dimmed or on")
        return
      }
      runtime?.forceDisplay(dimmed: state == "dimmed")
      return
    }
    guard channel == "reload" else {
      print("[wear] dev channel: ignored an unknown instruction")
      return
    }
    guard let id = item["bundle"] as? String, wearIsBundleId(id) else {
      print("[wear] dev channel: ignored a reload without a valid bundle id")
      return
    }
    // A reload of a test run (wear test --target) leaves the snapshot the app
    // saved for a relaunch where it is and offers none.
    let keepSnapshot = item["keepSnapshot"] as? Bool ?? false
    switch config.kind {
    case .http: fetchBundle(id, keepSnapshot: keepSnapshot)
    case .console: loadBundleFile(id, keepSnapshot: keepSnapshot)
    }
  }

  /// Start the script of a loaded bundle. Called on the channel queue.
  private func restart(with data: Data, build: String, keepSnapshot: Bool) {
    guard let source = wearDevBundleSource(data, limit: WearDevChannel.maxBundleBytes) else {
      print("[wear] dev channel: build \(build) is too large or not text; not loaded")
      return
    }
    print("[wear] dev channel: loading build \(build) (\(data.count) bytes)")
    loadedBundle = build
    runtime?.restartScript(source, build: build, keepSnapshot: keepSnapshot)
  }

  // MARK: - http transport

  private func startHttp() {
    let configuration = URLSessionConfiguration.ephemeral
    configuration.requestCachePolicy = .reloadIgnoringLocalCacheData
    configuration.urlCache = nil
    configuration.waitsForConnectivity = false
    // Longer than the poll, so an idle poll ends at the server, not here.
    configuration.timeoutIntervalForRequest = TimeInterval(WearDevChannel.pollSeconds + 15)
    configuration.timeoutIntervalForResource = TimeInterval(WearDevChannel.pollSeconds + 35)
    session = URLSession(configuration: configuration)
    lifecycle.append(
      NotificationCenter.default.addObserver(
        forName: WKApplication.didBecomeActiveNotification, object: nil, queue: nil
      ) { [weak self] _ in self?.queue.async { self?.wake() } })
    connect()
  }

  private func endpoint(_ route: String, _ items: [URLQueryItem]) -> URL? {
    guard
      case .http(let server, let token) = config.kind,
      var parts = URLComponents(url: server, resolvingAgainstBaseURL: false)
    else { return nil }
    parts.path = route
    parts.queryItems = [URLQueryItem(name: "token", value: token)] + items
    return parts.url
  }

  /// Status 0 means the request failed before an answer. Completes on the channel queue.
  private func send(
    _ method: String, _ route: String, query: [URLQueryItem] = [], body: Data? = nil,
    done: @escaping (Int, Data?) -> Void
  ) {
    guard let session = session, let url = endpoint(route, query) else {
      done(0, nil)
      return
    }
    var request = URLRequest(url: url)
    request.httpMethod = method
    request.cachePolicy = .reloadIgnoringLocalCacheData
    if let body = body {
      request.httpBody = body
      request.setValue("application/json", forHTTPHeaderField: "Content-Type")
    }
    session.dataTask(with: request) { [weak self] data, response, _ in
      let status = (response as? HTTPURLResponse)?.statusCode ?? 0
      self?.queue.async {
        guard let self = self, !self.stopped else { return }
        done(status, data)
      }
    }.resume()
  }

  private func connect() {
    guard !stopped, sessionId == nil, !connecting else { return }
    connecting = true
    var hello: [String: Any] = [
      "clientId": config.clientId,
      "platform": "watchos",
      "appId": Bundle.main.bundleIdentifier ?? "unknown",
      "name": WKInterfaceDevice.current().name,
      "protocolVersion": WearGenerated.devtoolsVersion,
      "shell": wearShellFingerprint,
    ]
    if let bundle = loadedBundle { hello["bundle"] = bundle }
    let body = try? JSONSerialization.data(withJSONObject: hello)
    send("POST", "/__wear/device/hello", body: body) { [weak self] status, data in
      guard let self = self else { return }
      self.connecting = false
      guard
        status == 200, let data = data,
        let answer = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
        let id = answer["sessionId"] as? String
      else {
        self.fail()
        return
      }
      self.sessionId = id
      self.succeeded()
      self.rehello = false
      self.pump()
      self.poll()
    }
  }

  private func pump() {
    guard !stopped, !sending else { return }
    guard let id = sessionId else {
      if rehello { connect() }
      return
    }
    guard let batch = outbox.first else { return }
    sending = true
    send(
      "POST", "/__wear/device/events", query: [URLQueryItem(name: "session", value: id)],
      body: Data(batch.utf8)
    ) { [weak self] status, _ in
      guard let self = self else { return }
      self.sending = false
      switch status {
      case 200..<300, 400, 413:
        // Delivered, or refused for good (malformed or too large): drop it either way.
        if self.outbox.first == batch { self.outbox.removeFirst() }
        self.succeeded()
        self.pump()
      case 404:
        self.lost()
      default:
        self.fail()
      }
    }
  }

  private func poll() {
    guard !stopped, !polling, let id = sessionId else { return }
    polling = true
    send(
      "GET", "/__wear/device/commands",
      query: [
        URLQueryItem(name: "session", value: id),
        URLQueryItem(name: "wait", value: String(WearDevChannel.pollSeconds)),
      ]
    ) { [weak self] status, data in
      guard let self = self else { return }
      self.polling = false
      switch status {
      case 200:
        if let data = data, let text = String(data: data, encoding: .utf8), text != "[]" {
          self.receive(text)
        }
        self.succeeded()
        self.poll()
      case 404:
        self.lost()
      default:
        self.fail()
      }
    }
  }

  /// The server answered 404 for the session it gave this channel.
  private func lost() {
    giveUp("the dev server does not know this app's session")
  }

  private func succeeded() {
    backoff = 1
    failures.reset()
  }

  /// Stops the channel for the rest of the process. Called on the channel queue.
  private func giveUp(_ reason: String) {
    guard !stopped else { return }
    print("[wear] dev channel stopped: \(reason). Launch the app from wear dev to connect again.")
    stop()
    stopped = true
  }

  /// A failed request: retry after 1 s, doubling to 15 s. A retry resumes every
  /// request of the channel, so a failure while one waits belongs to its round;
  /// the channel gives up when the rounds in a row reach the limit.
  private func fail() {
    guard !stopped, retry == nil else { return }
    if failures.fail() {
      giveUp("the dev server did not answer \(WearDevFailures.limit) requests in a row")
      return
    }
    let delay = backoff
    backoff = min(backoff * 2, 15)
    let item = DispatchWorkItem { [weak self] in
      self?.retry = nil
      self?.resume()
    }
    retry = item
    queue.asyncAfter(deadline: .now() + delay, execute: item)
  }

  private func resume() {
    if sessionId == nil {
      connect()
    } else {
      pump()
      poll()
    }
  }

  /// The app became active again: retry at once instead of waiting out a back-off.
  private func wake() {
    guard !stopped else { return }
    retry?.cancel()
    retry = nil
    backoff = 1
    resume()
  }

  /// The server's current bundle, if it is the build the instruction names.
  private func fetchBundle(_ id: String, keepSnapshot: Bool) {
    guard
      case .http = config.kind, let session = sessionId,
      let url = endpoint("__WEAR_TOKEN_BUNDLE_ROUTE__", [URLQueryItem(name: "session", value: session)])
    else { return }
    let download = WearBundleDownload(limit: WearDevChannel.maxBundleBytes) { [weak self] status, header, data in
      self?.queue.async {
        guard let self = self, !self.stopped else { return }
        switch wearDevBundleAnswer(status: status, header: header, data: data, expected: id) {
        case .failed:
          print("[wear] dev channel: the bundle request failed (status \(status))")
        case .otherBuild:
          // A newer build exists: its own instruction is queued behind this one.
          print("[wear] dev channel: skipped build \(id); the server holds build \(header ?? "?")")
        case .load(let data):
          self.restart(with: data, build: id, keepSnapshot: keepSnapshot)
        }
      }
    }
    download.start(url)
  }

  // MARK: - console transport

  private var bundlesDirectory: URL? {
    FileManager.default.urls(for: .documentDirectory, in: .userDomainMask).first?
      .appendingPathComponent("__WEAR_TOKEN_BUNDLE_DIR__", isDirectory: true)
  }

  /// Read the bundle the Mac copied in before it sent the instruction, then
  /// delete the bundle files that are not newer than it. A newer file is the
  /// next build, which the Mac may already have copied while its instruction
  /// is still on the way; deleting it would make that reload fail.
  private func loadBundleFile(_ id: String, keepSnapshot: Bool) {
    guard let directory = bundlesDirectory else { return }
    let manager = FileManager.default
    let name = "\(id).js"
    let file = directory.appendingPathComponent(name)
    guard
      let attributes = try? manager.attributesOfItem(atPath: file.path),
      let size = (attributes[.size] as? NSNumber)?.intValue
    else {
      print("[wear] dev channel: build \(id) is not in Documents/__WEAR_TOKEN_BUNDLE_DIR__")
      return
    }
    guard size <= WearDevChannel.maxBundleBytes, let data = try? Data(contentsOf: file) else {
      print("[wear] dev channel: build \(id) is too large or unreadable; not loaded")
      return
    }
    restart(with: data, build: id, keepSnapshot: keepSnapshot)
    let loadedDate = attributes[.modificationDate] as? Date
    for other in (try? manager.contentsOfDirectory(atPath: directory.path)) ?? [] where other != name {
      let path = directory.appendingPathComponent(other)
      let otherDate = (try? manager.attributesOfItem(atPath: path.path))?[.modificationDate] as? Date
      // Without both dates the file is left alone.
      if let loadedDate = loadedDate, let otherDate = otherDate, otherDate <= loadedDate {
        try? manager.removeItem(at: path)
      }
    }
  }

  private var commandsDirectory: URL? {
    FileManager.default.urls(for: .documentDirectory, in: .userDomainMask).first?
      .appendingPathComponent("__WEAR_TOKEN_COMMANDS_DIR__", isDirectory: true)
  }

  private func startConsole() {
    // devicectl reads a pipe: without line buffering a batch could sit in the
    // stdio buffer while the app is suspended.
    setvbuf(stdout, nil, _IOLBF, 0)
    if let directory = commandsDirectory {
      let manager = FileManager.default
      try? manager.createDirectory(at: directory, withIntermediateDirectories: true)
      for name in (try? manager.contentsOfDirectory(atPath: directory.path)) ?? [] {
        try? manager.removeItem(at: directory.appendingPathComponent(name))
      }
    }
    // Bundles of an earlier run are stale: the app starts with the one it was built with.
    if let directory = bundlesDirectory {
      let manager = FileManager.default
      try? manager.removeItem(at: directory)
      try? manager.createDirectory(at: directory, withIntermediateDirectories: true)
    }
    // While the app runs, poll; a Darwin notification from the Mac makes the
    // next look immediate.
    let source = DispatchSource.makeTimerSource(queue: queue)
    source.schedule(deadline: .now() + .milliseconds(500), repeating: .milliseconds(500))
    source.setEventHandler { [weak self] in
      guard let self = self, self.active else { return }
      self.drainCommands()
    }
    source.resume()
    timer = source
    var token: Int32 = 0
    let status = notify_register_dispatch("__WEAR_TOKEN_COMMAND_NOTIFICATION__", &token, queue) { [weak self] _ in
      self?.drainCommands()
    }
    if status == UInt32(NOTIFY_STATUS_OK) {
      notifyToken = token
      notifyRegistered = true
    }
    let center = NotificationCenter.default
    lifecycle.append(
      center.addObserver(forName: WKApplication.didBecomeActiveNotification, object: nil, queue: nil) {
        [weak self] _ in self?.queue.async { self?.active = true; self?.drainCommands() }
      })
    lifecycle.append(
      center.addObserver(forName: WKApplication.willResignActiveNotification, object: nil, queue: nil) {
        [weak self] _ in self?.queue.async { self?.active = false }
      })
    writeLine("__WEAR_TOKEN_CONSOLE_READY_PREFIX__\(config.clientId) \(wearShellFingerprint)")
  }

  /// One stdio call per line, so a line never mixes with other output.
  private func writeLine(_ line: String) {
    fputs(line + "\n", stdout)
    fflush(stdout)
  }

  private func writeEventsLine(_ json: String) {
    var text = json
    if text.contains("\n") || text.contains("\r") {
      // JSON.stringify never emits a raw line break; re-encode anything that does.
      guard
        let object = try? JSONSerialization.jsonObject(with: Data(text.utf8), options: [.fragmentsAllowed]),
        let data = try? JSONSerialization.data(withJSONObject: object, options: [.fragmentsAllowed]),
        let encoded = String(data: data, encoding: .utf8)
      else { return }
      text = encoded
    }
    writeLine("__WEAR_TOKEN_CONSOLE_EVENTS_PREFIX__\(text)")
  }

  /// Deliver the command files in name order, each one once, and delete a
  /// delivered file after the grace period.
  private func drainCommands() {
    guard !stopped, let directory = commandsDirectory else { return }
    let manager = FileManager.default
    let now = Date()
    for (name, readAt) in deliveredCommands
    where now.timeIntervalSince(readAt) >= WearDevChannel.commandFileGrace {
      try? manager.removeItem(at: directory.appendingPathComponent(name))
      deliveredCommands[name] = nil
    }
    let names = ((try? manager.contentsOfDirectory(atPath: directory.path)) ?? [])
      .filter { $0.hasSuffix(".json") && deliveredCommands[$0] == nil }
      .sorted()
    for name in names {
      let file = directory.appendingPathComponent(name)
      guard let data = try? Data(contentsOf: file) else { continue }
      if (try? JSONSerialization.jsonObject(with: data)) == nil {
        // A file still being written is left for the next look; an old one is bad.
        let modified = (try? file.resourceValues(forKeys: [.contentModificationDateKey]))?
          .contentModificationDate
        if let modified = modified, Date().timeIntervalSince(modified) < 2 { return }
        print("[wear] dev channel: discarded a malformed command file")
        try? manager.removeItem(at: file)
        continue
      }
      receive(String(decoding: data, as: UTF8.self))
      deliveredCommands[name] = Date()
    }
  }
}

/// One bounded download of a bundle: it reads the status and the build id
/// header, and ends the transfer as soon as more than `limit` bytes arrive.
private final class WearBundleDownload: NSObject, URLSessionDataDelegate {
  private let limit: Int
  private let finished: (Int, String?, Data?) -> Void
  private var received: WearBoundedBody
  private var status = 0
  private var header: String?

  init(limit: Int, finished: @escaping (Int, String?, Data?) -> Void) {
    self.limit = limit
    self.finished = finished
    self.received = WearBoundedBody(limit: limit)
  }

  func start(_ url: URL) {
    let configuration = URLSessionConfiguration.ephemeral
    configuration.requestCachePolicy = .reloadIgnoringLocalCacheData
    configuration.urlCache = nil
    configuration.timeoutIntervalForRequest = 30
    configuration.timeoutIntervalForResource = 60
    let session = URLSession(configuration: configuration, delegate: self, delegateQueue: nil)
    var request = URLRequest(url: url)
    request.cachePolicy = .reloadIgnoringLocalCacheData
    session.dataTask(with: request).resume()
    // The session keeps this object alive until the task ends.
    session.finishTasksAndInvalidate()
  }

  func urlSession(
    _ session: URLSession, dataTask: URLSessionDataTask, didReceive response: URLResponse,
    completionHandler: @escaping (URLSession.ResponseDisposition) -> Void
  ) {
    if let http = response as? HTTPURLResponse {
      status = http.statusCode
      header = http.value(forHTTPHeaderField: "__WEAR_TOKEN_BUNDLE_ID_HEADER__")
      if !received.accept(expectedLength: http.expectedContentLength) {
        completionHandler(.cancel)
        return
      }
    }
    completionHandler(.allow)
  }

  func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive data: Data) {
    if !received.append(data) {
      dataTask.cancel()
    }
  }

  func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
    if received.exceeded {
      print("[wear] dev channel: refused a bundle over \(limit) bytes")
      finished(0, nil, nil)
    } else if error != nil {
      finished(0, nil, nil)
    } else {
      finished(status, header, received.data)
    }
  }
}
#endif
