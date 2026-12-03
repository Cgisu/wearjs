/**
 * Foundation-only Swift of the watchOS shell that the runtime's limits rest
 * on: the thread that runs JavaScript, the host matching rule of
 * `network.allow`, the bound on fetch response bodies, the codes of rejected
 * bridge calls and the bound on decoded images. It has no watch frameworks, so
 * the unit-test target compiles it in and the same tests also build and run on
 * a Mac (engine-limits.spec.ts).
 */
import { wearErrorsSwift, wearErrorsTestsSwift } from './error-codes'

/** Decoded bundled images each renderer keeps; the least recently drawn goes first. */
export const IMAGE_CACHE_CAPACITY = 16

/** The largest response body `fetch` reads, on both shells; the same bound as a development script. */
export const MAX_FETCH_BODY_BYTES = 8 * 1024 * 1024

/** Stack of the thread that runs JavaScript on watchOS. */
export const JS_THREAD_STACK_BYTES = 4 * 1024 * 1024

export const wearPolicySwift = `import Foundation

/// The largest response body fetch reads (8 MB). A larger body rejects the
/// fetch; the request is cancelled as soon as the size is known to exceed it.
let wearMaxFetchBodyBytes = ${MAX_FETCH_BODY_BYTES}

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

  /// Counts a redirect to \`url\`. False when it would be one more than wearMaxRedirects.
  mutating func follow(to url: URL) -> Bool {
    if count >= wearMaxRedirects { return false }
    count += 1
    let next = url.host?.lowercased()
    if next != host { dropsCredentials = true }
    host = next
    return true
  }
}

/// The message a fetch rejects with when the body is larger than \`limit\`.
func wearFetchLimitMessage(_ limit: Int) -> String {
  let size = limit % (1024 * 1024) == 0 ? "\\(limit / (1024 * 1024)) MB" : "\\(limit) bytes"
  return "response body exceeds the \\(size) fetch limit"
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

/// A response body collected up to \`limit\` bytes. Once more arrives, or the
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
/// gets a thread of its own, with ${JS_THREAD_STACK_BYTES / (1024 * 1024)} MiB.
///
/// Jobs run one at a time in the order they were queued; a delayed job joins
/// the end of the queue when its time has come, and a cancelled one is skipped.
/// Its state is touched under \`condition\` only.
final class WearJsThread: @unchecked Sendable {
  static let stackSize = ${JS_THREAD_STACK_BYTES}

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

  /// Runs \`block\` on the thread and returns once it and every job queued
  /// before it have run. Never call it from the thread itself.
  func sync(_ block: () -> Void) {
    withoutActuallyEscaping(block) { body in
      let done = DispatchSemaphore(value: 0)
      async {
        body()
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

/// The longer side, in pixels, to decode a picture of \`width\` x \`height\`
/// pixels (as it is shown) at, so that it is at most \`screenWidth\` pixels
/// wide. Never more than the picture's own longer side: a picture is not
/// enlarged.
func wearThumbnailMaxPixels(width: Int, height: Int, screenWidth: Int) -> Int {
  let longer = max(width, height, 1)
  guard width > screenWidth, screenWidth > 0 else { return longer }
  let scaled = (Double(screenWidth) * Double(longer) / Double(width)).rounded(.up)
  return min(longer, max(Int(scaled), 1))
}

/// Keeps the \`capacity\` most recently used values and drops the least recently
/// used one beyond that. The renderer keeps its decoded images in one, so a
/// screen of many pictures does not hold every one of them in memory. Safe to
/// use from any thread.
final class WearLruCache<Key: Hashable, Value> {
  let capacity: Int
  private let lock = NSLock()
  private var values: [Key: Value] = [:]
  /// Keys from the least to the most recently used.
  private var order: [Key] = []

  init(capacity: Int = ${IMAGE_CACHE_CAPACITY}) {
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

${wearErrorsSwift()}`

