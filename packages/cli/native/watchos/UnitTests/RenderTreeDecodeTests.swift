import XCTest

final class RenderTreeDecodeTests: XCTestCase {

  /// Decodes a payload as written.
  private func decode(_ json: String) throws -> RenderPayload {
    try RenderPayload.decode(from: Data(json.utf8))
  }

  func testParsesEveryNodeType() throws {
    let payload = try decode(__WEAR_TOKEN_CASE_EVERY_NODE_TYPE__)

    XCTAssertEqual(payload.version, 1)
    XCTAssertTrue(payload.canGoBack)
    XCTAssertEqual(payload.screen.title, "Home")
    let body = payload.screen.body.map { $0.node }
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
    let body = try decode(__WEAR_TOKEN_CASE_CONTROL_DEFAULTS__).screen.body.map { $0.node }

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
    guard case let .card(cardBody) = body[4], case let .chip(_, nestedSelected, _, _) = cardBody[0].node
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
  private func primaryAction(in body: [KeyedNode]) -> String? {
    for keyed in body {
      switch keyed.node {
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
    let payload = try decode(__WEAR_TOKEN_CASE_PRIMARY_ACTION_IN_CARD__)
    guard case let .button(_, _, _, _, plain) = payload.screen.body[0].node else { return XCTFail("button") }
    XCTAssertFalse(plain)
    XCTAssertEqual(primaryAction(in: payload.screen.body), "h2")
    let none = try decode(__WEAR_TOKEN_CASE_NO_PRIMARY_ACTION__)
    XCTAssertNil(primaryAction(in: none.screen.body))
  }

  func testIconPropsAreOptionalAndAnUnknownNameStillParses() throws {
    let body = try decode(__WEAR_TOKEN_CASE_ICON_DEFAULTS__).screen.body.map { $0.node }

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
    guard case let .card(cardBody) = body[4], case let .icon(nestedName, nestedColor, _) = cardBody[0].node
    else { return XCTFail("card icon") }
    XCTAssertEqual(nestedName, "bell")
    XCTAssertEqual(nestedColor, "accent")
  }

  func testImagePropsAreOptionalAndItsSourceIsNotCheckedByTheParser() throws {
    let body = try decode(__WEAR_TOKEN_CASE_IMAGE_DEFAULTS__).screen.body.map { $0.node }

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
    guard case let .card(cardBody) = body[2], case let .image(_, nestedAlt, _, _, _) = cardBody[0].node
    else { return XCTFail("card image") }
    XCTAssertEqual(nestedAlt, "")
  }

  func testImageSourceRuleAcceptsOnlyBundledPaths() {
    let accepted = [
__WEAR_TOKEN_IMAGE_SRC_ACCEPTED__
    ]
    let rejected = [
__WEAR_TOKEN_IMAGE_SRC_REJECTED__
    ]
    for src in accepted { XCTAssertTrue(isBundledImageSource(src), "accepted: " + src) }
    for src in rejected { XCTAssertFalse(isBundledImageSource(src), "rejected: " + src) }
  }

  func testParsesNestedCardChildrenRecursively() throws {
    let body = try decode(__WEAR_TOKEN_CASE_NESTED_CARD__).screen.body

    guard case let .card(cardBody) = body[0].node else { return XCTFail("card") }
    XCTAssertEqual(cardBody.count, 2)
    guard case .metric = cardBody[0].node else { return XCTFail("metric") }
    // The nested toggle's handler survived the recursion.
    guard case let .toggle(_, _, onChange) = cardBody[1].node else { return XCTFail("toggle") }
    XCTAssertEqual(onChange, "h1")
  }

  func testParsesThemeOverrides() throws {
    let payload = try decode(__WEAR_TOKEN_CASE_THEME_OVERRIDES__)
    XCTAssertEqual(payload.theme?["accent"], "#ff8c42")
    XCTAssertEqual(payload.theme?["critical"], "#f0645a")
  }

  func testUnknownNodeTypeBecomesUnknownForForwardCompatibility() throws {
    let payload = try decode(__WEAR_TOKEN_CASE_UNKNOWN_NODE_TYPE__)
    guard case let .unknown(type) = payload.screen.body[0].node else { return XCTFail("unknown") }
    XCTAssertEqual(type, "somethingNew")
  }

  func testParsesRenderIdAndDepth() throws {
    let minimal = try decode(__WEAR_TOKEN_CASE_MINIMAL__)
    XCTAssertEqual(minimal.renderId, 1)
    XCTAssertEqual(minimal.depth, 0)
    let both = try decode(__WEAR_TOKEN_CASE_WITH_RENDER_ID_AND_DEPTH__)
    XCTAssertEqual(both.renderId, 3)
    XCTAssertEqual(both.depth, 1)
  }

  /// Every payload of the current schema carries both; there is no drawing
  /// path for a payload without a stack depth.
  func testAPayloadWithoutRenderIdOrDepthDoesNotDecode() {
    XCTAssertThrowsError(try decode(__WEAR_TOKEN_CASE_WITHOUT_RENDER_ID_OR_DEPTH__))
    XCTAssertThrowsError(try decode(__WEAR_TOKEN_CASE_WITHOUT_DEPTH__))
    XCTAssertThrowsError(try decode(__WEAR_TOKEN_CASE_WITHOUT_RENDER_ID__))
  }

  func testCacheLevelsKeepsOnePayloadPerDepth() {
    func at(_ depth: Int, _ title: String) -> RenderPayload {
      RenderPayload(
        version: 1, screen: ScreenNode(title: title, body: []), canGoBack: depth != 0,
        theme: nil, renderId: 1, depth: depth)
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

    // A negative depth is the root: the cache holds that payload alone.
    XCTAssertEqual(RenderPayload.cacheLevels(levels, at(-1, "negative")).map { $0.screen.title }, ["negative"])
  }

  func testNewerVersionThatCannotBeParsedStillReportsItsVersion() throws {
    let payload = try decode(__WEAR_TOKEN_CASE_NEWER_VERSION_RESHAPED__)
    XCTAssertEqual(payload.version, 2)
    XCTAssertFalse(payload.matchesSchema)
    XCTAssertTrue(payload.screen.body.isEmpty)
  }

  /// The schema version must equal the shell's: an older one is a mismatch
  /// as well, whether or not the payload decodes.
  func testOnlyTheShellsSchemaVersionMatches() throws {
    let current = WearGenerated.schemaVersion
    XCTAssertTrue(try decode(__WEAR_TOKEN_CASE_MINIMAL__).matchesSchema)
    let older = try decode(
      #"{"version": \#(current - 1), "canGoBack": false, "renderId": 1, "depth": 0, "screen": {"body": []}}"#)
    XCTAssertFalse(older.matchesSchema)
    let olderReshaped = try decode(#"{"version": \#(current - 1), "screen": "reshaped"}"#)
    XCTAssertEqual(olderReshaped.version, current - 1)
    XCTAssertFalse(olderReshaped.matchesSchema)
    // A payload of the shell's own version that does not decode is an error, not a mismatch.
    XCTAssertThrowsError(try decode(#"{"version": \#(current), "screen": "reshaped"}"#))
  }

  func testMismatchTexts() {
    XCTAssertEqual(
      WearMismatch.debugText(protocolName: "schema", script: "2", shell: "1"),
      "wear.js version mismatch: schema protocol, script 2, shell 1. Install one version of every "
        + "@wearjs package, run \"wear sync\" and build the app again.")
    XCTAssertEqual(WearMismatch.releaseText, "This app cannot start. Update or reinstall it.")
  }

  /// Keys as the payload gives them: a valid key is kept; an empty key, a key
  /// longer than 64 UTF-16 units and a key that is not a string are ignored
  /// without failing the node. A repeated key is kept by the decoder and
  /// made unique by rowIdentities.
  func testDecodesNodeKeys() throws {
    let longest = String(repeating: "b", count: 64)
    // 32 characters of two UTF-16 units each: 64 units, the longest key.
    let runners = String(repeating: "\u{1F3C3}", count: 32)
    let body = try decode(__WEAR_TOKEN_CASE_KEYED_NODES__).screen.body

    XCTAssertEqual(
      body.map { $0.key },
      ["start", nil, "start", nil, nil, nil, "runs", "settings", longest, runners, nil])
    guard case let .text(value, _, _) = body[5].node else { return XCTFail("text with a numeric key") }
    XCTAssertEqual(value, "wrong type")
    XCTAssertEqual(
      rowIdentities(body.map { $0.key }),
      [
        "k:start", "i:1", "i:2", "i:3", "i:4", "i:5", "k:runs", "k:settings", "k:" + longest,
        "k:" + runners, "i:10",
      ])

    guard case let .list(items, _) = body[6].node else { return XCTFail("list") }
    XCTAssertEqual(itemIdentities(items), ["k:x", "k:y", "i:2"])

    guard case let .card(cardBody) = body[7].node else { return XCTFail("card") }
    XCTAssertEqual(cardBody.map { $0.key }, ["volume", nil])
    XCTAssertEqual(identified(cardBody).map { $0.identity }, ["k:volume", "i:1"])
    guard case let .toggle(_, _, onChange) = cardBody[0].node else { return XCTFail("toggle") }
    XCTAssertEqual(onChange, "k:settings/volume#onChange")
  }

  func testIdentitiesAreUniqueAcrossAScreen() {
    XCTAssertEqual(rowIdentities([]), [])
    XCTAssertEqual(rowIdentities([nil, nil]), ["i:0", "i:1"])
    // A key that looks like a positional identity stays a key.
    XCTAssertEqual(rowIdentities(["i:1", nil]), ["k:i:1", "i:1"])
    // A node keyed "a/k:b" and item "b" of a list keyed "a" compose the same
    // identity; the second one becomes positional.
    XCTAssertEqual(
      uniqueIdentities(["k:a/k:b", "k:a", "k:a/k:b"]), ["k:a/k:b", "k:a", "r:2"])
  }

  /// The Kotlin parser returns null here; the Swift decoder throws, and the
  /// shell answers the render call with "invalid render payload".
  func testMalformedJsonThrows() {
    XCTAssertThrowsError(try decode(__WEAR_TOKEN_CASE_NOT_JSON__))
    XCTAssertThrowsError(try decode(__WEAR_TOKEN_CASE_EMPTY_OBJECT__))
  }
}
