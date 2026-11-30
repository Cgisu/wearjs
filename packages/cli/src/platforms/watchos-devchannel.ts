/**
 * The development channel of the watchOS shell: how an app started by
 * `wear dev --target watchos` reaches the dev server's device sessions.
 *
 * Everything here is compiled in Debug configurations only (`#if DEBUG`); a
 * Release build contains neither the type nor the host operations that call it.
 *
 * Constraints that shape it (measured on a physical watch):
 * - `URLSessionWebSocketTask` fails at once with NSURLErrorDomain -1009 on a
 *   watch, and plain HTTP to the Mac's LAN address times out. A simulator
 *   shares the Mac's loopback, so it can use HTTP to 127.0.0.1.
 * - `devicectl device process launch --console` streams the app's standard
 *   output to the Mac, and `devicectl device copy to` writes files into the
 *   app's data container. A physical watch therefore uses the `console`
 *   transport: events leave as lines on standard output, commands arrive as
 *   files that the Mac copies in.
 * - A watch app is suspended almost at once when the display is off, so no
 *   part of the channel relies on timers firing; every step is retried from
 *   whatever event wakes the app next.
 */

/** Environment variables the CLI sets for the app. */
export const DEV_ENV = {
  transport: 'WEAR_DEV_TRANSPORT',
  server: 'WEAR_DEV_SERVER',
  token: 'WEAR_DEV_TOKEN',
  client: 'WEAR_DEV_CLIENT',
} as const

/** Prefix of a line that carries one batch of events on standard output. */
export const CONSOLE_EVENTS_PREFIX = '@@wear-devtools '
/** Prefix of the line that says the channel is up; followed by the client id. */
export const CONSOLE_READY_PREFIX = '@@wear-devtools-ready '
/** Where the console transport looks for command files, relative to Documents/. */
export const COMMANDS_DIR = 'wear-dev/commands'
/** Darwin notification posted after a command file was copied in. */
export const COMMAND_NOTIFICATION = 'dev.wearjs.devtools.command'

/**
 * Evaluated after the bootstrap script, only when a channel exists. Defines
 * the transport that the developer-tools hook of @wearjs/core looks for.
 */
export const devChannelScript = `// wear.js developer-tools transport (development builds with a channel only).
;(function (global) {
  'use strict'
  global.__wearDevtoolsTransport = {
    post: function (json) {
      __wearHost('devchannel.post', json)
    },
  }
})(globalThis)
`