export const wearPolicyTestsSwift = `import XCTest

final class WearPolicyTests: XCTestCase {

  func testAnEmptyAllowListAllowsEveryHost() {
    XCTAssertTrue(wearHostAllowed("anything.test", []))
  }

  func testExactEntriesMatchOnlyExactly() {
    XCTAssertTrue(wearHostAllowed("api.example.com", ["api.example.com"]))
    XCTAssertFalse(wearHostAllowed("x.api.example.com", ["api.example.com"]))
    XCTAssertFalse(wearHostAllowed("example.com", ["api.example.com"]))
  }

  func testWildcardsMatchSubdomainsButNotTheBareDomainOrLookalikes() {
    let allow = ["*.example.com"]
    XCTAssertTrue(wearHostAllowed("a.example.com", allow))
    XCTAssertTrue(wearHostAllowed("a.b.example.com", allow))
    XCTAssertFalse(wearHostAllowed("example.com", allow))
    XCTAssertFalse(wearHostAllowed("evilexample.com", allow))
    XCTAssertFalse(wearHostAllowed("example.com.evil.test", allow))
  }

  func testCaseAndATrailingDotAreIgnored() {
    XCTAssertTrue(wearHostAllowed("API.Example.com.", ["api.example.com"]))
  }

  func testABodyWithinTheLimitIsKept() {
    var body = WearBoundedBody(limit: 10)
    XCTAssertTrue(body.accept(expectedLength: -1))
    XCTAssertTrue(body.append(Data(repeating: 1, count: 6)))
    XCTAssertTrue(body.append(Data(repeating: 2, count: 4)))
    XCTAssertEqual(body.data.count, 10)
    XCTAssertFalse(body.exceeded)
  }

  func testABodyOverTheLimitIsDroppedAndStaysExceeded() {
    var body = WearBoundedBody(limit: 10)
    XCTAssertTrue(body.append(Data(repeating: 1, count: 6)))
    XCTAssertFalse(body.append(Data(repeating: 2, count: 5)))
    XCTAssertTrue(body.exceeded)
    XCTAssertEqual(body.data.count, 0)
    XCTAssertFalse(body.append(Data(repeating: 3, count: 1)))
  }

  func testAnAnnouncedLengthOverTheLimitIsRefusedBeforeAnyData() {
    var body = WearBoundedBody(limit: 10)
    XCTAssertFalse(body.accept(expectedLength: 11))
    XCTAssertTrue(body.exceeded)
    var exact = WearBoundedBody(limit: 10)
    XCTAssertTrue(exact.accept(expectedLength: 10))
  }

  func testTheDefaultLimitIsEightMegabytesAndTheMessageNamesIt() {
    XCTAssertEqual(WearBoundedBody().limit, 8 * 1024 * 1024)
    XCTAssertEqual(wearFetchLimitMessage(wearMaxFetchBodyBytes), "response body exceeds the 8 MB fetch limit")
    XCTAssertEqual(wearFetchLimitMessage(10), "response body exceeds the 10 bytes fetch limit")
  }

  func testTheJsThreadRunsJobsInOrderOnOneThreadWithItsOwnStack() {
    let executor = WearJsThread(name: "wear-js-test")
    var order: [Int] = []
    var stack = 0
    var threads = Set<String>()
    for index in 0..<50 {
      executor.async {
        order.append(index)
        threads.insert(String(describing: Unmanaged.passUnretained(Thread.current).toOpaque()))
        stack = pthread_get_stacksize_np(pthread_self())
      }
    }
    executor.sync {}
    XCTAssertEqual(order, Array(0..<50))
    XCTAssertEqual(threads.count, 1)
    XCTAssertGreaterThanOrEqual(stack, WearJsThread.stackSize)
  }

  func testDelayedJobsRunAfterTheirDeadlineAndCancelledOnesDoNot() {
    let executor = WearJsThread(name: "wear-js-test")
    let ran = expectation(description: "delayed job")
    var log: [String] = []
    let cancelled = DispatchWorkItem { log.append("cancelled") }
    let later = DispatchWorkItem {
      log.append("later")
      ran.fulfill()
    }
    let sooner = DispatchWorkItem { log.append("sooner") }
    executor.asyncAfter(deadline: .now() + 0.2, execute: later)
    executor.asyncAfter(deadline: .now() + 0.05, execute: cancelled)
    executor.asyncAfter(deadline: .now() + 0.1, execute: sooner)
    cancelled.cancel()
    executor.async { log.append("now") }
    wait(for: [ran], timeout: 5)
    executor.sync {}
    XCTAssertEqual(log, ["now", "sooner", "later"])
  }

  func testRedirectsAreCountedAndCredentialsStopAtAnotherHost() {
    var same = WearRedirects(origin: URL(string: "https://api.example.com/a")!)
    XCTAssertTrue(same.follow(to: URL(string: "https://API.example.com/b")!))
    XCTAssertFalse(same.dropsCredentials)
    var other = WearRedirects(origin: URL(string: "https://api.example.com/a")!)
    XCTAssertTrue(other.follow(to: URL(string: "https://cdn.example.com/b")!))
    XCTAssertTrue(other.dropsCredentials)
    XCTAssertTrue(other.follow(to: URL(string: "https://api.example.com/c")!))
    XCTAssertTrue(other.dropsCredentials)
    var many = WearRedirects(origin: URL(string: "https://a.test/")!)
    for _ in 0..<wearMaxRedirects { XCTAssertTrue(many.follow(to: URL(string: "https://a.test/")!)) }
    XCTAssertFalse(many.follow(to: URL(string: "https://a.test/")!))
    XCTAssertEqual(wearMaxRedirects, 5)
    XCTAssertEqual(wearFetchTimeoutSeconds, 30)
  }

  func testAPictureIsDecodedAtMostAsWideAsTheScreen() {
    // Landscape: the width is the longer side.
    XCTAssertEqual(wearThumbnailMaxPixels(width: 1024, height: 512, screenWidth: 396), 396)
    // Portrait: the longer side grows so that the width is the screen width.
    XCTAssertEqual(wearThumbnailMaxPixels(width: 300, height: 1024, screenWidth: 200), 683)
    XCTAssertEqual(wearThumbnailMaxPixels(width: 300, height: 1024, screenWidth: 396), 1024)
    // Narrower than the screen: decoded as it is, never enlarged.
    XCTAssertEqual(wearThumbnailMaxPixels(width: 100, height: 50, screenWidth: 396), 100)
    XCTAssertEqual(wearThumbnailMaxPixels(width: 0, height: 0, screenWidth: 396), 1)
  }

  func testTheCacheKeepsTheMostRecentlyUsedValues() {
    let cache = WearLruCache<String, Int>(capacity: 2)
    cache.insert(1, for: "a")
    cache.insert(2, for: "b")
    XCTAssertEqual(cache.value(for: "a"), 1)
    cache.insert(3, for: "c")
    XCTAssertNil(cache.value(for: "b"))
    XCTAssertEqual(cache.value(for: "a"), 1)
    XCTAssertEqual(cache.value(for: "c"), 3)
    XCTAssertEqual(cache.count, 2)
    XCTAssertEqual(WearLruCache<String, Int>().capacity, ${IMAGE_CACHE_CAPACITY})
  }
${wearErrorsTestsSwift()}}
`
