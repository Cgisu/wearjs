import Foundation

/// The Echo plugin of the third-party fixture: `Echo.say({ text })` answers
/// `{ text }`, and any other method fails with `NOT_IMPLEMENTED`.
enum EchoPlugin {
  static func register(_ runtime: WearRuntime) {
    runtime.registerPlugin("Echo") { method, argsJson, complete in
      guard method == "say" else {
        complete(.fail(.notImplemented, "Echo.\(method) is not supported"))
        return
      }
      let args = (try? JSONSerialization.jsonObject(with: Data(argsJson.utf8)) as? [String: Any]) ?? [:]
      guard let text = args["text"] as? String else {
        complete(.fail(.invalidArgument, "Echo.say needs a text"))
        return
      }
      let data = try? JSONSerialization.data(withJSONObject: ["text": text])
      complete(.json(data.flatMap { String(data: $0, encoding: .utf8) } ?? "{}"))
    }
  }
}
