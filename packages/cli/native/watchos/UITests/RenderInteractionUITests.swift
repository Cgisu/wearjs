import XCTest

/// The surfaces of the pickers and the Digital Crown: a field opens its
/// picker's surface in a sheet; a tap on a wheel and a turn of the crown
/// change that wheel and no other; confirm sends one action for each wheel
/// that changed, and the sheet's close button sends none. It runs against an
/// app whose first screen has picker fields and a text that starts with the
/// number of actions the pickers sent, such as the app of the preview's
/// picker check (`e2e/picker.e2e.mjs`); a test is skipped for an app without
/// what it needs.
final class PickerCrownUITests: XCTestCase {

  override func setUp() {
    super.setUp()
    continueAfterFailure = false
  }

  func byId(_ app: XCUIApplication, _ id: String) -> XCUIElement {
    app.descendants(matching: .any).matching(identifier: id).firstMatch
  }

  /// The elements whose identifier starts with `prefix`, sorted by frame: top
  /// to bottom, then leading to trailing.
  func ordered(_ app: XCUIApplication, _ prefix: String) -> [XCUIElement] {
    app.descendants(matching: .any)
      .matching(NSPredicate(format: "identifier BEGINSWITH %@", prefix))
      .allElementsBoundByIndex
      .sorted { first, second in
        let a = first.frame
        let b = second.frame
        return abs(a.minY - b.minY) > 4 ? a.minY < b.minY : a.minX < b.minX
      }
  }

  /// Whether the element lies inside the screen, below the time.
  func onScreen(_ app: XCUIApplication, _ element: XCUIElement) -> Bool {
    element.exists && element.frame.minY >= 40 && element.frame.maxY <= app.frame.maxY - 4
  }

  /// The number of actions the app counted: the first word of its count text,
  /// when that text is in the tree.
  func actions(_ app: XCUIApplication) -> Int? {
    let line = app.staticTexts.matching(NSPredicate(format: "label MATCHES '^[0-9]+ .*'")).firstMatch
    guard line.exists else { return nil }
    return Int(line.label.split(separator: " ").first ?? "")
  }

  func valueOf(_ element: XCUIElement) -> String { String(describing: element.value ?? "") }

  /// Launches the app and reads the count of actions at launch.
  func launch() throws -> (XCUIApplication, Int) {
    let app = XCUIApplication()
    app.launch()
    let first = app.buttons.matching(NSPredicate(format: "identifier BEGINSWITH 'wear-picker:'")).firstMatch
    try XCTSkipUnless(first.waitForExistence(timeout: 30), "the app's first screen has no picker")
    sleep(1)
    let count = actions(app)
    try XCTSkipIf(count == nil, "the app shows no count of actions")
    return (app, count!)
  }

