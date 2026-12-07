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

/// The redirects of one fetch: how many were followed, and whether one left
/// the host of the hop before it, after which the Authorization and Cookie
/// headers the script set are not sent again.
struct WearRedirects {
  private(set) var count = 0
  private(set) var dropsCredentials = false
  private var host: String?

  init(origin: URL) {
    host = origin.host?.lowercased()
  }

  /// Counts a redirect to `url`. False when it would be one more than wearMaxRedirects.
  mutating func follow(to url: URL) -> Bool {
    if count >= wearMaxRedirects { return false }
    count += 1
    let next = url.host?.lowercased()
    if next != host { dropsCredentials = true }
    host = next
    return true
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
