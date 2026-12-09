import XCTest

/// The hands and eyes of the watchOS simulator check (`e2e/simulator/watchos.mjs`).
///
/// One long test that serves commands from a folder until it is told to stop,
/// so the check, a Node script, can read and drive an app on the simulator
/// without a test run per question. The folder is named by the environment
/// variable `WEAR_AGENT_DIR` (the check passes it as
/// `TEST_RUNNER_WEAR_AGENT_DIR`):
///
///     in/<n>.json    a command, `{"op": "...", ...}`; the check writes the
///                    file under another name and renames it
///     out/<n>.json   its answer, `{"ok": true, ...}` or `{"ok": false, "error": "..."}`
///     ready          written when the test serves commands
///
/// The test never installs or launches the app itself: another process
/// (`wear run`, `wear dev`, `simctl`) does, and the test reaches the app that is
/// running by its bundle id, as the user's own finger would.
final class SimulatorAgentUITests: XCTestCase {

  private var app: XCUIApplication?
  private var targetId = ""
  /// What XCTest recorded as failed while the current command ran. XCTest
  /// records a failed query or event and goes on, so a command would otherwise
  /// answer "ok" for a tap that never reached the app.
  private var issues: [String] = []

  override func setUp() {
    super.setUp()
    continueAfterFailure = true
  }

