import Foundation
import WidgetKit

/// The Widgets plugin (@wearjs/plugin-widgets): stores what the app publishes
/// where the widget extension reads it, and asks the system to draw the
/// widget again. A tap on a widget arrives as a URL and becomes an open request.
enum WearWidgetsPlugin {
  static func launch() {
    WearAppEvents.onOpenURL(open)
  }

  static func register(_ runtime: WearRuntime) {
    let store = WearWidgetsStore(group: WearWidgetsTable.group)
    runtime.registerPlugin("Widgets") { method, argsJson, complete in
      guard method == "publish" || method == "clear" else {
        complete(.fail(.notImplemented, "Widgets.\(method) is not supported"))
        return
      }
      let args = (try? JSONSerialization.jsonObject(with: Data(argsJson.utf8)) as? [String: Any]) ?? [:]
      let id = args["id"] as? String ?? ""
      guard let entry = WearWidgetsTable.entry(id) else {
        complete(
          .fail(
            .invalidArgument,
            "Widgets.\(method) failed: this build of the app has no widget \(id); run \"wear sync\""))
        return
      }
      let content = method == "publish" ? WearWidgetsStore.content(from: args["content"]) : nil
      if method == "publish" {
        guard let content = content, entry.draws(content) else {
          complete(.fail(.invalidArgument, "Widgets.publish needs the content of the widget's template"))
          return
        }
      }
      switch store.set(content, for: id) {
      case .stored:
        WidgetCenter.shared.reloadTimelines(ofKind: id)
        complete(.ok)
      case .unchanged:
        complete(.ok)
      case .failed:
        complete(.fail(.nativeError, "Widgets.\(method) failed: the values could not be stored"))
      }
    }
  }

  /// A tap on a widget. True when the URL is a widget's.
  private static func open(_ url: URL) -> Bool {
    guard let id = WearWidgetsStore.id(from: url), let entry = WearWidgetsTable.entry(id) else { return false }
    let params = try? JSONSerialization.jsonObject(with: Data(entry.params.utf8)) as? [String: Any]
    return WearOpen.shared.submit(
      source: "surface", route: entry.route, params: params ?? [:], detail: ["widget": id])
  }
}
