import Foundation
import Testing

/// The render model between the runtime and the view: the stack it mirrors,
/// the back actions of a user pop, the order in which the script hears the
/// display and the phase, and the mismatch screen. The runtime is the stand-in
/// of WearRuntimeStandIn.swift. `swift test` builds with DEBUG, so these are
/// the development build's branches.
@Suite(.serialized)
struct RenderModelTests {
  /// A payload of the shell's schema at `depth`, titled `title`.
  private func payload(_ title: String, depth: Int, renderId: Int = 1) throws -> RenderPayload {
    let json = #"""
      {"version": \#(WearGenerated.schemaVersion), "canGoBack": \#(depth > 0), "renderId": \#(renderId),
       "depth": \#(depth), "screen": {"title": "\#(title)", "body": []}}
      """#
    return try RenderPayload.decode(from: Data(json.utf8))
  }

  /// A model with its runtime started, and that runtime.
  private func started() throws -> (RenderModel, WearRuntime) {
    let model = RenderModel()
    model.startRuntimeIfNeeded()
    return (model, try #require(WearRuntime.last))
  }

  @Test func rendersFillTheStackAndThePathWithoutSendingAnAction() throws {
    let (model, runtime) = try started()
    model.apply(try payload("root", depth: 0))
    model.apply(try payload("detail", depth: 1))
    model.apply(try payload("deeper", depth: 2))
    #expect(model.payload?.screen.title == "deeper")
    #expect(model.levels.map { $0.screen.title } == ["root", "detail", "deeper"])
    #expect(model.path == [1, 2])
    #expect(model.isTopLevel(2))
    #expect(!model.isTopLevel(1))
    // A render at a lower depth is a pop the script made: the path follows it.
    model.apply(try payload("root again", depth: 0))
    #expect(model.path == [])
    #expect(model.levels.map { $0.screen.title } == ["root again"])
    #expect(runtime.calls.filter { $0.hasPrefix("action") } == [])
  }

  /// A render moves (`moves`) when it redraws the screen drawn before it, at
  /// the same depth; the first render, a push, a pop, a reload and the render
  /// after an action that carries a control's value draw at once.
  @Test func aRenderMovesOnlyWhenItRedrawsTheSameScreenWithoutAControlsChange() throws {
    let (model, _) = try started()
    model.apply(try payload("root", depth: 0))
    #expect(!model.moves)
    model.apply(try payload("root", depth: 0, renderId: 2))
    #expect(model.moves)
    model.apply(try payload("detail", depth: 1, renderId: 3))
    #expect(!model.moves)
    model.apply(try payload("detail", depth: 1, renderId: 4))
    #expect(model.moves)
    model.userSetPath([])
    model.apply(try payload("root", depth: 0, renderId: 5))
    #expect(!model.moves)
    // A control's value, then a tap without one.
    model.send(handlerId: "k:volume#onChange", value: "4", renderId: 5)
    model.apply(try payload("root", depth: 0, renderId: 6))
    #expect(!model.moves)
    model.send(handlerId: "k:start#onTap", renderId: 6)
    model.apply(try payload("root", depth: 0, renderId: 7))
    #expect(model.moves)
    // A chip's tap is a control's change.
    model.send(handlerId: "k:chip#onTap", renderId: 7, echoes: true)
    model.apply(try payload("root", depth: 0, renderId: 8))
    #expect(!model.moves)
    model.apply(try payload("root", depth: 0, renderId: 9))
    #expect(model.moves)
    // A reload starts again: its first render draws at once.
    model.send(handlerId: "k:volume#onChange", value: "5", renderId: 9)
    model.resetForReload()
    model.apply(try payload("root", depth: 0, renderId: 1))
    #expect(!model.moves)
    model.apply(try payload("root", depth: 0, renderId: 2))
    #expect(model.moves)
  }

  @Test func aUserPopSendsOneBackPerLevelAndSkipsTheRendersOfTheLevelsItLeft() throws {
    let (model, runtime) = try started()
    model.apply(try payload("root", depth: 0))
    model.apply(try payload("detail", depth: 1))
    model.apply(try payload("deeper", depth: 2))
    model.userSetPath([])
    #expect(model.path == [])
    #expect(model.levels.map { $0.screen.title } == ["root"])
    #expect(runtime.calls == ["action __back - -", "action __back - -"])
    // The script answers the first back with a render of level 1, which the
    // view has already left: it is not drawn.
    model.apply(try payload("detail after the first back", depth: 1))
    #expect(model.path == [])
    #expect(model.payload?.screen.title == "deeper")
    // The render of the second back is drawn.
    model.apply(try payload("root after the second back", depth: 0))
    #expect(model.payload?.screen.title == "root after the second back")
    #expect(model.path == [])
    // Nothing is pending any more: a push is drawn at once.
    model.apply(try payload("pushed", depth: 1))
    #expect(model.path == [1])
  }

  @Test func aLongerOrEqualPathFromTheViewSendsNothing() throws {
    let (model, runtime) = try started()
    model.apply(try payload("root", depth: 0))
    model.userSetPath([])
    model.userSetPath([1])
    #expect(model.path == [1])
    #expect(runtime.calls == [])
  }

  @Test func seededLevelsAreKeptForTheRenderThatFollows() throws {
    let model = RenderModel()
    model.seed([try payload("root", depth: 0), try payload("detail", depth: 1)])
    #expect(model.payload == nil)
    #expect(model.path == [])
    model.apply(try payload("deeper", depth: 2))
    #expect(model.levels.map { $0.screen.title } == ["root", "detail", "deeper"])
    #expect(model.path == [1, 2])
  }

  @Test func aPayloadOfAnotherSchemaIsAMismatchAndNothingIsDrawnAfterIt() throws {
    let model = RenderModel()
    model.apply(try payload("root", depth: 0))
    let newer = try RenderPayload.decode(
      from: Data(#"{"version": \#(WearGenerated.schemaVersion + 1), "screen": "reshaped"}"#.utf8))
    model.apply(newer)
    #expect(model.incompatibleProtocol == "schema")
    #expect(
      model.mismatchText
        == WearMismatch.debugText(
          protocolName: "schema", script: String(WearGenerated.schemaVersion + 1),
          shell: String(WearGenerated.schemaVersion)))
    #expect(model.payload?.screen.title == "root")
    model.apply(try payload("later", depth: 1))
    #expect(model.payload?.screen.title == "root")
    #expect(model.path == [])
  }

  @Test func theFirstMismatchIsKept() throws {
    let model = RenderModel()
    #expect(model.incompatibleProtocol == nil)
    #expect(model.mismatchText == WearMismatch.releaseText)
    model.recordIncompatible("bridge", message: "bridge message")
    model.apply(try RenderPayload.decode(from: Data(#"{"version": 0, "screen": "reshaped"}"#.utf8)))
    model.recordIncompatible("schema", message: "schema message")
    #expect(model.incompatibleProtocol == "bridge")
    #expect(model.mismatchText == "bridge message")
  }

  @Test func aReloadForgetsTheStackAndTheMismatch() throws {
    let (model, _) = try started()
    model.apply(try payload("root", depth: 0))
    model.apply(try payload("detail", depth: 1))
    model.recordIncompatible("bridge", message: "bridge message")
    model.resetForReload()
    #expect(model.payload == nil)
    #expect(model.levels.isEmpty)
    #expect(model.path == [])
    #expect(model.incompatibleProtocol == nil)
    #expect(model.mismatchText == WearMismatch.releaseText)
    model.showReloadFailure()
    #expect(model.payload?.screen.title == "Reload failed")
    #expect(model.payload?.depth == 0)
  }

  @Test func theScriptHearsTheDisplayBeforeThePhaseAndADimmedScreenIsNeverActive() throws {
    let (model, runtime) = try started()
    #expect(WearGenerated.alwaysOn)
    let steps: [(String, Bool, String)] = [
      ("active", false, "minute"),
      ("active", true, "minute"),
      // A workout keeps the app in the background while dimmed: drawn each second.
      ("background", true, "second"),
      ("inactive", true, "minute"),
      ("active", false, "minute"),
    ]
    for (phase, dimmed, updates) in steps {
      model.report(WearScreenState(phase: phase, dimmed: dimmed))
      #expect(model.dimmedUpdates == updates)
    }
    #expect(
      runtime.calls == [
        "phase active",
        #"display {"state":"dimmed","updates":"minute","burnIn":false,"lowBit":false}"#,
        "phase inactive",
        #"display {"state":"dimmed","updates":"second","burnIn":false,"lowBit":false}"#,
        "phase background",
        #"display {"state":"dimmed","updates":"minute","burnIn":false,"lowBit":false}"#,
        "phase inactive",
        #"display {"state":"on"}"#,
        "phase active",
      ])
  }

  @Test func theDimmedScheduleFollowsTheModel() throws {
    let (model, _) = try started()
    let start = Date(timeIntervalSinceReferenceDate: 600 + 42.5)
    func firstDates() -> [TimeInterval] {
      Array(WearDisplay.dates(from: start, updates: model.dimmedUpdates).prefix(2))
        .map { $0.timeIntervalSinceReferenceDate }
    }
    model.report(WearScreenState(phase: "inactive", dimmed: true))
    #expect(firstDates() == [600, 660])
    model.report(WearScreenState(phase: "background", dimmed: true))
    #expect(firstDates() == [642.5, 643.5])
    model.report(WearScreenState(phase: "active", dimmed: false))
    #expect(firstDates() == [600, 660])
  }

  @Test func whatWasReportedBeforeTheRuntimeIsToldWhenItStarts() throws {
    let model = RenderModel()
    model.report(WearScreenState(phase: "inactive", dimmed: true))
    model.startRuntimeIfNeeded()
    let runtime = try #require(WearRuntime.last)
    #expect(
      runtime.calls == [
        #"display {"state":"dimmed","updates":"minute","burnIn":false,"lowBit":false}"#,
        "phase inactive",
      ])
    // A second start keeps the runtime.
    model.startRuntimeIfNeeded()
    #expect(WearRuntime.last === runtime)
  }

  @Test func theDevelopmentChannelDimsTheScreenAndGivesItBack() throws {
    let (model, runtime) = try started()
    model.report(WearScreenState(phase: "active", dimmed: false))
    model.forceDimmed(true)
    #expect(model.forcedDimmed)
    // A report while forced keeps the screen dimmed.
    model.report(WearScreenState(phase: "active", dimmed: false))
    model.forceDimmed(true)
    model.forceDimmed(false)
    #expect(!model.forcedDimmed)
    #expect(
      runtime.calls == [
        "phase active",
        #"display {"state":"dimmed","updates":"minute","burnIn":false,"lowBit":false}"#,
        "phase inactive",
        #"display {"state":"on"}"#,
        "phase active",
      ])
  }

  @Test func anActionCarriesItsValueAndTheRenderItWasTappedIn() throws {
    let (model, runtime) = try started()
    model.send(handlerId: "h1", value: "run", renderId: 7)
    model.send(handlerId: "h2")
    #expect(runtime.calls == ["action h1 run 7", "action h2 - -"])
  }
}
