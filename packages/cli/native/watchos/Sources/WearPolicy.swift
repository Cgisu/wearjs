import Foundation

/// The largest response body fetch reads (8 MB). A larger body rejects the
/// fetch; the request is cancelled as soon as the size is known to exceed it.
let wearMaxFetchBodyBytes = __WEAR_TOKEN_MAX_FETCH_BODY_BYTES__

/// The always-on display as the script hears it: the data of the Ui display
/// event, and how often the dimmed screen is drawn.
enum WearDisplay {
  /// How often the dimmed screen is drawn: about once a second for an app with
  /// background runtime (a workout or audio session, which is in the background
  /// while dimmed), about once a minute for any other app in front
  /// (developer.apple.com/documentation/watchos-apps/updating-watchos-apps-with-timelines).
  static func updates(phase: String) -> String {
    phase == "background" ? "second" : "minute"
  }

  /// The phase the script hears: the scene phase, except that a dimmed screen
  /// is never "active". While the screen is dimmed and the scene phase stays
  /// active, the script hears "inactive".
  static func phase(scene: String, dimmed: Bool) -> String {
    dimmed && scene == "active" ? "inactive" : scene
  }

  /// The dates at which the dimmed screen is drawn, from `start`: each second,
  /// or each minute on the minute (the timeline view's schedule).
  static func dates(from start: Date, updates: String) -> UnfoldFirstSequence<Date> {
    if updates == "second" {
      return sequence(first: start) { $0.addingTimeInterval(1) }
    }
    let minute = (start.timeIntervalSinceReferenceDate / 60).rounded(.down) * 60
    return sequence(first: Date(timeIntervalSinceReferenceDate: minute)) { $0.addingTimeInterval(60) }
  }

  /// The JSON text of the Ui display event: the screen dimmed, with how often
  /// it is drawn, or the screen is on. watchOS gives no burn-in or low-bit
  /// details. The text holds only fixed names.
  static func event(dimmed: Bool, updates: String) -> String {
    guard dimmed else { return #"{"state":"on"}"# }
    let every = updates == "second" ? "second" : "minute"
    return #"{"state":"dimmed","updates":"\#(every)","burnIn":false,"lowBit":false}"#
  }
}

/// Seconds a fetch waits for an answer or for more data, as on Wear OS.
let wearFetchTimeoutSeconds: TimeInterval = 30

/// The most redirects one fetch follows, as on Wear OS.
let wearMaxRedirects = 5

/// The headers of a script that carry credentials: not sent again once a
/// redirect leaves the origin of the hop before it.
let wearCredentialHeaders = ["Authorization", "Cookie", "Proxy-Authorization"]

/// The configuration of a fetch's session: nothing is kept between requests
/// or launches, as on Wear OS. No cookie store (a `Set-Cookie` answer is not
/// kept and no stored cookie is sent; a `Cookie` header the script sets is
/// sent as it is), no URL cache, no credential store, and the 30 second
/// timeout. An ephemeral configuration alone would keep cookies and the cache
/// in memory for the life of the session, across the hops of a redirect.
func wearFetchConfiguration() -> URLSessionConfiguration {
  let configuration = URLSessionConfiguration.ephemeral
  configuration.httpCookieStorage = nil
  configuration.httpShouldSetCookies = false
  configuration.httpCookieAcceptPolicy = .never
  configuration.urlCache = nil
  configuration.requestCachePolicy = .reloadIgnoringLocalCacheData
  configuration.urlCredentialStorage = nil
  configuration.timeoutIntervalForRequest = wearFetchTimeoutSeconds
  return configuration
}

/// Why the text of a URL, or of a redirect's Location, has a form the network
/// policy refuses, or nil: a backslash before its path, or a user name or
/// password. It reads the text itself, before any parser: parsers disagree on
/// where an authority with a backslash or an "@" ends, so the host the policy
/// checks could be another than the one a connection reaches. The scheme, when
/// there is one, is followed by the run of slashes and backslashes that opens
/// an authority (two or more), and the authority runs to the next "/", "?" or
/// "#". Spaces and control characters around the text are ignored.
func wearUrlFormViolation(_ text: String) -> String? {
  // Scalars, not characters: "@" with a combining mark is one other character.
  var rest = text.unicodeScalars[...]
  while let first = rest.first, first.value <= 0x20 { rest = rest.dropFirst() }
  while let last = rest.last, last.value <= 0x20 { rest = rest.dropLast() }
  if let colon = rest.firstIndex(of: ":") {
    let scheme = rest[rest.startIndex..<colon]
    let letters: (Unicode.Scalar) -> Bool = { ("a"..."z").contains($0) || ("A"..."Z").contains($0) }
    let isScheme =
      scheme.first.map(letters) == true
      && scheme.allSatisfy { letters($0) || ("0"..."9").contains($0) || $0 == "+" || $0 == "." || $0 == "-" }
    if isScheme { rest = rest[rest.index(after: colon)...] }
  }
  let lead = rest.prefix { $0 == "/" || $0 == "\\" }
  if lead.contains("\\") { return "URL has a backslash before its path" }
  if lead.count < 2 { return nil }
  let authority = rest.dropFirst(lead.count).prefix { $0 != "/" && $0 != "?" && $0 != "#" }
  if authority.contains("\\") { return "URL has a backslash before its path" }
  if authority.contains("@") { return "URL has a user name or password" }
  return nil
}

/// Why a request to `url` must not be sent, or nil when the policy allows it:
/// HTTPS only, and in a debug build (`debug`) also plain HTTP to a loopback
/// host; with a non-empty `allow`, only the hosts it allows. The form of the
/// URL's text is checked before it is parsed (wearUrlFormViolation).
func wearNetworkViolation(_ url: URL, debug: Bool, allow: [String]) -> String? {
  let scheme = (url.scheme ?? "").lowercased()
  var host = (url.host ?? "").lowercased()
  if host.hasPrefix("[") && host.hasSuffix("]") { host = String(host.dropFirst().dropLast()) }
  if host.hasSuffix(".") { host.removeLast() }
  if host.isEmpty { return "URL has no host" }
  if scheme != "https" {
    if debug && scheme == "http" && ["localhost", "127.0.0.1", "::1"].contains(host) { return nil }
    return "only https URLs are allowed"
  }
  return wearHostAllowed(host, allow) ? nil : "host \(host) is not in network.allow"
}

/// The origin of `url`: its scheme, its host and its port, the scheme's
/// default when it names none.
struct WearOrigin: Equatable {
  let scheme: String
  let host: String
  let port: Int?

