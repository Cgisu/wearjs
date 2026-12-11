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

  /// The cases every shell and the preview are tested with (native/shared/network-policy-cases.json).
  private let cases: [String: Any] = {
    let text = __WEAR_TOKEN_NETWORK_POLICY_CASES__
    return try! JSONSerialization.jsonObject(with: Data(text.utf8)) as! [String: Any]
  }()

  private func list(_ key: String) -> [[String: Any]] {
    cases[key] as! [[String: Any]]
  }

  /// A reason of a case: text, or nil for JSON null.
  private func reason(_ value: Any?) -> String? {
    value as? String
  }

  func testHostsMatchTheAllowListAsInEveryShell() {
    for item in list("hosts") {
      let host = item["host"] as! String
      let allow = item["allow"] as! [String]
      XCTAssertEqual(wearHostAllowed(host, allow), item["allowed"] as! Bool, "\(host) with \(allow)")
    }
  }

  func testABackslashOrAUserNameBeforeThePathIsRefusedFromTheText() {
    for item in list("forms") {
      let text = item["text"] as! String
      XCTAssertEqual(wearUrlFormViolation(text), reason(item["reason"]), text)
    }
  }

  /// What the fetch path refuses before connecting: the form of the text, then the parsed URL.
  private func requestViolation(_ text: String, debug: Bool, allow: [String]) -> String? {
    if let reason = wearUrlFormViolation(text) { return reason }
    guard let url = URL(string: text) else { return "invalid URL" }
    return wearNetworkViolation(url, debug: debug, allow: allow)
  }

  func testAReleaseBuildReachesHttpsOnlyAndADebugBuildAlsoLoopback() {
    for item in list("urls") {
      let url = item["url"] as! String
      let allow = item["allow"] as! [String]
      XCTAssertEqual(requestViolation(url, debug: false, allow: allow), reason(item["release"]), "\(url) in a release build")
      XCTAssertEqual(requestViolation(url, debug: true, allow: allow), reason(item["debug"]), "\(url) in a debug build")
    }
  }

  func testCredentialsStopAtARedirectThatLeavesTheOrigin() {
    XCTAssertEqual(wearCredentialHeaders, ["Authorization", "Cookie", "Proxy-Authorization"])
    for item in list("redirects") {
      let from = URL(string: item["from"] as! String)!
      let location = item["location"] as! String
      let leaves = item["leavesOrigin"] as! Bool
      var redirects = WearRedirects(origin: from)
      let target = URL(string: location, relativeTo: from)!.absoluteURL
      XCTAssertEqual(
        redirects.follow(location: location, to: target, debug: true, allow: []), .follow(dropCredentials: leaves), location)
      XCTAssertEqual(redirects.dropsCredentials, leaves, location)
    }
  }

  func testARedirectBackToTheOriginStillSendsNoCredentials() {
    var redirects = WearRedirects(origin: URL(string: "https://api.example.com/a")!)
    let cdn = URL(string: "https://cdn.example.com/b")!
    let back = URL(string: "https://api.example.com/c")!
    XCTAssertEqual(redirects.follow(location: nil, to: cdn, debug: false, allow: []), .follow(dropCredentials: true))
    XCTAssertEqual(redirects.follow(location: nil, to: back, debug: false, allow: []), .follow(dropCredentials: true))
    XCTAssertEqual(redirects.count, 2)
  }

  func testAtMostFiveRedirectsAreFollowed() {
    XCTAssertEqual(wearMaxRedirects, 5)
    var redirects = WearRedirects(origin: URL(string: "https://a.test/")!)
    let next = URL(string: "https://a.test/next")!
    for _ in 0..<wearMaxRedirects {
      XCTAssertEqual(redirects.follow(location: "/next", to: next, debug: false, allow: []), .follow(dropCredentials: false))
    }
    XCTAssertEqual(redirects.follow(location: "/next", to: next, debug: false, allow: []), .refuse("too many redirects"))
  }

  func testEveryRedirectTargetPassesThePolicyFirst() {
    let allow = ["api.example.com"]
    func step(_ location: String, debug: Bool = false) -> WearRedirectStep {
      var redirects = WearRedirects(origin: URL(string: "https://api.example.com/a")!)
      let base = URL(string: "https://api.example.com/a")!
      let target = URL(string: location, relativeTo: base)?.absoluteURL ?? base
      return redirects.follow(location: location, to: target, debug: debug, allow: allow)
    }
    XCTAssertEqual(step("https://evil.test/"), .refuse("blocked by network policy: host evil.test is not in network.allow"))
    XCTAssertEqual(step("http://api.example.com/"), .refuse("blocked by network policy: only https URLs are allowed"))
    XCTAssertEqual(step("http://localhost/"), .refuse("blocked by network policy: only https URLs are allowed"))
    XCTAssertEqual(step("http://localhost/", debug: true), .follow(dropCredentials: true))
    XCTAssertEqual(step("https://u@api.example.com/"), .refuse("blocked by network policy: URL has a user name or password"))
    // The Location header is read as text, whatever URL the session made of it.
    var redirects = WearRedirects(origin: URL(string: "https://api.example.com/a")!)
    XCTAssertEqual(
      redirects.follow(
        location: "//evil.test\\@api.example.com/", to: URL(string: "https://api.example.com/b")!, debug: false, allow: allow),
      .refuse("blocked by network policy: URL has a backslash before its path"))
    XCTAssertEqual(redirects.count, 0)
  }

  func testAFetchSessionKeepsNoCookiesNoCacheAndNoCredentials() {
    let configuration = wearFetchConfiguration()
    XCTAssertNil(configuration.httpCookieStorage)
    XCTAssertFalse(configuration.httpShouldSetCookies)
    XCTAssertEqual(configuration.httpCookieAcceptPolicy, .never)
    XCTAssertNil(configuration.urlCache)
    XCTAssertEqual(configuration.requestCachePolicy, .reloadIgnoringLocalCacheData)
    XCTAssertNil(configuration.urlCredentialStorage)
    XCTAssertEqual(configuration.timeoutIntervalForRequest, wearFetchTimeoutSeconds)
    XCTAssertEqual(wearFetchTimeoutSeconds, 30)
  }

  func testTheRawLocationOfARedirectIsChecked() {
    let response = HTTPURLResponse(
      url: URL(string: "https://api.example.com/a")!, statusCode: 302, httpVersion: nil,
      headerFields: ["Location": "https://a.example.com\\@b.example.com/"])!
    let target = wearRedirectTarget(response)
    XCTAssertEqual(target, "https://a.example.com\\@b.example.com/")
    var redirects = WearRedirects(origin: URL(string: "https://api.example.com/a")!)
    XCTAssertEqual(
      redirects.follow(location: target, to: URL(string: "https://b.example.com/")!, debug: false, allow: []),
      .refuse("blocked by network policy: URL has a backslash before its path"))
    XCTAssertNil(wearRedirectTarget(HTTPURLResponse(
      url: URL(string: "https://api.example.com/a")!, statusCode: 302, httpVersion: nil, headerFields: [:])!))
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

#if DEBUG
  // The rules of the development channel (Debug builds only).

  func testTheDevChannelGivesUpAfterEightFailedRequestsInARow() {
    XCTAssertEqual(WearDevFailures.limit, 8)
    var failures = WearDevFailures()
    for _ in 1..<WearDevFailures.limit { XCTAssertFalse(failures.fail()) }
    failures.reset()
    for _ in 1..<WearDevFailures.limit { XCTAssertFalse(failures.fail()) }
    XCTAssertTrue(failures.fail())
  }

  func testABundleIdIsOneTo32SafeCharacters() {
    XCTAssertTrue(wearIsBundleId("9"))
    XCTAssertTrue(wearIsBundleId("build_2-a"))
    XCTAssertTrue(wearIsBundleId(String(repeating: "a", count: 32)))
    XCTAssertFalse(wearIsBundleId(""))
    XCTAssertFalse(wearIsBundleId(String(repeating: "a", count: 33)))
    XCTAssertFalse(wearIsBundleId("../app"))
    XCTAssertFalse(wearIsBundleId("a b"))
    XCTAssertFalse(wearIsBundleId("é"))
  }

  func testABundleBodyStopsPastTheEightMegabytesOfTheChannel() {
    let limit = 8 * 1024 * 1024
    var announced = WearBoundedBody(limit: limit)
    XCTAssertFalse(announced.accept(expectedLength: Int64(limit) + 1))
    var unknown = WearBoundedBody(limit: limit)
    XCTAssertTrue(unknown.accept(expectedLength: -1))
    XCTAssertTrue(unknown.append(Data(count: limit)))
    XCTAssertFalse(unknown.append(Data(count: 1)))
    XCTAssertTrue(unknown.exceeded)
    XCTAssertEqual(unknown.data.count, 0)
  }

  func testOnlyTheNamedBuildUnderTheLimitIsLoaded() {
    let text = Data("var app = 1".utf8)
    XCTAssertEqual(wearDevBundleAnswer(status: 200, header: "9", data: text, expected: "9"), .load(text))
    XCTAssertEqual(wearDevBundleAnswer(status: 200, header: "10", data: text, expected: "9"), .otherBuild)
    XCTAssertEqual(wearDevBundleAnswer(status: 200, header: nil, data: text, expected: "9"), .otherBuild)
    XCTAssertEqual(wearDevBundleAnswer(status: 404, header: "9", data: text, expected: "9"), .failed)
    XCTAssertEqual(wearDevBundleAnswer(status: 0, header: nil, data: nil, expected: "9"), .failed)
    XCTAssertEqual(wearDevBundleSource(text, limit: 11), "var app = 1")
    XCTAssertNil(wearDevBundleSource(text, limit: 10))
    XCTAssertNil(wearDevBundleSource(Data([0xff, 0xfe]), limit: 10))
  }
#endif
}
