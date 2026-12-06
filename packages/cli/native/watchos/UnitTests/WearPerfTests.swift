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
}