  init(_ url: URL) {
    scheme = (url.scheme ?? "").lowercased()
    var name = (url.host ?? "").lowercased()
    if name.hasSuffix(".") { name.removeLast() }
    host = name
    port = url.port ?? (scheme == "https" ? 443 : scheme == "http" ? 80 : nil)
  }
}

/// The raw text of a redirect's Location header, which the step checks
/// before the session's parsed URL.
func wearRedirectTarget(_ response: HTTPURLResponse) -> String? {
  response.value(forHTTPHeaderField: "Location")
}

/// What a fetch does with a redirect.
enum WearRedirectStep: Equatable {
  /// Follow it; without the credential headers when `dropCredentials`.
  case follow(dropCredentials: Bool)
  /// Stop with this error ("too many redirects", or a refusal of the network policy).
  case refuse(String)
}

/// The redirects of one fetch: how many were followed, and whether one left
/// the origin (scheme, host or port) of the hop before it, after which the
/// credential headers the script set (wearCredentialHeaders) are not sent
/// again. Each target is checked against the network policy.
struct WearRedirects {
  private(set) var count = 0
  private(set) var dropsCredentials = false
  private var origin: WearOrigin

  init(origin: URL) {
    self.origin = WearOrigin(origin)
  }

  /// The step for a redirect to `url`, whose Location header held `location`
  /// (nil when the answer had none the session could read).
  mutating func follow(location: String?, to url: URL, debug: Bool, allow: [String]) -> WearRedirectStep {
    if count >= wearMaxRedirects { return .refuse("too many redirects") }
    for text in [location, url.absoluteString].compactMap({ $0 }) {
      if let reason = wearUrlFormViolation(text) { return .refuse("blocked by network policy: \(reason)") }
    }
    if let reason = wearNetworkViolation(url, debug: debug, allow: allow) {
      return .refuse("blocked by network policy: \(reason)")
    }
    count += 1
    let next = WearOrigin(url)
    if next != origin { dropsCredentials = true }
    origin = next
    return .follow(dropCredentials: dropsCredentials)
  }
}

/// The message a fetch rejects with when the body is larger than `limit`.
func wearFetchLimitMessage(_ limit: Int) -> String {
  let size = limit % (1024 * 1024) == 0 ? "\(limit / (1024 * 1024)) MB" : "\(limit) bytes"
  return "response body exceeds the \(size) fetch limit"
}

/// The matching rule of wear.config.json network.allow: an empty list allows
/// every host; otherwise a host equals an entry, or ends with ".<suffix>" for a
/// "*.<suffix>" entry (the bare suffix does not match). Case and a trailing dot
/// are ignored.
func wearHostAllowed(_ host: String, _ allow: [String]) -> Bool {
  if allow.isEmpty { return true }
  var name = host.lowercased()
  if name.hasPrefix("[") && name.hasSuffix("]") { name = String(name.dropFirst().dropLast()) }
  if name.hasSuffix(".") { name.removeLast() }
  for entry in allow {
    if entry.hasPrefix("*.") {
      let suffix = String(entry.dropFirst(1))
      if name.hasSuffix(suffix) && name.count > suffix.count { return true }
    } else if name == entry {
      return true
    }
  }
  return false
}

/// A response body collected up to `limit` bytes. Once more arrives, or the
/// announced length is larger, it is marked exceeded and keeps nothing.
struct WearBoundedBody {
  let limit: Int
  private(set) var data = Data()
  private(set) var exceeded = false