export const wearDevChannelSwift = `#if DEBUG
import Foundation
import WatchKit
import notify

/// Development builds only. Carries the developer-tools events of the app to
/// the dev server and the server's commands back, over the transport the
/// process environment names (${DEV_ENV.transport}):
///
/// - "http": hello, event batches and a long-poll for commands against the
///   device routes of the dev server (a watch simulator shares the Mac's
///   loopback).
/// - "console": one "${CONSOLE_EVENTS_PREFIX.trim()} <JSON array>" line per batch on standard
///   output (read by devicectl --console on the Mac); commands are JSON files
///   the Mac copies into Documents/${COMMANDS_DIR}/.
///
/// Without ${DEV_ENV.transport} the channel does not exist. It holds the runtime
/// weakly and every network or file error is retried, never raised.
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
      guard let transport = env["${DEV_ENV.transport}"], !transport.isEmpty else { return nil }
      let client = env["${DEV_ENV.client}"].flatMap { $0.isEmpty ? nil : $0 } ?? UUID().uuidString
      switch transport {
      case "console":
        return Config(kind: .console, clientId: client)
      case "http":
        guard
          let server = env["${DEV_ENV.server}"].flatMap({ URL(string: $0) }),
          let scheme = server.scheme?.lowercased(), scheme == "http" || scheme == "https",
          let token = env["${DEV_ENV.token}"], !token.isEmpty
        else {
          print("[wear] dev channel not started: the http transport needs ${DEV_ENV.server} and ${DEV_ENV.token}")
          return nil
        }
        return Config(kind: .http(server: server, token: token), clientId: client)
      default:
        print("[wear] dev channel not started: unknown ${DEV_ENV.transport} \\(transport)")
        return nil
      }
    }
  }

  /// JavaScript that connects the app's developer-tools hook to this channel.
  static let bootstrapScript = """
${devChannelScript}"""

  private static let protocolVersion = 1
  private static let pollSeconds = 25
  private static let maxOutbox = 100

  private weak var runtime: WearRuntime?
  private let config: Config
  /// All state below is touched on this queue only.
  private let queue = DispatchQueue(label: "wear-dev-channel")
  private var stopped = false

  // http transport
  private var session: URLSession?
  private var sessionId: String?
  private var everConnected = false
  private var connecting = false
  private var outbox: [String] = []
  private var sending = false
  private var polling = false
  private var backoff: TimeInterval = 1
  private var retry: DispatchWorkItem?

  // console transport
  private var timer: DispatchSourceTimer?
  private var notifyToken: Int32 = 0
  private var notifyRegistered = false
  private var active = true
  private var lifecycle: [NSObjectProtocol] = []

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

  /// Hand commands (a JSON object or array) to JavaScript on its own queue.
  private func deliver(_ json: String) {
    runtime?.callGlobal("__wearDevtoolsCommand", [json])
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
    let hello: [String: Any] = [
      "clientId": config.clientId,
      "platform": "watchos",
      "appId": Bundle.main.bundleIdentifier ?? "unknown",
      "name": WKInterfaceDevice.current().name,
      "protocolVersion": WearDevChannel.protocolVersion,
    ]
    let body = try? JSONSerialization.data(withJSONObject: hello)
    send("POST", "${'/__wear/device/hello'}", body: body) { [weak self] status, data in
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
      self.backoff = 1
      if self.everConnected {
        // The server forgot the session: ask the app to describe itself again.
        self.deliver("{\\"type\\":\\"requestSnapshot\\"}")
      }
      self.everConnected = true
      self.pump()
      self.poll()
    }
  }

  private func pump() {
    guard !stopped, !sending, let id = sessionId, let batch = outbox.first else { return }
    sending = true
    send(
      "POST", "${'/__wear/device/events'}", query: [URLQueryItem(name: "session", value: id)],
      body: Data(batch.utf8)
    ) { [weak self] status, _ in
      guard let self = self else { return }
      self.sending = false
      switch status {
      case 200..<300, 400, 413:
        // Delivered, or refused for good (malformed or too large): drop it either way.
        if self.outbox.first == batch { self.outbox.removeFirst() }
        self.backoff = 1
        self.pump()
      case 404:
        self.lost(id)
      default:
        self.fail()
      }
    }
  }

  private func poll() {
    guard !stopped, !polling, let id = sessionId else { return }
    polling = true
    send(
      "GET", "${'/__wear/device/commands'}",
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
          self.deliver(text)
        }
        self.backoff = 1
        self.poll()
      case 404:
        self.lost(id)
      default:
        self.fail()
      }
    }
  }

  /// The server answered 404 for this session: say hello again (once per loss).
  private func lost(_ id: String) {
    if sessionId == id { sessionId = nil }
    connect()
  }

  /// A network error: retry after 1 s, doubling to 15 s.
  private func fail() {
    guard !stopped, retry == nil else { return }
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

  // MARK: - console transport

  private var commandsDirectory: URL? {
    FileManager.default.urls(for: .documentDirectory, in: .userDomainMask).first?
      .appendingPathComponent("${COMMANDS_DIR}", isDirectory: true)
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
    let status = notify_register_dispatch("${COMMAND_NOTIFICATION}", &token, queue) { [weak self] _ in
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
    writeLine("${CONSOLE_READY_PREFIX}\\(config.clientId)")
  }

  /// One stdio call per line, so a line never mixes with other output.
  private func writeLine(_ line: String) {
    fputs(line + "\\n", stdout)
    fflush(stdout)
  }

  private func writeEventsLine(_ json: String) {
    var text = json
    if text.contains("\\n") || text.contains("\\r") {
      // JSON.stringify never emits a raw line break; re-encode anything that does.
      guard
        let object = try? JSONSerialization.jsonObject(with: Data(text.utf8), options: [.fragmentsAllowed]),
        let data = try? JSONSerialization.data(withJSONObject: object, options: [.fragmentsAllowed]),
        let encoded = String(data: data, encoding: .utf8)
      else { return }
      text = encoded
    }
    writeLine("${CONSOLE_EVENTS_PREFIX}\\(text)")
  }

  /// Deliver the command files in name order and delete them.
  private func drainCommands() {
    guard !stopped, let directory = commandsDirectory else { return }
    let manager = FileManager.default
    let names = ((try? manager.contentsOfDirectory(atPath: directory.path)) ?? [])
      .filter { $0.hasSuffix(".json") }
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
      deliver(String(decoding: data, as: UTF8.self))
      try? manager.removeItem(at: file)
    }
  }
}
#endif
`
