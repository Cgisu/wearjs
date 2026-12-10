import XCTest

final class RenderTreeDecodeTests: XCTestCase {

  /// Decodes a payload as written.
  private func decode(_ json: String) throws -> RenderPayload {
    try RenderPayload.decode(from: Data(json.utf8))
  }

  func testParsesEveryNodeType() throws {
    let payload = try decode(RenderTreeCases.everyNodeType)

    XCTAssertEqual(payload.version, 1)
    XCTAssertTrue(payload.canGoBack)
    XCTAssertEqual(payload.screen.title, "Home")
    let body = payload.screen.body.map { $0.node }
    XCTAssertEqual(body.count, 15)

    guard case let .text(value, _, color, _) = body[0] else { return XCTFail("text") }
    XCTAssertEqual(value, "hi")
    XCTAssertEqual(color, "muted")

    guard case let .metric(label, metricValue, unit, metricColor, _) = body[1] else { return XCTFail("metric") }
    XCTAssertEqual(label, "HR")
    XCTAssertEqual(metricValue, "72")
    XCTAssertEqual(unit, "bpm")
    XCTAssertEqual(metricColor, "accent")

    guard case let .list(items, onSelect) = body[2] else { return XCTFail("list") }
    XCTAssertEqual(items.first?.icon, "home")
    XCTAssertEqual(onSelect, "h1")

    guard case let .button(_, onTap, role, icon, primaryAction, iconOnly) = body[3] else {
      return XCTFail("button")
    }
    XCTAssertFalse(iconOnly)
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

    guard case let .input(inputValue, placeholder, inputLabel, maxLength, inputChange) = body[14]
    else { return XCTFail("input") }
    XCTAssertEqual(inputValue, "Easy pace")
    XCTAssertEqual(placeholder, "Add a note")
    XCTAssertEqual(inputLabel, "Note")
    XCTAssertEqual(maxLength, 80)
    XCTAssertEqual(inputChange, "h7")
  }

  func testControlPropsAreOptionalAndAMissingBoundStaysNull() throws {
    let body = try decode(RenderTreeCases.controlDefaults).screen.body.map { $0.node }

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
    guard case let .input(value, placeholder, label, maxLength, onChange) = body[5] else {
      return XCTFail("input")
    }
    XCTAssertEqual(value, "")
    XCTAssertNil(placeholder)
    XCTAssertNil(label)
    XCTAssertNil(maxLength)
    XCTAssertEqual(onChange, "h6")
  }

