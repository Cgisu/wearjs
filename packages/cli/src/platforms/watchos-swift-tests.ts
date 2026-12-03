import { IMAGE_SRC_CASES } from '../assets'
import { RENDER_TREE_CASES, type RenderTreeCaseId } from './render-tree-cases'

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

/** A Swift string literal for a path of the image rule table (non-printable and non-ASCII characters escaped). */
const swiftLiteral = (text: string): string =>
  `"${Array.from(text)
    .map(char => {
      const code = char.codePointAt(0) ?? 0
      if (char === '\\') return '\\\\'
      if (char === '"') return '\\"'
      if (code < 0x20 || code > 0x7e) return `\\u{${code.toString(16)}}`
      return char
    })
    .join('')}"`

/**
 * A shared render-tree case as a Swift raw string literal. A multi-line case
 * starts on the line after the opening delimiter, every line indented as far
 * as the closing delimiter, so the JSON keeps its own indentation.
 */
const swiftJson = (id: RenderTreeCaseId, indent: number): string => {
  const text = RENDER_TREE_CASES[id]
  if (!text.includes('\n')) return `#"${text}"#`
  const pad = ' '.repeat(indent)
  return `#"""\n${text
    .split('\n')
    .map(line => `${pad}${line}`)
    .join('\n')}\n${pad}"""#`
}

/**
 * Unit tests for the watchOS render-tree decoder, the counterpart of the Wear
 * OS parser tests (RenderTreeParseTest): the same payloads from
 * render-tree-cases.ts and the same expected results. They need only
 * Sources/RenderTree.swift, which the test target compiles in, so they run
 * for the watch simulator with `xcodebuild test` and for macOS with a plain
 * `swiftc` build. Two differences from Kotlin follow the Swift types: a
 * payload that does not decode throws instead of returning null, and an
 * absent chip `selected` stays nil instead of reading as false.
 */
