import Foundation

/// Observable state driving the SwiftUI renderer, updated by WearRuntime.
final class RenderModel: ObservableObject {
  @Published var payload: RenderPayload?
  /// The last payload received for each stack depth (index = depth).
  @Published private(set) var levels: [RenderPayload] = []
  /// Stack levels 1...depth, mirrored by the NavigationStack path.
  @Published private(set) var path: [Int] = []
  /// Back actions sent for user pops whose renders have not arrived yet.
  private var pendingBacks = 0
  private var runtime: WearRuntime?
  /// The row at the top of each level's list. Not published: see WearScrollTracker.
  let scroll = WearScrollTracker()
  /// The last phase reported before the runtime existed, or since.
  private var phase: String?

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
  func apply(_ incoming: RenderPayload) {
    guard let depth = incoming.depth, depth >= 0 else {
      payload = incoming
      levels = []
      path = []
      pendingBacks = 0
      scroll.forget(levelsAbove: -1)
      return
    }
    if pendingBacks > 0 {
      if depth > path.count {
        // A render from before an earlier pop in a multi-level pop; the view
        // already left that level.
        pendingBacks -= 1
        return
      }
      pendingBacks = 0
    }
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
      if let phase = phase { runtime?.reportPhase(phase) }
    }
  }

  /// The app's phase changed: "active", "inactive" or "background".
  func reportPhase(_ phase: String) {
    self.phase = phase
    runtime?.reportPhase(phase)
  }

#if DEBUG
  /// Development builds only: the script restarts, so the UI forgets the old
  /// app's screens and stack; the new script draws its first screen. Main thread.
  func resetForReload() {
    payload = nil
    levels = []
    path = []
    pendingBacks = 0
    scroll.forget(levelsAbove: -1)
  }

  /// Development builds only: what the screen says when the new script did not load.
  func showReloadFailure() {
    let json = #"{"version":\#(WearGenerated.schemaVersion),"screen":{"title":"Reload failed","body":[{"type":"text","value":"The new script did not load. Fix the error and save again.","role":"body"}]},"canGoBack":false}"#
    if let payload = try? JSONDecoder().decode(RenderPayload.self, from: Data(json.utf8)) {
      apply(payload)
    }
  }
#endif

  /// The protocol the script reported it does not share with this shell, if
  /// any; the mismatch screen reads it.
  private(set) var incompatibleProtocol: String?

  /// Records that the script speaks another version of `protocolName` than
  /// this shell, and logs it: the whole message in debug builds, the protocol
  /// alone in release builds, which print no script-provided text. Main thread.
  func recordIncompatible(_ protocolName: String, message: String) {
    incompatibleProtocol = protocolName
#if DEBUG
    print("[wear] \(message)")
#else
    print("[wear] incompatible \(protocolName) protocol")
#endif
  }

  func send(handlerId: String, value: String? = nil, renderId: Int? = nil) {
    runtime?.sendAction(handlerId: handlerId, value: value, renderId: renderId)
  }
}