  /// The text an input sends follows the table every renderer runs.
  func testInputTextsFollowTheSharedTable() throws {
    let table = try JSONDecoder().decode([InputTextCase].self, from: Data(RenderTreeCases.inputTexts.utf8))
    XCTAssertGreaterThan(table.count, 5)
    for entry in table {
      XCTAssertEqual(inputText(entry.text, maxLength: entry.maxLength), entry.sends, entry.name)
    }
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
      case let .button(_, onTap, _, _, primaryAction, _) where primaryAction:
        return onTap
      case let .card(nested), let .stack(nested, _, _), let .row(nested, _, _, _):
        if let found = primaryAction(in: nested) { return found }
      default:
        break
      }
    }
    return nil
  }

  func testThePrimaryActionIsFoundAlsoInsideACard() throws {
    let payload = try decode(RenderTreeCases.primaryActionInCard)
    guard case let .button(_, _, _, _, plain, _) = payload.screen.body[0].node else {
      return XCTFail("button")
    }
    XCTAssertFalse(plain)
    XCTAssertEqual(primaryAction(in: payload.screen.body), "h2")
    let none = try decode(RenderTreeCases.noPrimaryAction)
    XCTAssertNil(primaryAction(in: none.screen.body))
  }

  func testIconPropsAreOptionalAndAnUnknownNameStillParses() throws {
    let body = try decode(RenderTreeCases.iconDefaults).screen.body.map { $0.node }

    guard case let .icon(_, color, size) = body[0] else { return XCTFail("icon") }
    XCTAssertNil(color)
    XCTAssertNil(size)
    // The name is not validated by the decoder; the renderer shows it as unsupported.
    guard case let .icon(newName, _, _) = body[1] else { return XCTFail("icon") }
    XCTAssertEqual(newName, "somethingNew")
    guard case let .button(_, _, _, buttonIcon, primaryAction, _) = body[2] else {
      return XCTFail("button")
    }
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
    let body = try decode(RenderTreeCases.imageDefaults).screen.body.map { $0.node }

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
    let accepted = RenderTreeCases.imageSrcAccepted
    let rejected = RenderTreeCases.imageSrcRejected
    for src in accepted { XCTAssertTrue(isBundledImageSource(src), "accepted: " + src) }
    for src in rejected { XCTAssertFalse(isBundledImageSource(src), "rejected: " + src) }
  }

  func testParsesNestedCardChildrenRecursively() throws {
    let body = try decode(RenderTreeCases.nestedCard).screen.body

    guard case let .card(cardBody) = body[0].node else { return XCTFail("card") }
    XCTAssertEqual(cardBody.count, 2)
    guard case .metric = cardBody[0].node else { return XCTFail("metric") }
    // The nested toggle's handler survived the recursion.
    guard case let .toggle(_, _, onChange) = cardBody[1].node else { return XCTFail("toggle") }
    XCTAssertEqual(onChange, "h1")
  }

  func testParsesThemeOverrides() throws {
    let payload = try decode(RenderTreeCases.themeOverrides)
    XCTAssertEqual(payload.theme?["accent"], "#ff8c42")
    XCTAssertEqual(payload.theme?["critical"], "#f0645a")
  }

  func testUnknownNodeTypeBecomesUnknownForForwardCompatibility() throws {
    let payload = try decode(RenderTreeCases.unknownNodeType)
    guard case let .unknown(type) = payload.screen.body[0].node else { return XCTFail("unknown") }
    XCTAssertEqual(type, "somethingNew")
  }

  func testParsesRenderIdAndDepth() throws {
    let minimal = try decode(RenderTreeCases.minimal)
    XCTAssertEqual(minimal.renderId, 1)
    XCTAssertEqual(minimal.depth, 0)
    let both = try decode(RenderTreeCases.withRenderIdAndDepth)
    XCTAssertEqual(both.renderId, 3)
    XCTAssertEqual(both.depth, 1)
  }

  /// Every payload of the current schema carries both; there is no drawing
  /// path for a payload without a stack depth.
  func testAPayloadWithoutRenderIdOrDepthDoesNotDecode() {
    XCTAssertThrowsError(try decode(RenderTreeCases.withoutRenderIdOrDepth))
    XCTAssertThrowsError(try decode(RenderTreeCases.withoutDepth))
    XCTAssertThrowsError(try decode(RenderTreeCases.withoutRenderId))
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
    let payload = try decode(RenderTreeCases.newerVersionReshaped)
    XCTAssertEqual(payload.version, 2)
    XCTAssertFalse(payload.matchesSchema)
    XCTAssertTrue(payload.screen.body.isEmpty)
  }

  /// The schema version must equal the shell's: an older one is a mismatch
  /// as well, whether or not the payload decodes.
  func testOnlyTheShellsSchemaVersionMatches() throws {
    let current = WearGenerated.schemaVersion
    XCTAssertTrue(try decode(RenderTreeCases.minimal).matchesSchema)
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
    let body = try decode(RenderTreeCases.keyedNodes).screen.body

    XCTAssertEqual(
      body.map { $0.key },
      ["start", nil, "start", nil, nil, nil, "runs", "settings", longest, runners, nil])
    guard case let .text(value, _, _, _) = body[5].node else { return XCTFail("text with a numeric key") }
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

  /// Dimmed hints as the payload gives them: "hide" on any node, "placeholder"
  /// on a text or a metric; any other value, or a placeholder on another node,
  /// is ignored without failing the node. dimmedNode draws "--" in place of the
  /// value of a text or a metric with the placeholder hint.
  func testDecodesDimmedHints() throws {
    let body = try decode(RenderTreeCases.dimmedNodes).screen.body
    XCTAssertEqual(
      body.map { $0.dimmed },
      ["placeholder", "placeholder", "hide", nil, nil, nil, "hide", nil, "hide", "hide", nil])
    // A node of an unknown type keeps `hide`; a refused child keeps its hint.
    guard case .unknown(type: "future") = body[9].node else { return XCTFail("unknown") }
    guard case let .row(rowBody, _, _, _) = body[10].node else { return XCTFail("row") }
    let laid = layoutChildren("row", identified(rowBody))
    XCTAssertEqual(laid.map { $0.node.typeName }, ["text", "list in row"])
    XCTAssertEqual(laid.map { $0.dimmed }, ["hide", "hide"])
    guard case let .card(cardBody) = body[7].node else { return XCTFail("card") }
    XCTAssertEqual(identified(cardBody).map { $0.dimmed }, ["hide"])
    guard case let .text(value, _, _, _) = dimmedNode(body[0].node, hint: "placeholder") else {
      return XCTFail("text")
    }
    XCTAssertEqual(value, "--")
    guard case let .metric(label, metricValue, unit, _, _) = dimmedNode(body[1].node, hint: "placeholder")
    else { return XCTFail("metric") }
    XCTAssertEqual([label, metricValue, unit], ["HR", "--", "bpm"])
    guard case let .text(kept, _, _, _) = dimmedNode(body[0].node, hint: "hide") else {
      return XCTFail("text")
    }
    XCTAssertEqual(kept, "5:12")
    guard case .button = dimmedNode(body[2].node, hint: "placeholder") else { return XCTFail("button") }
  }

  /// Motion hints as the payload gives them: "value" on a text or a metric is
  /// kept only where the node and every container above it are identified by
  /// their keys. Any other value, another node, a node without a key, a
  /// repeated key, or a container without a key drops the hint without
  /// failing the node. The dimmed placeholder keeps the hint: a change is
  /// measured by the payload's value.
  func testKeepsMotionHintsOnKeyedPathsOnly() throws {
    let body = try decode(RenderTreeCases.animatedNodes).screen.body
    func hint(_ node: BodyNode) -> String? {
      switch node {
      case let .text(_, _, _, animate): return animate
      case let .metric(_, _, _, _, animate): return animate
      default: return nil
      }
    }
    XCTAssertEqual(body.map { hint($0.node) }, ["value", "value", nil, nil, nil, nil, nil, nil, nil])
    guard case let .metric(label, value, _, _, _) = body[0].node else { return XCTFail("metric") }
    XCTAssertEqual([label, value], ["Laps", "3"])
    guard case .progressRing = body[5].node else { return XCTFail("progress ring") }
    guard case let .card(stats) = body[6].node else { return XCTFail("card") }
    XCTAssertEqual(hint(stats[0].node), "value")
    guard case let .row(rowBody, _, _, _) = stats[1].node else { return XCTFail("row") }
    XCTAssertNil(hint(rowBody[0].node))
    guard case let .card(unkeyed) = body[7].node else { return XCTFail("card") }
    XCTAssertNil(hint(unkeyed[0].node))
    guard case let .text(dimmed, _, _, animate) = dimmedNode(body[1].node, hint: "placeholder") else {
      return XCTFail("text")
    }
    XCTAssertEqual([dimmed, animate], ["--", "value"])
  }

  private struct MotionCase: Decodable {
    let name: String
    let previousDepth: Int?
    let depth: Int
    let echo: Bool
    let dimmed: Bool
    let wasDimmed: Bool
    let reduceMotion: Bool
    let payloadMoves: Bool
    let moves: Bool
  }

  /// When a change is drawn with motion (WearAnimationGate), from the shared table.
  func testMotionFollowsTheSharedTable() throws {
    let cases = try JSONDecoder().decode([MotionCase].self, from: Data(RenderTreeCases.motionGates.utf8))
    XCTAssertGreaterThanOrEqual(cases.count, 10)
    for entry in cases {
      let moves = WearAnimationGate.payloadMoves(
        previousDepth: entry.previousDepth, depth: entry.depth, echo: entry.echo)
      XCTAssertEqual(moves, entry.payloadMoves, entry.name)
      XCTAssertEqual(
        WearAnimationGate.allows(
          payloadMoves: moves, dimmed: entry.dimmed, wasDimmed: entry.wasDimmed,
          reduceMotion: entry.reduceMotion),
        entry.moves, entry.name)
    }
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

  func testParsesAStackWithItsTokensAndWhatItCannotHold() throws {
    let body = try decode(RenderTreeCases.stackNodes).screen.body
    XCTAssertEqual(identified(body).map { $0.identity }, ["k:group", "i:1"])
    guard case let .stack(children, gap, align) = body[0].node else { return XCTFail("stack") }
    XCTAssertEqual(gap, "small")
    XCTAssertEqual(align, "start")
    XCTAssertEqual(
      identified(children).map { $0.identity }, ["i:0", "i:1", "k:b", "i:3", "i:4", "i:5", "i:6"])
    // A child the stack cannot hold is drawn as unsupported, under its identity.
    let drawn = layoutChildren("stack", identified(children))
    XCTAssertEqual(
      drawn.map { $0.node.typeName },
      ["text", "chip", "chip", "button", "card in stack", "stack in stack", "list in stack"])
    XCTAssertEqual(drawn.map { $0.identity }, identified(children).map { $0.identity })
    // A container without rules draws every child as it is.
    XCTAssertEqual(layoutChildren("card", identified(children)).map { $0.node.typeName }[4], "card")
    // The primary action inside a stack is found.
    XCTAssertEqual(primaryAction(in: body), "h3")
    guard case let .stack(plain, plainGap, plainAlign) = body[1].node else {
      return XCTFail("plain stack")
    }
    XCTAssertEqual(plain.count, 1)
    XCTAssertNil(plainGap)
    XCTAssertNil(plainAlign)
  }

  func testParsesRowsAndWhatTheyCannotHold() throws {
    let body = try decode(RenderTreeCases.rowNodes).screen.body
    XCTAssertEqual(identified(body).map { $0.identity }, ["k:controls", "i:1", "i:2", "i:3", "i:4"])
    guard case let .row(controls, gap, align, arrange) = body[0].node else { return XCTFail("row") }
    XCTAssertEqual(gap, "large")
    XCTAssertEqual(align, "top")
    XCTAssertEqual(arrange, "start")
    XCTAssertEqual(identified(controls).map { $0.identity }, ["k:pause", "i:1", "k:end"])
    guard case let .button(_, onTap, role, icon, _, iconOnly) = controls[2].node else {
      return XCTFail("button")
    }
    XCTAssertEqual(onTap, "k:controls/end#onTap")
    XCTAssertEqual(role, "destructive")
    XCTAssertEqual(icon, "stop")
    XCTAssertTrue(iconOnly)
    XCTAssertTrue(isGlyphButton(controls[0].node))
    // The primary action inside a row is found.
    XCTAssertEqual(primaryAction(in: body), "k:controls/end#onTap")
    let drawn = { (index: Int) -> [String] in
      guard case let .row(children, _, _, _) = body[index].node else { return [] }
      return layoutChildren("row", identified(children)).map { $0.node.typeName }
    }
    XCTAssertEqual(drawn(0), ["button", "spacer", "button"])
    XCTAssertEqual(drawn(1), ["metric", "toggle in row", "image in row"])
    // After its third node besides spacers, one placeholder stands for the rest.
    XCTAssertEqual(drawn(2), ["text", "spacer", "text", "text", "2 more nodes in row"])
    // Three buttons when one shows its label: the third is refused.
    XCTAssertEqual(drawn(3), ["button", "button", "button in row"])
    XCTAssertEqual(drawn(4), ["stack", "image"])
    guard case let .row(last, nil, nil, nil) = body[4].node,
      case let .stack(inner, _, _) = last[0].node
    else { return XCTFail("stack in a row") }
    XCTAssertEqual(
      layoutChildren("stack", identified(inner), inRow: true).map { $0.node.typeName },
      ["text", "button in stack", "image"])
  }

  func testParsesTheLayoutScreens() throws {
    let payload = try decode(RenderTreeCases.layoutScreens)
    let body = payload.screen.body
    XCTAssertEqual(
      body.map { $0.node.typeName },
      ["row", "progressRing", "row", "stack", "row", "row", "row", "card"])
    XCTAssertEqual(
      identified(body).map { $0.identity },
      ["i:0", "i:1", "k:controls", "i:3", "k:transport", "i:5", "i:6", "i:7"])
    XCTAssertEqual(primaryAction(in: body), "k:transport/play#onTap")
    for entry in body {
      if case let .row(children, _, _, _) = entry.node {
        XCTAssertEqual(
          layoutChildren("row", identified(children)).map { $0.node.typeName },
          children.map { $0.node.typeName })
      }
    }
    guard case let .card(cardBody) = body[7].node, case let .row(status, gap, _, arrange) = cardBody[0].node
    else { return XCTFail("row in a card") }
    XCTAssertEqual(gap, "small")
    XCTAssertEqual(arrange, "start")
    XCTAssertEqual(status.map { $0.node.typeName }, ["icon", "text", "spacer", "text"])
  }

  func testParsesPickerForms() throws {
    let body = try decode(RenderTreeCases.pickerForms).screen.body
    XCTAssertEqual(
      identified(body).map { $0.identity }, ["k:sport", "k:minutes", "i:2", "i:3", "k:level", "i:5"])
    guard case let .picker(label, options, lower, upper, step, minDigits, unit, value, onChange) = body[0].node
    else { return XCTFail("options form") }
    XCTAssertEqual(label, "Sport")
    XCTAssertEqual(options?.map { $0.id }, ["run", "swim", "row"])
    XCTAssertEqual(options?.map { $0.label }, ["Run", "Swim", "Row"])
    XCTAssertNil(lower)
    XCTAssertNil(upper)
    XCTAssertNil(step)
    XCTAssertNil(minDigits)
    XCTAssertNil(unit)
    XCTAssertEqual(value, "swim")
    XCTAssertEqual(onChange, "k:sport#onChange")
    guard case let .picker(_, none, low, high, _, digits, minuteUnit, minutes, _) = body[1].node else {
      return XCTFail("range form")
    }
    XCTAssertNil(none)
    XCTAssertEqual(low, 0)
    XCTAssertEqual(high, 59)
    XCTAssertEqual(digits, 2)
    XCTAssertEqual(minuteUnit, "min")
    XCTAssertEqual(minutes, "5")
    guard case let .picker(_, _, _, _, weightStep, _, _, _, _) = body[2].node else {
      return XCTFail("decimal step")
    }
    XCTAssertEqual(weightStep, 0.5)
    // A value that is not an option is found nowhere; the wheel shows the first one.
    guard case let .picker(_, lap, _, _, _, _, _, gone, _) = body[3].node else {
      return XCTFail("value that is not an option")
    }
    XCTAssertNil(
      PickerColumn(options: lap, min: nil, max: nil, step: nil, minDigits: nil, unit: nil).index(of: gone))
    // Inside a card a picker keeps its key path.
    guard case let .card(level) = body[4].node,
      case let .picker(_, _, _, _, _, _, _, _, levelChange) = level[0].node
    else { return XCTFail("picker in a card") }
    XCTAssertEqual(identified(level).map { $0.identity }, ["k:value"])
    XCTAssertEqual(levelChange, "k:level/value#onChange")
    // A row cannot hold a picker.
    guard case let .row(children, _, _, _) = body[5].node else { return XCTFail("row") }
    XCTAssertEqual(layoutChildren("row", identified(children)).map { $0.node.typeName }, ["picker in row"])
  }

  func testParsesPickerGroups() throws {
    let body = try decode(RenderTreeCases.pickerGroups).screen.body
    guard case let .pickerGroup(label, separator, time) = body[0].node else {
      return XCTFail("picker group")
    }
    XCTAssertEqual(label, "Duration")
    XCTAssertEqual(separator, ":")
    XCTAssertEqual(identified(time).map { $0.identity }, ["k:h", "k:m", "k:s"])
    guard case let .picker(_, _, _, _, _, _, _, _, onChange) = time[1].node else {
      return XCTFail("picker in a group")
    }
    XCTAssertEqual(onChange, "k:time/m#onChange")
    guard case let .pickerGroup(_, none, pace) = body[1].node else { return XCTFail("pace") }
    XCTAssertNil(none)
    XCTAssertEqual(
      layoutChildren("pickerGroup", identified(pace)).map { $0.node.typeName },
      ["text in pickerGroup", "picker", "picker", "2 more nodes in pickerGroup"])
    guard case let .pickerGroup(_, _, empty) = body[2].node else { return XCTFail("empty group") }
    XCTAssertTrue(empty.isEmpty)
  }

  /// The table is read with JSONSerialization: its lists pair an index with a text.
  func testPickerColumnsFollowTheSharedTable() throws {
    let table = try XCTUnwrap(
      try JSONSerialization.jsonObject(with: Data(RenderTreeCases.pickerColumns.utf8)) as? [[String: Any]])
    XCTAssertGreaterThan(table.count, 5)
    for entry in table {
      let name = entry["name"] as? String ?? ""
      let picker = try JSONSerialization.data(withJSONObject: entry["picker"] ?? [:])
      guard case let .picker(_, options, lower, upper, step, minDigits, unit, _, _) =
        try JSONDecoder().decode(BodyNode.self, from: picker)
      else { return XCTFail(name) }
      let column = PickerColumn(
        options: options, min: lower, max: upper, step: step, minDigits: minDigits, unit: unit)
      let rows = { (key: String) -> [[Any]] in entry[key] as? [[Any]] ?? [] }
      XCTAssertEqual(column.count, entry["count"] as? Int, name)
      for pair in rows("texts") { XCTAssertEqual(column.text(at: pair[0] as! Int), pair[1] as? String, name) }
      for pair in rows("values") { XCTAssertEqual(column.value(at: pair[0] as! Int), pair[1] as? String, name) }
      for pair in rows("indexOf") { XCTAssertEqual(column.index(of: pair[0] as! String), pair[1] as? Int, name) }
      for triple in rows("sends") {
        XCTAssertEqual(
          column.sends(resting: triple[0] as! Int, payload: triple[1] as! String), triple[2] as? String, name)
      }
    }
  }

  private struct InputTextCase: Decodable {
    let name: String
    let text: String
    let maxLength: Int?
    let sends: String
  }

  private struct RowPlanCase: Decodable {
    struct Child: Decodable {
      let width: Double?
      let spacer: Bool?
    }
    let name: String
    let width: Double
    let gap: Double
    let arrange: String
    let children: [Child]
    let slots: [[Double]]?
  }

  func testRowPlanFollowsTheSharedTable() throws {
    let cases = try JSONDecoder().decode([RowPlanCase].self, from: Data(RenderTreeCases.rowPlans.utf8))
    XCTAssertGreaterThan(cases.count, 10)
    for entry in cases {
      let plan = rowPlan(
        width: entry.width, gap: entry.gap, arrange: entry.arrange,
        children: entry.children.map { RowChild(width: $0.width ?? 0, spacer: $0.spacer ?? false) })
      XCTAssertEqual(
        plan?.map { [$0.x, $0.width] }, entry.slots, entry.name)
    }
    XCTAssertEqual(
      rowPlan(width: 100, gap: 4, arrange: nil, children: [RowChild(width: 30, spacer: false)]),
      [RowSlot(x: 0, width: 100)])
  }

  private struct ParagraphAlignCase: Decodable {
    let name: String
    let text: String
    let direction: String?
    let align: String
    let layout: String
    let lines: Int
    let side: String
  }

  func testParagraphAlignFollowsTheSharedTable() throws {
    let cases = try JSONDecoder().decode(
      [ParagraphAlignCase].self, from: Data(RenderTreeCases.paragraphAligns.utf8))
    XCTAssertGreaterThan(cases.count, 10)
    for entry in cases {
      let own = ownDirection(entry.text)
      XCTAssertEqual(own, entry.direction, entry.name)
      XCTAssertEqual(
        lineAlign(align: entry.align, layout: entry.layout, own: own, lines: entry.lines), entry.side,
        entry.name)
    }
    XCTAssertEqual(paragraphLines, 3)
  }

  /// The Kotlin parser returns null here; the Swift decoder throws, and the
  /// shell answers the render call with "invalid render payload".
  func testMalformedJsonThrows() {
    XCTAssertThrowsError(try decode(RenderTreeCases.notJson))
    XCTAssertThrowsError(try decode(RenderTreeCases.emptyObject))
  }
}
