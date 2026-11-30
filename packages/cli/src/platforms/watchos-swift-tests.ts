/**
 * On-device UI test for the watchOS shell — the counterpart to the Wear OS
 * Compose interaction test. It launches the real app (QuickJS evaluating the
 * bundled JS, rendered by SwiftUI) and taps a list row, asserting the tap
 * round-trips through the bridge to JS (`onSelect -> navigate('detail')`) and
 * back again. This is the interaction coverage a `swiftc -typecheck` lane and
 * decoder unit tests can't give: it catches a tap that never reaches JS.
 *
 * XCTest UI testing is supported for watchOS apps (since Xcode 12.5 /
 * watchOS 7.4), so this runs on the watch simulator via `xcodebuild test`.
 * It was written and verified against the Xcode 26 toolchain.
 *
 * A second test covers native back: the system back button and the edge swipe
 * both pop the native stack, and the shell forwards each pop to JS.
 *
 * Like the Wear OS test it targets the starter app's navigation
 * (Outdoor Run -> Workout detail); adapt it when you change the app's screens.
 */
export const renderInteractionUITestsSwift = `import XCTest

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

    // The JS app renders asynchronously (QuickJS on a serial queue). The list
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

    // The edge swipe is the same pop, driven by the gesture.
    tap(outdoorRun, until: { done.exists }, "list tap after back did not round-trip to JS")
    let edge = app.coordinate(withNormalizedOffset: CGVector(dx: 0.0, dy: 0.5))
    let across = app.coordinate(withNormalizedOffset: CGVector(dx: 0.85, dy: 0.5))
    edge.press(forDuration: 0.05, thenDragTo: across, withVelocity: .fast, thenHoldForDuration: 0)
    XCTAssertTrue(wait(for: { !done.exists }, timeout: 8), "edge swipe did not pop the JS stack")
    XCTAssertTrue(outdoorRun.waitForExistence(timeout: 8), "list did not return after the swipe")
  }
}
`