  func testServeCommands() throws {
    let environment = ProcessInfo.processInfo.environment
    let path = try XCTUnwrap(environment["WEAR_AGENT_DIR"], "WEAR_AGENT_DIR is not set")
    let folder = URL(fileURLWithPath: path, isDirectory: true)
    let inbox = folder.appendingPathComponent("in", isDirectory: true)
    let outbox = folder.appendingPathComponent("out", isDirectory: true)
    let files = FileManager.default
    try files.createDirectory(at: inbox, withIntermediateDirectories: true)
    try files.createDirectory(at: outbox, withIntermediateDirectories: true)
    try Data().write(to: folder.appendingPathComponent("ready"))

    var stopped = false
    // A check that was interrupted leaves the test running; it ends by itself
    // after this long without a command.
    var idleSince = Date()
    while !stopped && Date().timeIntervalSince(idleSince) < 1800 {
      let names = ((try? files.contentsOfDirectory(atPath: inbox.path)) ?? [])
        .filter { $0.hasSuffix(".json") }
        .sorted()
      if names.isEmpty {
        // The wait runs the main run loop. XCTest receives the app's state
        // changes there (a process that ended, a launch that another process
        // made), and the system's requests to the test's own scene: a thread
        // that sleeps gets none of them, so the test keeps reporting a process
        // that ended, and the system ends the test when it does not answer.
        RunLoop.current.run(until: Date(timeIntervalSinceNow: 0.08))
        continue
      }
      idleSince = Date()
      for name in names {
        let file = inbox.appendingPathComponent(name)
        let data = try? Data(contentsOf: file)
        try? files.removeItem(at: file)
        var answer: [String: Any]
        if let data = data, let command = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] {
          if command["op"] as? String == "stop" {
            stopped = true
          }
          issues = []
          let began = Date()
          answer = serve(command)
          // How long XCTest held the command: before and after an event it
          // waits for the app to idle.
          answer["ms"] = Int(Date().timeIntervalSince(began) * 1000)
          if !issues.isEmpty {
            answer["issues"] = issues
          }
        } else {
          answer = ["ok": false, "error": "a command that is not JSON"]
        }
        if let body = try? JSONSerialization.data(withJSONObject: answer) {
          let temporary = outbox.appendingPathComponent(name + ".partial")
          try? body.write(to: temporary)
          let target = outbox.appendingPathComponent(name)
          try? files.removeItem(at: target)
          try? files.moveItem(at: temporary, to: target)
        }
      }
    }
  }

  // MARK: - commands

  private func serve(_ command: [String: Any]) -> [String: Any] {
    let op = command["op"] as? String ?? ""
    switch op {
    case "ping", "stop":
      return ["ok": true]
    case "target":
      guard let id = command["bundleId"] as? String else { return fail("target needs a bundleId") }
      // The same app keeps its object across launches that another process
      // makes. A new object is made on request, while the app is not running,
      // so that the launch that follows starts from an object that holds no
      // process.
      if id != targetId || command["fresh"] as? Bool == true {
        app = XCUIApplication(bundleIdentifier: id)
        targetId = id
      }
      return ["ok": true]
    case "state":
      return withApp { app in ["ok": true, "state": describe(app.state)] }
    case "activate":
      return withApp { app in
        // A launch that fails ends the whole test; the check serves the test again.
        app.activate()
        return ["ok": true, "state": describe(app.state)]
      }
    case "terminate":
      return withApp { app in
        app.terminate()
        return ["ok": true, "state": describe(app.state)]
      }
    case "home":
      XCUIDevice.shared.press(.home)
      return ["ok": true]
    case "tree":
      return withApp { app in
        guard app.state == .runningForeground else {
          return ["ok": true, "state": describe(app.state), "elements": []]
        }
        do {
          let root = try app.snapshot()
          var elements: [[String: Any]] = []
          flatten(root, into: &elements)
          let frame = app.frame
          return [
            "ok": true, "state": describe(app.state), "elements": elements,
            "screen": [frame.minX, frame.minY, frame.width, frame.height],
          ]
        } catch {
          return fail("no snapshot: \(error)")
        }
      }
    case "tap":
      guard let x = number(command["x"]), let y = number(command["y"]) else {
        return fail("tap needs x and y")
      }
      return withApp { app in
        origin(app).withOffset(CGVector(dx: x, dy: y)).tap()
        return ["ok": true]
      }
    case "drag":
      guard let x = number(command["x"]), let y = number(command["y"]),
        let dx = number(command["dx"]), let dy = number(command["dy"])
      else { return fail("drag needs x, y, dx and dy") }
      return withApp { app in
        let start = origin(app).withOffset(CGVector(dx: x, dy: y))
        // A slow, short drag scrolls a list a little; a fling goes past most of the
        // screen, and an edge swipe is a fast one.
        let fast = command["velocity"] as? String == "fast"
        start.press(
          forDuration: 0.05, thenDragTo: start.withOffset(CGVector(dx: dx, dy: dy)),
          withVelocity: fast ? .fast : .slow, thenHoldForDuration: fast ? 0 : 0.3)
        return ["ok": true]
      }
    case "swipe":
      // A swipe on the app element, which XCTest starts from the element's
      // centre: another gesture than the drag at a point, for a drag that did
      // not move the list.
      guard let direction = command["direction"] as? String else { return fail("swipe needs a direction") }
      return withApp { app in
        switch direction {
        case "up": app.swipeUp(velocity: .slow)
        case "down": app.swipeDown(velocity: .slow)
        default: return fail("swipe direction \(direction) is not up or down")
        }
        return ["ok": true]
      }
    case "crown":
      // A turn of the Digital Crown, in parts of a full turn: the scroll input
      // of watchOS that does not depend on where a touch lands.
      guard let delta = number(command["delta"]) else { return fail("crown needs a delta") }
      XCUIDevice.shared.rotateDigitalCrown(delta: delta, velocity: XCUIGestureVelocity(rawValue: 1.0))
      return ["ok": true]
    case "screenshot":
      guard let path = command["path"] as? String else { return fail("screenshot needs a path") }
      let png = XCUIScreen.main.screenshot().pngRepresentation
      do {
        try png.write(to: URL(fileURLWithPath: path))
        return ["ok": true]
      } catch {
        return fail("could not write the screenshot: \(error)")
      }
    default:
      return fail("unknown op \(op)")
    }
  }

  override func record(_ issue: XCTIssue) {
    issues.append(issue.compactDescription)
    super.record(issue)
  }

  private func fail(_ message: String) -> [String: Any] {
    ["ok": false, "error": message]
  }

  private func number(_ value: Any?) -> CGFloat? {
    (value as? NSNumber).map { CGFloat($0.doubleValue) }
  }

  private func withApp(_ body: (XCUIApplication) -> [String: Any]) -> [String: Any] {
    guard let app = app else { return fail("no target: send {\"op\": \"target\", \"bundleId\": ...} first") }
    return body(app)
  }

  /// The top left corner of the screen: the origin of the coordinates in the tree.
  private func origin(_ app: XCUIApplication) -> XCUICoordinate {
    app.coordinate(withNormalizedOffset: CGVector(dx: 0, dy: 0))
  }

  private func describe(_ state: XCUIApplication.State) -> String {
    switch state {
    case .runningForeground: return "foreground"
    case .runningBackground: return "background"
    case .runningBackgroundSuspended: return "suspended"
    case .notRunning: return "notRunning"
    default: return "unknown"
    }
  }

  private func flatten(_ node: XCUIElementSnapshot, into elements: inout [[String: Any]]) {
    let frame = node.frame
    elements.append([
      "type": node.elementType.rawValue,
      "label": node.label,
      "id": node.identifier,
      "value": node.value.map { String(describing: $0) } ?? "",
      "frame": [frame.minX, frame.minY, frame.width, frame.height],
      "enabled": node.isEnabled,
    ])
    for child in node.children {
      flatten(child, into: &elements)
    }
  }
}
