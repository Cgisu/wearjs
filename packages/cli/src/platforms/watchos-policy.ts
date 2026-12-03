/**
 * Foundation-only Swift of the watchOS shell that the runtime's limits rest
 * on: the thread that runs JavaScript, the host matching rule of
 * `network.allow`, and the bound on fetch response bodies. It has no watch
 * frameworks, so the unit-test target compiles it in and the same tests also
 * build and run on a Mac (engine-limits.spec.ts).
 */

/** The largest response body `fetch` reads, on both shells; the same bound as a development script. */
export const MAX_FETCH_BODY_BYTES = 8 * 1024 * 1024

/** Stack of the thread that runs JavaScript on watchOS. */
export const JS_THREAD_STACK_BYTES = 4 * 1024 * 1024

export const wearPolicySwift = `import Foundation

/// The largest response body fetch reads (8 MB). A larger body rejects the
/// fetch; the request is cancelled as soon as the size is known to exceed it.
let wearMaxFetchBodyBytes = ${MAX_FETCH_BODY_BYTES}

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
`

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
}
`
