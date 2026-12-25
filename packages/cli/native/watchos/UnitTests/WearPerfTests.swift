import XCTest

final class WearPerfTests: XCTestCase {

  private var events: [String] = []

  override func setUp() {
    events = []
    WearPerf.reset()
    WearPerf.observer = { [unowned self] interval, event, _ in
      events.append("\(interval.rawValue) \(event)")
    }
  }

  override func tearDown() {
    WearPerf.observer = nil
  }

  func testTheStartIntervalsOpenAndCloseInOrderAndOnlyOnce() {
    WearPerf.launch()
    WearPerf.launch()
    WearPerf.engineReady()
    WearPerf.engineReady()
    WearPerf.bundleLoaded()
    WearPerf.renderApplied()
    WearPerf.renderApplied()
    XCTAssertEqual(
      events,
      [
        "start.cold begin", "start.engine begin",
        "start.engine end", "start.bundle begin",
        "start.bundle end", "start.firstRender begin",
        "start.firstRender end", "start.cold end",
      ])
  }

  func testARenderBeforeTheBundleIsLoadedEndsTheStartAndLeavesTheLastPartEmpty() {
    WearPerf.launch()
    WearPerf.engineReady()
    WearPerf.renderApplied()
    WearPerf.bundleLoaded()
    XCTAssertEqual(
      events,
      [
        "start.cold begin", "start.engine begin",
        "start.engine end", "start.bundle begin",
        "start.cold end",
        "start.bundle end", "start.firstRender begin", "start.firstRender end",
      ])
  }

  func testAnActionEndsAtTheNextRender() {
    WearPerf.actionSent()
    WearPerf.actionSent()
    WearPerf.renderApplied()
    XCTAssertEqual(
      events,
      [
        "action.roundTrip begin", "action.roundTrip begin",
        "action.roundTrip end", "action.roundTrip end",
      ])
  }

  func testAnActionThatWaitedLongerThanTheWindowIsAbandoned() {
    WearPerf.actionSent()
    Thread.sleep(forTimeInterval: WearPerf.actionWindow + 0.1)
    WearPerf.renderApplied()
    XCTAssertEqual(events, ["action.roundTrip begin", "action.roundTrip abandon"])
  }

  func testAnIntervalTheCallerBeginsEndsWithItsSpan() {
    let span = WearPerf.begin(.renderApply)
    WearPerf.end(span)
    XCTAssertEqual(events, ["render.apply begin", "render.apply end"])
  }

  func testAPhaseIsPassedOnToItsObserver() {
    var phases: [String] = []
    WearPerf.phaseObserver = { phases.append($0) }
    defer { WearPerf.phaseObserver = nil }
    WearPerf.phase("inactive")
    WearPerf.phase("background")
    XCTAssertEqual(phases, ["inactive", "background"])
  }

  /// With signposts turned off, the system gives every interval the same id.
  func testOverlappingIntervalsKeepTheirOwnNumbersWithSignpostsOff() {
    let signposter = WearPerf.signposter
    WearPerf.signposter = .disabled
    defer { WearPerf.signposter = signposter }
    var open: [UInt64: String] = [:]
    var pairs: [String] = []
    WearPerf.observer = { interval, event, id in
      if event == .begin {
        XCTAssertNil(open[id], "\(interval.rawValue) began with the number of an open interval")
        open[id] = interval.rawValue
      } else {
        pairs.append("\(open.removeValue(forKey: id) ?? "none") \(interval.rawValue)")
      }
    }
    WearPerf.launch()
    WearPerf.engineReady()
    WearPerf.renderApplied()
    WearPerf.bundleLoaded()
    WearPerf.actionSent()
    let applying = WearPerf.begin(.renderApply)
    WearPerf.renderApplied()
    WearPerf.end(applying)
    XCTAssertEqual(
      pairs,
      [
        "start.engine start.engine", "start.cold start.cold", "start.bundle start.bundle",
        "start.firstRender start.firstRender", "action.roundTrip action.roundTrip",
        "render.apply render.apply",
      ])
    XCTAssertTrue(open.isEmpty)
  }
}
