import XCTest

final class WearPolicyTests: XCTestCase {

  func testTheDisplayEventCarriesTheStateAndHowOftenTheDimmedScreenIsDrawn() {
    XCTAssertEqual(WearDisplay.event(dimmed: false, updates: "minute"), #"{"state":"on"}"#)
    XCTAssertEqual(
      WearDisplay.event(dimmed: true, updates: "minute"),
      #"{"state":"dimmed","updates":"minute","burnIn":false,"lowBit":false}"#)
    XCTAssertEqual(
      WearDisplay.event(dimmed: true, updates: WearDisplay.updates(phase: "background")),
      #"{"state":"dimmed","updates":"second","burnIn":false,"lowBit":false}"#)
    XCTAssertEqual(WearDisplay.updates(phase: "inactive"), "minute")
  }

  func testADimmedScreenIsNeverActive() {
    XCTAssertEqual(WearDisplay.phase(scene: "active", dimmed: true), "inactive")
    XCTAssertEqual(WearDisplay.phase(scene: "active", dimmed: false), "active")
    XCTAssertEqual(WearDisplay.phase(scene: "inactive", dimmed: true), "inactive")
    XCTAssertEqual(WearDisplay.phase(scene: "background", dimmed: true), "background")
    XCTAssertEqual(WearDisplay.updates(phase: WearDisplay.phase(scene: "background", dimmed: true)), "second")
  }

  func testTheDimmedScheduleDrawsEachMinuteOnTheMinuteOrEachSecond() {
    let start = Date(timeIntervalSinceReferenceDate: 600 + 42.5)
    XCTAssertEqual(
      Array(WearDisplay.dates(from: start, updates: "minute").prefix(3)).map { $0.timeIntervalSinceReferenceDate },
      [600, 660, 720])
    XCTAssertEqual(
      Array(WearDisplay.dates(from: start, updates: "second").prefix(3)).map { $0.timeIntervalSinceReferenceDate },
      [642.5, 643.5, 644.5])
  }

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

  /// The thread still holds a job while the job's autorelease pool is being
  /// emptied. Here that takes a tenth of a second, so the caller of `sync` is
  /// awake long before the job is let go of; `sync` must not hold the caller's
  /// block through the job by then.
  func testSyncHasLetGoOfTheBlockWhenTheCallerContinues() {
    final class SlowToRelease: NSObject {
      deinit { usleep(100_000) }
    }
    let executor = WearJsThread(name: "wear-js-test")
    var ran = 0
    for _ in 0..<3 {
      executor.sync {
        _ = Unmanaged.passRetained(SlowToRelease()).autorelease()
        ran += 1
      }
    }
    XCTAssertEqual(ran, 3)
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
    XCTAssertEqual(WearLruCache<String, Int>().capacity, __WEAR_TOKEN_IMAGE_CACHE_CAPACITY__)
  }

  func testFoundationErrorsHaveTheirCodes() {
    XCTAssertEqual(WearErrorCode.of(URLError(.cancelled)), .cancelled)
    XCTAssertEqual(WearErrorCode.of(URLError(.timedOut)), .timeout)
    XCTAssertEqual(WearErrorCode.of(URLError(.notConnectedToInternet)), .unavailable)
    XCTAssertEqual(WearErrorCode.of(CocoaError(.userCancelled)), .cancelled)
    XCTAssertEqual(WearErrorCode.of(NSError(domain: "other", code: 1)), .nativeError)
  }

  func testEveryCodeHasItsWireName() {
    XCTAssertEqual(
      WearErrorCode.allCases.map { $0.rawValue },
      [
        "CANCELLED", "PERMISSION_DENIED", "UNAVAILABLE", "DISABLED", "NOT_IMPLEMENTED",
        "INVALID_ARGUMENT", "TIMEOUT", "NATIVE_ERROR",
      ])
  }

  func testAFailureReachesTheScriptWithItsCodeAndMessageUnchanged() {
    let message = "Motion.startUpdates failed: this watch has no \"altitude\" sensor \u{2028}\u{1F600}"
    XCTAssertEqual(
      wearResponseArgs(callbackId: "Motion.startUpdates.7", result: .fail(.unavailable, message)),
      [.string("Motion.startUpdates.7"), .undefined, .string("UNAVAILABLE"), .string(message)])
    XCTAssertEqual(
      wearResponseArgs(callbackId: "a", result: .failure(WearFailure(.nativeError, ""))),
      [.string("a"), .undefined, .string("NATIVE_ERROR"), .string("")])
  }

  func testASuccessCarriesItsResultOrNoneWithoutACode() {
    XCTAssertEqual(
      wearResponseArgs(callbackId: "Storage.get.1", result: .json("{\"value\":null}")),
      [.string("Storage.get.1"), .string("{\"value\":null}")])
    XCTAssertEqual(wearResponseArgs(callbackId: "Haptics.play.2", result: .ok), [.string("Haptics.play.2"), .undefined])
  }
}