export const renderTreeDecodeTestsSwift = `import XCTest

final class RenderTreeDecodeTests: XCTestCase {

  private func decode(_ json: String) throws -> RenderPayload {
    try RenderPayload.decode(from: Data(json.utf8))
  }

  func testParsesEveryNodeType() throws {
    let payload = try decode(${swiftJson('everyNodeType', 6)})

    XCTAssertEqual(payload.version, 1)
    XCTAssertTrue(payload.canGoBack)
    XCTAssertEqual(payload.screen.title, "Home")
    let body = payload.screen.body
    XCTAssertEqual(body.count, 14)

    guard case let .text(value, _, color) = body[0] else { return XCTFail("text") }
    XCTAssertEqual(value, "hi")
    XCTAssertEqual(color, "muted")

    guard case let .metric(label, metricValue, unit, metricColor) = body[1] else { return XCTFail("metric") }
    XCTAssertEqual(label, "HR")
    XCTAssertEqual(metricValue, "72")
    XCTAssertEqual(unit, "bpm")
    XCTAssertEqual(metricColor, "accent")

    guard case let .list(items, onSelect) = body[2] else { return XCTFail("list") }
    XCTAssertEqual(items.first?.icon, "home")
    XCTAssertEqual(onSelect, "h1")

    guard case let .button(_, onTap, role, icon, primaryAction) = body[3] else { return XCTFail("button") }
    XCTAssertEqual(onTap, "h2")
    XCTAssertEqual(role, "primary")
    XCTAssertEqual(icon, "play")
    XCTAssertTrue(primaryAction)

    guard case .progressRing = body[4] else { return XCTFail("progressRing") }

    guard case let .toggle(_, on, onChange) = body[5] else { return XCTFail("toggle") }
    XCTAssertTrue(on)
    XCTAssertEqual(onChange, "h3")

    guard case .sectionHeader = body[6] else { return XCTFail("sectionHeader") }
    guard case .divider = body[7] else { return XCTFail("divider") }
    guard case .spacer = body[8] else { return XCTFail("spacer") }

    guard case let .icon(name, iconColor, size) = body[9] else { return XCTFail("icon") }
    XCTAssertEqual(name, "heart")
    XCTAssertEqual(iconColor, "critical")
    XCTAssertEqual(size, "large")

    guard case let .image(src, alt, height, fit, radius) = body[10] else { return XCTFail("image") }
    XCTAssertEqual(src, "assets/route.png")
    XCTAssertEqual(alt, "Route")
    XCTAssertEqual(height, 80)
    XCTAssertEqual(fit, "cover")
    XCTAssertEqual(radius, 12)

    guard case let .slider(sliderValue, min, max, step, sliderLabel, sliderColor, sliderChange) = body[11]
    else { return XCTFail("slider") }
    XCTAssertEqual(sliderValue, 0.4)
    XCTAssertEqual(min, 0)
    XCTAssertEqual(max, 1)
    XCTAssertEqual(step, 0.1)
    XCTAssertEqual(sliderLabel, "Volume")
    XCTAssertEqual(sliderColor, "accent")
    XCTAssertEqual(sliderChange, "h4")

    guard case let .stepper(stepperValue, _, stepperMax, _, stepperLabel, stepperUnit, stepperChange) = body[12]
    else { return XCTFail("stepper") }
    XCTAssertEqual(stepperValue, 3)
    XCTAssertEqual(stepperMax, 10)
    XCTAssertEqual(stepperLabel, "Sets")
    XCTAssertEqual(stepperUnit, "reps")
    XCTAssertEqual(stepperChange, "h5")

    guard case let .chip(chipLabel, selected, chipIcon, chipTap) = body[13] else { return XCTFail("chip") }
    XCTAssertEqual(chipLabel, "Run")
    XCTAssertEqual(selected, true)
    XCTAssertEqual(chipIcon, "heart")
    XCTAssertEqual(chipTap, "h6")
  }

  func testControlPropsAreOptionalAndAMissingBoundStaysNull() throws {
    let body = try decode(${swiftJson('controlDefaults', 6)}).screen.body

    guard case let .slider(_, min, max, step, label, color, _) = body[0] else { return XCTFail("slider") }
    XCTAssertNil(min)
    XCTAssertNil(max)
    XCTAssertNil(step)
    XCTAssertNil(label)
    XCTAssertNil(color)
    guard case let .stepper(_, openMin, openMax, openStep, _, unit, _) = body[1] else { return XCTFail("stepper") }
    XCTAssertNil(openMin)
    XCTAssertNil(openMax)
    XCTAssertNil(openStep)
    XCTAssertNil(unit)
    guard case let .stepper(_, aboveMin, aboveMax, _, _, _, _) = body[2] else { return XCTFail("stepper") }
    XCTAssertNil(aboveMin)
    XCTAssertEqual(aboveMax, 9)
    // An absent selected stays nil (the Kotlin parser reads it as false); the
    // chip is drawn unselected either way.
    guard case let .chip(_, selected, icon, _) = body[3] else { return XCTFail("chip") }
    XCTAssertNil(selected)
    XCTAssertNil(icon)
    guard case let .card(cardBody) = body[4], case let .chip(_, nestedSelected, _, _) = cardBody[0]
    else { return XCTFail("card chip") }
    XCTAssertEqual(nestedSelected, false)
  }

  func testSliderGridCountsStepsWithTolerance() {
    let tenths = StepGrid.slider(min: nil, max: nil, step: nil)
    XCTAssertEqual(tenths.highest, 10)
    XCTAssertEqual(tenths.step, 0.1)
    XCTAssertEqual(StepGrid.slider(min: 0, max: 0.3, step: 0.1).highest, 3)
    // 0..1 by 0.3 ends at 0.9; 1..13 by 5 ends at 11.
    XCTAssertEqual(StepGrid.slider(min: 0, max: 1, step: 0.3).highest, 3)
    XCTAssertEqual(StepGrid.slider(min: 0, max: 1, step: 0.3).text(at: 3), "0.9")
    let five = StepGrid.slider(min: 1, max: 13, step: 5)
    XCTAssertEqual(five.highest, 2)
    XCTAssertEqual(five.text(at: 2), "11")
    XCTAssertEqual(five.index(of: 13), 2)
  }

  func testGridValuesAreSentWithoutDrift() {
    let tenths = StepGrid.slider(min: 0, max: 1, step: 0.1)
    let expected = ["0", "0.1", "0.2", "0.3", "0.4", "0.5", "0.6", "0.7", "0.8", "0.9", "1"]
    for k in 0...10 { XCTAssertEqual(tenths.text(at: k), expected[k]) }
    XCTAssertEqual(tenths.text(at: 3), "0.3")
    XCTAssertEqual(StepGrid.slider(min: -1, max: 1, step: 0.1).text(at: 7), "-0.3")
    XCTAssertEqual(StepGrid.slider(min: -1, max: 0, step: 0.25).text(at: 0), "-1")
    XCTAssertEqual(StepGrid.slider(min: -1, max: 0, step: 0.25).text(at: 1), "-0.75")
    XCTAssertEqual(StepGrid.slider(min: -1, max: 0, step: 0.25).text(at: 4), "0")
    XCTAssertEqual(StepGrid.slider(min: 0, max: 100, step: 5).text(at: 20), "100")
    XCTAssertEqual(StepGrid.slider(min: 0, max: 1, step: 0.000001).text(at: 1), "0.000001")
  }

  func testIndexOfSnapsAndClamps() {
    let tenths = StepGrid.slider(min: 0, max: 1, step: 0.1)
    XCTAssertEqual(tenths.index(of: 0.30000000000000004), 3)
    XCTAssertEqual(tenths.index(of: 0.34), 3)
    XCTAssertEqual(tenths.index(of: 0.36), 4)
    XCTAssertEqual(tenths.index(of: -5), 0)
    XCTAssertEqual(tenths.index(of: 5), 10)
    XCTAssertEqual(StepGrid.slider(min: -50, max: 50, step: 5).index(of: 0), 10)
  }

  func testStepperGridAnchorsAtMinOrAtTheValue() {
    let bounded = StepGrid.stepper(value: 3, min: 0, max: 10, step: nil)
    XCTAssertEqual(bounded.lowest, 0)
    XCTAssertEqual(bounded.highest, 10)
    XCTAssertEqual(bounded.index(of: 3), 3)
    XCTAssertEqual(bounded.text(at: 4), "4")
    let open = StepGrid.stepper(value: 0.1, min: nil, max: nil, step: 0.1)
    XCTAssertNil(open.lowest)
    XCTAssertNil(open.highest)
    XCTAssertEqual(open.index(of: 0.1), 0)
    XCTAssertEqual(open.text(at: 2), "0.3")
    XCTAssertEqual(open.text(at: -1), "0")
    XCTAssertEqual(open.text(at: -2), "-0.1")
    let below = StepGrid.stepper(value: 5, min: nil, max: 8, step: nil)
    XCTAssertEqual(below.highest, 3)
    XCTAssertEqual(below.text(at: 3), "8")
    let stopped = StepGrid.stepper(value: 0, min: 0, max: 10, step: 4)
    XCTAssertEqual(stopped.highest, 2)
  }

  func testDisplayTextHasNoExponentAndNoTrailingZeros() {
    XCTAssertEqual(StepGrid.display(5), "5")
    XCTAssertEqual(StepGrid.display(0.30000000000000004), "0.3")
    XCTAssertEqual(StepGrid.display(100), "100")
    XCTAssertEqual(StepGrid.display(1.0e-5), "0.00001")
    XCTAssertEqual(StepGrid.display(-0.0), "0")
    XCTAssertEqual(StepGrid.display(-2.5), "-2.5")
  }

  /// The handler of the first button marked as the primary action, also inside
  /// a card: the lookup the Wear OS shell runs for its multifunction button.
  /// watchOS needs no lookup, because every button with the flag carries the
  /// Double Tap shortcut, so this only reads the decoded flags.
  private func primaryAction(in body: [BodyNode]) -> String? {
    for node in body {
      switch node {
      case let .button(_, onTap, _, _, primaryAction) where primaryAction:
        return onTap
      case let .card(nested):
        if let found = primaryAction(in: nested) { return found }
      default:
        break
      }
    }
    return nil
  }

  func testThePrimaryActionIsFoundAlsoInsideACard() throws {
    let payload = try decode(${swiftJson('primaryActionInCard', 6)})
    guard case let .button(_, _, _, _, plain) = payload.screen.body[0] else { return XCTFail("button") }
    XCTAssertFalse(plain)
    XCTAssertEqual(primaryAction(in: payload.screen.body), "h2")
    let none = try decode(${swiftJson('noPrimaryAction', 6)})
    XCTAssertNil(primaryAction(in: none.screen.body))
  }

  func testIconPropsAreOptionalAndAnUnknownNameStillParses() throws {
    let body = try decode(${swiftJson('iconDefaults', 6)}).screen.body

    guard case let .icon(_, color, size) = body[0] else { return XCTFail("icon") }
    XCTAssertNil(color)
    XCTAssertNil(size)
    // The name is not validated by the decoder; the renderer shows it as unsupported.
    guard case let .icon(newName, _, _) = body[1] else { return XCTFail("icon") }
    XCTAssertEqual(newName, "somethingNew")
    guard case let .button(_, _, _, buttonIcon, primaryAction) = body[2] else { return XCTFail("button") }
    XCTAssertNil(buttonIcon)
    XCTAssertFalse(primaryAction)
    guard case let .list(items, _) = body[3] else { return XCTFail("list") }
    XCTAssertNil(items[0].icon)
    XCTAssertEqual(items[0].detail, "d")
    guard case let .card(cardBody) = body[4], case let .icon(nestedName, nestedColor, _) = cardBody[0]
    else { return XCTFail("card icon") }
    XCTAssertEqual(nestedName, "bell")
    XCTAssertEqual(nestedColor, "accent")
  }

  func testImagePropsAreOptionalAndItsSourceIsNotCheckedByTheParser() throws {
    let body = try decode(${swiftJson('imageDefaults', 6)}).screen.body

    guard case let .image(src, alt, height, fit, radius) = body[0] else { return XCTFail("image") }
    XCTAssertEqual(src, "assets/a.jpg")
    XCTAssertNil(alt)
    XCTAssertNil(height)
    XCTAssertNil(fit)
    XCTAssertNil(radius)
    // The decoder keeps the source as written; the renderer checks it before opening a file.
    guard case let .image(outside, _, outsideHeight, _, _) = body[1] else { return XCTFail("image") }
    XCTAssertEqual(outside, "../outside.png")
    XCTAssertEqual(outsideHeight, 40)
    guard case let .card(cardBody) = body[2], case let .image(_, nestedAlt, _, _, _) = cardBody[0]
    else { return XCTFail("card image") }
    XCTAssertEqual(nestedAlt, "")
  }

  func testImageSourceRuleAcceptsOnlyBundledPaths() {
    let accepted = [
${IMAGE_SRC_CASES.accepted.map(src => `      ${swiftLiteral(src)},`).join('\n')}
    ]
    let rejected = [
${IMAGE_SRC_CASES.rejected.map(src => `      ${swiftLiteral(src)},`).join('\n')}
    ]
    for src in accepted { XCTAssertTrue(isBundledImageSource(src), "accepted: " + src) }
    for src in rejected { XCTAssertFalse(isBundledImageSource(src), "rejected: " + src) }
  }

  func testParsesNestedCardChildrenRecursively() throws {
    let body = try decode(${swiftJson('nestedCard', 6)}).screen.body

    guard case let .card(cardBody) = body[0] else { return XCTFail("card") }
    XCTAssertEqual(cardBody.count, 2)
    guard case .metric = cardBody[0] else { return XCTFail("metric") }
    // The nested toggle's handler survived the recursion.
    guard case let .toggle(_, _, onChange) = cardBody[1] else { return XCTFail("toggle") }
    XCTAssertEqual(onChange, "h1")
  }

  func testParsesThemeOverrides() throws {
    let payload = try decode(${swiftJson('themeOverrides', 6)})
    XCTAssertEqual(payload.theme?["accent"], "#ff8c42")
    XCTAssertEqual(payload.theme?["critical"], "#f0645a")
  }

  func testUnknownNodeTypeBecomesUnknownForForwardCompatibility() throws {
    let payload = try decode(${swiftJson('unknownNodeType', 6)})
    guard case let .unknown(type) = payload.screen.body[0] else { return XCTFail("unknown") }
    XCTAssertEqual(type, "somethingNew")
  }

  func testParsesRenderIdWhenPresentAndNullWhenAbsent() throws {
    XCTAssertEqual(try decode(${swiftJson('withRenderId', 6)}).renderId, 7)
    XCTAssertNil(try decode(${swiftJson('minimal', 6)}).renderId)
  }

  func testParsesDepthWhenPresentAndNullWhenAbsent() throws {
    XCTAssertEqual(try decode(${swiftJson('withDepth', 6)}).depth, 2)
    XCTAssertNil(try decode(${swiftJson('minimal', 6)}).depth)
  }

  func testCacheLevelsKeepsOnePayloadPerDepth() {
    func at(_ depth: Int?, _ title: String) -> RenderPayload {
      RenderPayload(
        version: 1, screen: ScreenNode(title: title, body: []), canGoBack: depth != 0,
        theme: nil, renderId: nil, depth: depth)
    }
    let root = at(0, "root")
    let pushed = at(1, "pushed")
    let deeper = at(2, "deeper")

    var levels = RenderPayload.cacheLevels([], root)
    XCTAssertEqual(levels.map { $0.screen.title }, ["root"])
    levels = RenderPayload.cacheLevels(levels, pushed)
    levels = RenderPayload.cacheLevels(levels, deeper)
    XCTAssertEqual(levels.map { $0.screen.title }, ["root", "pushed", "deeper"])

    // A re-render of a covered level replaces it and drops the levels above.
    levels = RenderPayload.cacheLevels(levels, at(1, "pushed again"))
    XCTAssertEqual(levels.map { $0.screen.title }, ["root", "pushed again"])

    // Missing lower levels are filled so indexing stays safe.
    levels = RenderPayload.cacheLevels([], deeper)
    XCTAssertEqual(levels.count, 3)
    XCTAssertEqual(levels[0].screen.title, "deeper")

    XCTAssertTrue(RenderPayload.cacheLevels(levels, at(nil, "legacy")).isEmpty)
  }

  func testNewerVersionThatCannotBeParsedStillReportsItsVersion() throws {
    let payload = try decode(${swiftJson('newerVersionReshaped', 6)})
    XCTAssertEqual(payload.version, 2)
    XCTAssertTrue(payload.version > supportedSchemaVersion)
    XCTAssertTrue(payload.screen.body.isEmpty)
  }

  /// The Kotlin parser returns null here; the Swift decoder throws, and the
  /// shell answers the render call with "invalid render payload".
  func testMalformedJsonThrows() {
    XCTAssertThrowsError(try decode(${swiftJson('notJson', 6)}))
    XCTAssertThrowsError(try decode(${swiftJson('emptyObject', 6)}))
  }
}
`
