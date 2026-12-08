import Foundation

/// Takes the place of the shell's runtime (WearRuntime.swift, which needs the
/// engine) for the render model: the calls the model makes, recorded in order.
/// The runtime itself runs on the Mac in `src/runtime-host.spec.ts`.
final class WearRuntime {
  /// The runtime the last model made (the model keeps its own private).
  static var last: WearRuntime?

  /// What the model told the script, one line per call: "display <json>",
  /// "phase <phase>", "action <handler> <value or -> <render id or ->".
  private(set) var calls: [String] = []

  init(model: RenderModel) {
    WearRuntime.last = self
  }

  func reportPhase(_ phase: String) {
    calls.append("phase \(phase)")
  }

  func reportDisplay(_ json: String) {
    calls.append("display \(json)")
  }

  func sendAction(handlerId: String, value: String?, renderId: Int? = nil) {
    calls.append("action \(handlerId) \(value ?? "-") \(renderId.map(String.init) ?? "-")")
  }
}
