import Foundation

/// What the app's view reports: the scene phase and whether the screen is
/// dimmed (isLuminanceReduced), read in one place so the script hears them in order.
struct WearScreenState: Equatable {
  let phase: String
  let dimmed: Bool
}

/// Observable state driving the SwiftUI renderer, updated by WearRuntime.
final class RenderModel: ObservableObject {
  @Published var payload: RenderPayload?
  /// The last payload received for each stack depth (index = depth).
  @Published private(set) var levels: [RenderPayload] = []
  /// Stack levels 1...depth, mirrored by the NavigationStack path.
  @Published private(set) var path: [Int] = []
  /// Whether the payload drawn now may draw its changes with motion
  /// (WearAnimationGate.payloadMoves), set before each payload is published.
  @Published private(set) var moves = false
  /// An action carrying a control's value was sent after the payload drawn now.
  private var echoPending = false
  /// Back actions sent for user pops whose renders have not arrived yet.
  private var pendingBacks = 0
  private var runtime: WearRuntime?
  /// The row at the top of each level's list. Not published: see WearScrollTracker.
  let scroll = WearScrollTracker()
  /// The last phase reported before the runtime existed, or since.
  private var phase: String?
  /// Whether the script was told last that the screen is dimmed.
  private var displayDimmed = false
  /// The last state the app's view reported.
  private var screen: WearScreenState?
  /// Development builds only: the development channel dims the screen as the
  /// always-on display does (the renderer reads the reduced luminance and
  /// redacts private content), for tools and tests that cannot lower a wrist.
  @Published private(set) var forcedDimmed = false
  /// The timeline view's schedule: while dimmed, how often the screen is
  /// drawn as the script was told ("minute" or "second", WearDisplay.updates);
  /// "minute" while the screen is on.
  @Published private(set) var dimmedUpdates = "minute"

  /// Takes the payloads of the screens below the top one, ahead of the first
  /// render of a restored stack. They fill the level cache and change nothing
  /// on screen: the render that follows shows the top screen with the whole
  /// path at once, so back goes to the screen below without animating through it.
  func seed(_ payloads: [RenderPayload]) {
    levels = payloads
  }

  /// Whether a level is the one on screen (not covered by a pushed screen).
  /// Read in event handlers, never in a view body.
  func isTopLevel(_ level: Int) -> Bool {
    level == path.count
  }

  /// Takes an incoming payload (main thread). Never sends an action: programmatic
  /// path changes must not echo back to JS as a user pop.
  /// A payload of another schema version is not drawn: it is recorded as a
  /// schema mismatch, and nothing is drawn after a mismatch.
  func apply(_ incoming: RenderPayload) {
    guard incompatibleProtocol == nil else { return }
    guard incoming.matchesSchema else {
      recordIncompatible(
        "schema",
        message: WearMismatch.debugText(
          protocolName: "schema", script: String(incoming.version),
          shell: String(WearGenerated.schemaVersion)))
      return
    }
    let depth = incoming.level
    if pendingBacks > 0 {
      if depth > path.count {
        // A render from before an earlier pop in a multi-level pop; the view
        // already left that level.
        pendingBacks -= 1
        return
      }
      pendingBacks = 0
    }
    // Marked before the publish: an observer of `payload` may send an action,
    // which belongs to the next render.
    WearPerf.renderApplied()
    moves = WearAnimationGate.payloadMoves(
      previousDepth: payload?.level, depth: depth, echo: echoPending)
    echoPending = false
    payload = incoming
    scroll.forget(levelsAbove: depth)
    levels = RenderPayload.cacheLevels(levels, incoming)
    let target = depth > 0 ? Array(1...depth) : []
    if path != target { path = target }
  }

  /// The user shortened the path (back button or edge swipe): update the
  /// mirror immediately and tell JS to pop once per level.
  func userSetPath(_ newPath: [Int]) {
    guard newPath != path else { return }
    guard newPath.count < path.count else {
      path = newPath
      return
    }
    let popped = path.count - newPath.count
    path = newPath
    scroll.forget(levelsAbove: newPath.count)
    levels = Array(levels.prefix(newPath.count + 1))
    pendingBacks = popped
    for _ in 0..<popped { send(handlerId: "__back") }
  }

  func startRuntimeIfNeeded() {
    if runtime == nil {
      runtime = WearRuntime(model: self)
      // The display state first, as report(_:) sends it.
      if displayDimmed, let phase = phase {
        runtime?.reportDisplay(WearDisplay.event(dimmed: true, updates: WearDisplay.updates(phase: phase)))
      }
      if let phase = phase { runtime?.reportPhase(phase) }
    }
  }

