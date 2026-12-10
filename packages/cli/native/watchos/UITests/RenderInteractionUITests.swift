import XCTest

/// The interaction tests of the starter app: a tap on a list row reaches the
/// script and opens the detail screen, and Done, the system back button and
/// the edge swipe go back. They drive the starter app's own screens, so they
/// belong to the app: "wear add" writes this file once and "wear sync" never
/// changes it; change it with the app's screens or remove it. The renderer's
/// own UI tests are in RenderShellUITests.swift.
final class RenderInteractionUITests: XCTestCase {

  override func setUp() {
    super.setUp()
    continueAfterFailure = false
  }

  private func wait(for predicate: () -> Bool, timeout: TimeInterval) -> Bool {
    let deadline = Date().addingTimeInterval(timeout)
    repeat {
      if predicate() { return true }
      usleep(150_000)
    } while Date() < deadline
    return predicate()
  }

  // The watchOS simulator drops a tap delivered while the SwiftUI tree is mid
  // push/pop animation after an async JS re-render. Wait for the element to
  // settle to hittable, tap its center via a coordinate (re-resolves the frame,
  // unlike a cached element.tap()), then poll for the effect and re-tap if it
  // never lands. This asserts the *effect* of the tap — a JS round-trip that
  // changes the screen — not merely that a tap was delivered.
  private func tap(_ element: XCUIElement, until condition: () -> Bool,
                   _ message: String, file: StaticString = #file, line: UInt = #line) {
    XCTAssertTrue(element.waitForExistence(timeout: 15), message, file: file, line: line)
    for _ in 0 ..< 8 {
      if condition() { return }
      _ = wait(for: { element.isHittable }, timeout: 2)
      if element.isHittable {
        element.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap()
      } else if element.exists {
        element.tap()
      }
      if wait(for: condition, timeout: 3) { return }
    }
    XCTFail(message, file: file, line: line)
  }

  func testTappingAListRowRoundTripsThroughJsToTheDetailScreen() {
    let app = XCUIApplication()
    app.launch()

    // The JS app renders asynchronously (QuickJS on its own thread). The list
    // sits below the metric and ring, so scroll until the row is on screen.
    let outdoorRun = app.buttons["Outdoor Run"]
    var swipes = 0
    while !outdoorRun.exists && swipes < 8 {
      app.swipeUp()
      swipes += 1
    }

    // Tapping the row must reach JS (list onSelect -> set + navigate('detail'))
    // and re-render to the detail screen. Its Done button proves the round-trip.
    let done = app.buttons["Done"]
    tap(outdoorRun, until: { done.exists }, "list tap did not round-trip to JS")

    // And back: the detail's Done button pops to the list via app.back(),
    // so the Done control disappears.
    tap(done, until: { !done.exists }, "Done tap (app.back) did not pop to the list")
  }

  func testSystemBackAndEdgeSwipePopTheJsStack() {
    let app = XCUIApplication()
    app.launch()

    let outdoorRun = app.buttons["Outdoor Run"]
    var swipes = 0
    while !outdoorRun.exists && swipes < 8 {
      app.swipeUp()
      swipes += 1
    }
    let done = app.buttons["Done"]

    // The system back button pops the native stack; the shell forwards that
    // to JS, which pops its own stack and re-renders the list.
    tap(outdoorRun, until: { done.exists }, "list tap did not round-trip to JS")
    let back = app.navigationBars.buttons.firstMatch
    tap(back, until: { !done.exists }, "system back button did not pop the JS stack")

    // The edge swipe is the same pop, driven by the gesture. It starts once the
    // back button of the pushed screen's navigation bar exists and is hittable.
    tap(outdoorRun, until: { done.exists }, "list tap after back did not round-trip to JS")
    XCTAssertTrue(
      wait(for: { back.exists && back.isHittable }, timeout: 8),
      "the pushed screen did not settle before the edge swipe")
    let edge = app.coordinate(withNormalizedOffset: CGVector(dx: 0.0, dy: 0.5))
    let across = app.coordinate(withNormalizedOffset: CGVector(dx: 0.85, dy: 0.5))
    edge.press(forDuration: 0.05, thenDragTo: across, withVelocity: .fast, thenHoldForDuration: 0)
    XCTAssertTrue(wait(for: { !done.exists }, timeout: 8), "edge swipe did not pop the JS stack")
    XCTAssertTrue(outdoorRun.waitForExistence(timeout: 8), "list did not return after the swipe")
  }
}