  init(limit: Int = wearMaxFetchBodyBytes) {
    self.limit = limit
  }

  /// Checks the length a response announces (-1 when unknown). False when it is too large.
  mutating func accept(expectedLength: Int64) -> Bool {
    if expectedLength > Int64(limit) { markExceeded() }
    return !exceeded
  }

  /// Adds a chunk. False when the body is now too large.
  mutating func append(_ chunk: Data) -> Bool {
    if exceeded { return false }
    if data.count + chunk.count > limit {
      markExceeded()
      return false
    }
    data.append(chunk)
    return true
  }

  private mutating func markExceeded() {
    exceeded = true
    data = Data()
  }
}

/// The thread that runs all JavaScript: a serial executor with its own stack.
/// QuickJS stops recursion before the stack of the thread that evaluates runs
/// out (WEAR_STACK_LIMIT_BYTES in WearShim.c, never more than that thread has
/// left), and a dispatch-queue worker thread has 512 KiB, which a debug build's
/// unoptimised engine uses up within a few dozen nested calls. So the engine
/// gets a thread of its own, with __WEAR_TOKEN_JS_THREAD_STACK_MIB__ MiB.
///
/// Jobs run one at a time in the order they were queued; a delayed job joins
/// the end of the queue when its time has come, and a cancelled one is skipped.
/// Its state is touched under `condition` only.
final class WearJsThread: @unchecked Sendable {
  static let stackSize = __WEAR_TOKEN_JS_THREAD_STACK_BYTES__

  private let condition = NSCondition()
  private var jobs: [() -> Void] = []
  private var delayed: [(deadline: DispatchTime, work: DispatchWorkItem)] = []

  init(name: String) {
    // The thread runs for the life of the process, like the queue it replaces.
    let thread = Thread { [self] in loop() }
    thread.name = name
    thread.stackSize = WearJsThread.stackSize
    thread.qualityOfService = .userInitiated
    thread.start()
  }

  func async(_ block: @escaping () -> Void) {
    condition.lock()
    jobs.append(block)
    condition.signal()
    condition.unlock()
  }

  func asyncAfter(deadline: DispatchTime, execute work: DispatchWorkItem) {
    condition.lock()
    delayed.append((deadline: deadline, work: work))
    condition.signal()
    condition.unlock()
  }

  /// Runs `block` on the thread and returns once it and every job queued
  /// before it have run. Never call it from the thread itself.
  ///
  /// The thread lets go of a job only after the job has returned and its
  /// autorelease pool has been emptied, which can be after the caller has been
  /// woken. So the job gives up the caller's block before it wakes the caller:
  /// a block still held when this function returns would be an escaped one,
  /// which a debug build stops the process for.
  func sync(_ block: () -> Void) {
    withoutActuallyEscaping(block) { body in
      let done = DispatchSemaphore(value: 0)
      var pending: (() -> Void)? = body
      async {
        pending?()
        pending = nil
        done.signal()
      }
      done.wait()
    }
  }