  /// One short, slow drag that scrolls the screen (up moves the content up),
  /// started on a hittable text below the time. False when no such text is on
  /// screen.
  func drag(_ app: XCUIApplication, up: Bool) -> Bool {
    let texts = app.staticTexts.allElementsBoundByIndex.filter { text in
      text.isHittable && text.frame.midY >= 60
    }
    let from = up
      ? texts.max(by: { $0.frame.midY < $1.frame.midY })
      : texts.min(by: { $0.frame.midY < $1.frame.midY })
    guard let start = from?.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)) else { return false }
    start.press(forDuration: 0.05, thenDragTo: start.withOffset(CGVector(dx: 0, dy: up ? -50 : 50)),
                withVelocity: .slow, thenHoldForDuration: 0.3)
    sleep(1)
    return true
  }

  /// The count of actions, scrolling back to the count text when it has left
  /// the tree.
  func countNow(_ app: XCUIApplication) -> Int? {
    for _ in 0 ..< 8 {
      if let count = actions(app) { return count }
      if !drag(app, up: false) { break }
    }
    return actions(app)
  }

  /// Scrolls until the element with the identifier is inside the screen. An
  /// element in the tree gives the direction by its frame; one that is not in
  /// the tree is looked for down the screen first, then up.
  func reach(_ app: XCUIApplication, _ id: String) -> XCUIElement? {
    for towardTop in [false, true] {
      for _ in 0 ..< 8 {
        let element = byId(app, id)
        if onScreen(app, element) { return element }
        let up = element.exists ? element.frame.minY < 40 : towardTop
        if !drag(app, up: !up) { break }
      }
    }
    let element = byId(app, id)
    return onScreen(app, element) ? element : nil
  }

  /// The identifiers of the screen's fields, collected while scrolling down;
  /// the screen is scrolled back to a count text after.
  func fieldIds(_ app: XCUIApplication) -> [String] {
    var ids: [String] = []
    for _ in 0 ..< 6 {
      for field in ordered(app, "wear-picker:") where !ids.contains(field.identifier) {
        ids.append(field.identifier)
      }
      if !drag(app, up: true) { break }
    }
    for field in ordered(app, "wear-picker:") where !ids.contains(field.identifier) {
      ids.append(field.identifier)
    }
    _ = countNow(app)
    return ids
  }

  /// The wheels of the open surface, in screen order.
  func surfaceWheels(_ app: XCUIApplication) -> [XCUIElement] {
    ordered(app, "wear-picker-surface:")
  }

  /// The sheet's close button: a button that is neither a field nor confirm.
  func closeButton(_ app: XCUIApplication) -> XCUIElement? {
    app.buttons.allElementsBoundByIndex.first { button in
      button.exists && !button.identifier.hasPrefix("wear-picker")
    }
  }

  /// Waits until the open sheet has settled: its confirm button is hittable
  /// and a wheel exists, then one second more. False when that does not
  /// happen within 10 seconds.
  @discardableResult
  func settle(_ app: XCUIApplication) -> Bool {
    let confirm = byId(app, "wear-picker-confirm")
    let deadline = Date().addingTimeInterval(10)
    while Date() < deadline {
      if confirm.exists && confirm.isHittable && !surfaceWheels(app).isEmpty {
        sleep(1)
        return true
      }
      usleep(200_000)
    }
    return false
  }

  /// Opens the screen's fields in turn until a surface has a number of wheels
  /// in `wheels`; returns the field's identifier and the identifiers of the
  /// surface's wheels, with that surface open.
  func openSurface(_ app: XCUIApplication, wheels: ClosedRange<Int>) -> (String, [String])? {
    for id in fieldIds(app) {
      guard let field = reach(app, id) else { continue }
      field.tap()
      settle(app)
      let ids = surfaceWheels(app).map(\.identifier)
      if wheels.contains(ids.count) { return (id, ids) }
      closeButton(app)?.tap()
      sleep(2)
    }
    return nil
  }

  func read(_ app: XCUIApplication, _ ids: [String]) -> [String] {
    ids.map { valueOf(byId(app, $0)) }
  }

  /// Taps wheel `i` of the open surface and turns the crown, the other way
  /// when one way changes nothing; returns the indices of the wheels that
  /// changed.
  func tapAndTurn(_ app: XCUIApplication, _ ids: [String], _ i: Int) -> [Int] {
    byId(app, ids[i]).coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap()
    sleep(1)
    let before = read(app, ids)
    for delta in [0.15, -0.15] {
      XCUIDevice.shared.rotateDigitalCrown(delta: delta, velocity: XCUIGestureVelocity(rawValue: 1.0))
      sleep(2)
      if read(app, ids) != before { break }
    }
    let after = read(app, ids)
    return ids.indices.filter { before[$0] != after[$0] }
  }

  /// A group's surface: each wheel tapped and turned in an order that moves
  /// the tap away from the wheel turned before (the second, the third, the
  /// first and the second again; the second, the first and the second for
  /// two wheels). Confirm then sends one action for each wheel whose value
  /// changed.
  func testATapGivesEachWheelOfAGroupTheCrown() throws {
    let (app, start) = try launch()
    let open = openSurface(app, wheels: 2 ... 3)
    try XCTSkipUnless(open != nil, "no picker group has two wheels or more")
    let ids = open!.1
    let initial = read(app, ids)
    for i in ids.count == 3 ? [1, 2, 0, 1] : [1, 0, 1] {
      XCTAssertEqual(tapAndTurn(app, ids, i), [i], "a turn after a tap on \(ids[i]) changed another wheel or none")
    }
    let final = read(app, ids)
    let changed = ids.indices.filter { initial[$0] != final[$0] }.count
    byId(app, "wear-picker-confirm").tap()
    sleep(2)
    XCTAssertTrue(surfaceWheels(app).isEmpty, "confirm left the surface open")
    XCTAssertEqual(countNow(app), start + changed, "confirm sent more or fewer actions than wheels changed")
  }

  /// A picker on its own: a tap on its wheel and a turn of the crown change
  /// it, and confirm sends one action. Opened again, a turn and the sheet's
  /// close button send none and leave the field as it was.
  func testALonePickerSendsOnConfirmOnly() throws {
    let (app, start) = try launch()
    let open = openSurface(app, wheels: 1 ... 1)
    try XCTSkipUnless(open != nil, "no picker on its own has values")
    let (fieldId, ids) = open!
    XCTAssertEqual(tapAndTurn(app, ids, 0), [0], "a turn after a tap did not change the wheel")
    byId(app, "wear-picker-confirm").tap()
    sleep(2)
    XCTAssertTrue(surfaceWheels(app).isEmpty, "confirm left the surface open")
    XCTAssertEqual(countNow(app), start + 1, "confirm sent more or fewer than one action")
    let field = reach(app, fieldId)
    XCTAssertNotNil(field, "the field does not come back on screen")
    let shown = field?.label
    field?.tap()
    XCTAssertTrue(settle(app), "the sheet did not open again")
    _ = tapAndTurn(app, ids, 0)
    let close = closeButton(app)
    XCTAssertNotNil(close, "the sheet has no close button")
    close?.tap()
    sleep(2)
    XCTAssertTrue(surfaceWheels(app).isEmpty, "the close button left the surface open")
    XCTAssertEqual(countNow(app), start + 1, "closing the surface sent an action")
    XCTAssertEqual(reach(app, fieldId)?.label, shown, "closing the surface changed the field")
  }
}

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
