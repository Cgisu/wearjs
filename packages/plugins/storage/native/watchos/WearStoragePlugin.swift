import Foundation

/// The Storage plugin (@wearjs/plugin-storage): string values in the app's
/// user defaults, each key under the prefix "wear.".
enum WearStoragePlugin {
  static func register(_ runtime: WearRuntime) {
    let prefix = "wear."
    let defaults = UserDefaults.standard
    runtime.registerPlugin("Storage") { method, argsJson, complete in
      let args = (try? JSONSerialization.jsonObject(with: Data(argsJson.utf8)) as? [String: Any]) ?? [:]
      let key = (args["key"] as? String).map { prefix + $0 }
      switch method {
      case "get":
        guard let key = key else {
          complete(.fail(.invalidArgument, "Storage.get needs a key"))
          return
        }
        let value = defaults.string(forKey: key)
        let jsonValue: Any = value.map { $0 as Any } ?? (NSNull() as Any)
        let data = try? JSONSerialization.data(withJSONObject: ["value": jsonValue])
        complete(.json(data.flatMap { String(data: $0, encoding: .utf8) } ?? "{}"))
      case "set":
        guard let key = key, let value = args["value"] as? String else {
          complete(.fail(.invalidArgument, "Storage.set needs key and value"))
          return
        }
        defaults.set(value, forKey: key)
        complete(.ok)
      case "remove":
        guard let key = key else {
          complete(.fail(.invalidArgument, "Storage.remove needs a key"))
          return
        }
        defaults.removeObject(forKey: key)
        complete(.ok)
      case "clear":
        for storedKey in defaults.dictionaryRepresentation().keys where storedKey.hasPrefix(prefix) {
          defaults.removeObject(forKey: storedKey)
        }
        complete(.ok)
      default:
        complete(.fail(.notImplemented, "Storage.\(method) is not supported"))
      }
    }
  }
}