  private func loop() {
    while true {
      condition.lock()
      var next: (() -> Void)?
      while next == nil {
        let now = DispatchTime.now()
        let due = delayed.filter { $0.deadline <= now }.sorted { $0.deadline < $1.deadline }
        if !due.isEmpty {
          delayed.removeAll { $0.deadline <= now }
          for item in due {
            let work = item.work
            jobs.append { if !work.isCancelled { work.perform() } }
          }
        }
        if !jobs.isEmpty {
          next = jobs.removeFirst()
        } else if let soonest = delayed.map({ $0.deadline }).min() {
          let wait = Double(soonest.uptimeNanoseconds - now.uptimeNanoseconds) / 1_000_000_000
          _ = condition.wait(until: Date(timeIntervalSinceNow: wait))
        } else {
          condition.wait()
        }
      }
      condition.unlock()
      autoreleasepool { next?() }
    }
  }
}

/// The longer side, in pixels, to decode a picture of `width` x `height`
/// pixels (as it is shown) at, so that it is at most `screenWidth` pixels
/// wide. Never more than the picture's own longer side: a picture is not
/// enlarged.
func wearThumbnailMaxPixels(width: Int, height: Int, screenWidth: Int) -> Int {
  let longer = max(width, height, 1)
  guard width > screenWidth, screenWidth > 0 else { return longer }
  let scaled = (Double(screenWidth) * Double(longer) / Double(width)).rounded(.up)
  return min(longer, max(Int(scaled), 1))
}

/// Keeps the `capacity` most recently used values and drops the least recently
/// used one beyond that. The renderer keeps its decoded images in one, so a
/// screen of many pictures does not hold every one of them in memory. Safe to
/// use from any thread.
final class WearLruCache<Key: Hashable, Value> {
  let capacity: Int
  private let lock = NSLock()
  private var values: [Key: Value] = [:]
  /// Keys from the least to the most recently used.
  private var order: [Key] = []

  init(capacity: Int = __WEAR_TOKEN_IMAGE_CACHE_CAPACITY__) {
    self.capacity = max(capacity, 1)
  }

  var count: Int {
    lock.lock()
    defer { lock.unlock() }
    return values.count
  }

  func value(for key: Key) -> Value? {
    lock.lock()
    defer { lock.unlock() }
    guard let value = values[key] else { return nil }
    touch(key)
    return value
  }

  func insert(_ value: Value, for key: Key) {
    lock.lock()
    defer { lock.unlock() }
    values[key] = value
    touch(key)
    while order.count > capacity {
      values.removeValue(forKey: order.removeFirst())
    }
  }

  private func touch(_ key: Key) {
    order.removeAll { $0 == key }
    order.append(key)
  }
}

#if DEBUG
// The rules of the development channel (WearDevChannel.swift) that need no
// watch framework, so the unit tests and the Mac host tests run them.

/// The failed requests in a row the development channel takes before it gives
/// up: with the back-off of 1 s doubling to 15 s, eight failures span about a
/// minute of waiting. A success starts the count again.
struct WearDevFailures {
  static let limit = 8
  private var count = 0

  /// Counts a failed request; true when it is the last one the budget allows.
  mutating func fail() -> Bool {
    count += 1
    return count >= WearDevFailures.limit
  }

  mutating func reset() {
    count = 0
  }
}

/// A build id of a reload instruction: 1 to 32 ASCII letters, digits, `-` or `_`.
func wearIsBundleId(_ id: String) -> Bool {
  !id.isEmpty && id.utf8.count <= 32
    && id.utf8.allSatisfy { ($0 >= 48 && $0 <= 57) || ($0 >= 65 && $0 <= 90) || ($0 >= 97 && $0 <= 122) || $0 == 45 || $0 == 95 }
}

/// What the answer of the bundle route asks of the channel.
enum WearDevBundleAnswer: Equatable {
  case failed
  /// The server holds another build than the instruction named.
  case otherBuild
  case load(Data)
}

func wearDevBundleAnswer(status: Int, header: String?, data: Data?, expected: String) -> WearDevBundleAnswer {
  guard status == 200, let data = data else { return .failed }
  guard header == expected else { return .otherBuild }
  return .load(data)
}

/// The script text of a bundle, or nil when it is over `limit` bytes or not UTF-8.
func wearDevBundleSource(_ data: Data, limit: Int) -> String? {
  guard data.count <= limit else { return nil }
  return String(data: data, encoding: .utf8)
}
#endif