  /// The app's view reports its phase ("active", "inactive" or "background")
  /// and whether the screen is dimmed, each time either changes. Within one
  /// report the script hears a change of the display state first, then a
  /// change of the phase: dimmed, then inactive (or background for an app
  /// with a workout or an audio session); on, then active. A dimmed screen is
  /// never "active" (WearDisplay.phase). A report of the phase alone followed
  /// by one of the reduced luminance gives inactive (onPause), then the
  /// display event (onDim). While dimmed, a change of how often the screen is drawn
  /// (a move between inactive and background) is told as a new display event.
  func report(_ state: WearScreenState) {
    screen = state
    let dimmed = forcedDimmed || (WearGenerated.alwaysOn && state.dimmed)
    let next = forcedDimmed ? "inactive" : WearDisplay.phase(scene: state.phase, dimmed: dimmed)
    let updates = WearDisplay.updates(phase: next)
    let changed = dimmed != displayDimmed || (dimmed && updates != dimmedUpdates)
    let schedule = dimmed ? updates : "minute"
    if schedule != dimmedUpdates { dimmedUpdates = schedule }
    if changed {
      displayDimmed = dimmed
      runtime?.reportDisplay(WearDisplay.event(dimmed: dimmed, updates: updates))
    }
    if next != phase { reportPhase(next) }
  }

  /// The app's phase changed: "active", "inactive" or "background".
  func reportPhase(_ phase: String) {
    WearPerf.phase(phase)
    self.phase = phase
    runtime?.reportPhase(phase)
  }

#if DEBUG
  /// Development builds only: the development channel's display instruction.
  /// Dimmed, the renderer draws the dimmed screen and the script hears the
  /// display event and the phase "inactive"; on, the state the system reports
  /// again. Main thread.
  func forceDimmed(_ dimmed: Bool) {
    guard dimmed != forcedDimmed else { return }
    forcedDimmed = dimmed
    report(screen ?? WearScreenState(phase: "active", dimmed: false))
  }
#endif

#if DEBUG
  /// Development builds only: the script restarts, so the UI forgets the old
  /// app's screens and stack; the new script draws its first screen. Main thread.
  func resetForReload() {
    payload = nil
    levels = []
    path = []
    pendingBacks = 0
    echoPending = false
    scroll.forget(levelsAbove: -1)
    incompatibleProtocol = nil
    incompatibleMessage = nil
  }

  /// Development builds only: what the screen says when the new script did not load.
  func showReloadFailure() {
    let json = #"{"version":\#(WearGenerated.schemaVersion),"screen":{"title":"Reload failed","body":[{"type":"text","value":"The new script did not load. Fix the error and save again.","role":"body"}]},"canGoBack":false,"renderId":0,"depth":0}"#
    if let payload = try? JSONDecoder().decode(RenderPayload.self, from: Data(json.utf8)) {
      apply(payload)
    }
  }
#endif

  /// The protocol the script does not share with this shell, if any: "bridge"
  /// when the script reported it, "schema" when a payload of another schema
  /// version arrived. The view shows the mismatch screen instead of the app
  /// while it is set.
  @Published private(set) var incompatibleProtocol: String?
#if DEBUG
  /// Development builds only: the message the mismatch screen shows.
  private var incompatibleMessage: String?
#endif

  /// The text of the mismatch screen: the message with both versions in
  /// debug builds, a fixed sentence without script text in release builds.
  var mismatchText: String {
#if DEBUG
    return incompatibleMessage ?? WearMismatch.releaseText
#else
    return WearMismatch.releaseText
#endif
  }

  /// Records that the script speaks another version of `protocolName` than
  /// this shell, and logs it: the whole message in debug builds, the protocol
  /// alone in release builds, which print no script-provided text. The first
  /// mismatch is kept. Main thread.
  func recordIncompatible(_ protocolName: String, message: String) {
    guard incompatibleProtocol == nil else { return }
#if DEBUG
    incompatibleMessage = message
    print("[wear] \(message)")
#else
    print("[wear] incompatible \(protocolName) protocol")
#endif
    incompatibleProtocol = protocolName
  }

  /// Sends an action. `echoes`: the action carries a control's value (every
  /// action with a value, and a chip's tap), so the render that follows
  /// shows what the control already shows and draws without motion.
  func send(handlerId: String, value: String? = nil, renderId: Int? = nil, echoes: Bool? = nil) {
    if echoes ?? (value != nil) { echoPending = true }
    runtime?.sendAction(handlerId: handlerId, value: value, renderId: renderId)
  }
}
