import Foundation

/// What a widget shows: texts that are ready, a fraction, an end time. The
/// script makes it from the values the app publishes; for a widget the app
/// has not published to, it is the declared content (WearWidgetsTable).
struct WearWidgetContent: Codable, Equatable {
  var label: String
  var text: String?
  var unit: String?
  /// From 0 to 1.
  var progress: Double?
  /// Milliseconds since 1970; 0 for no countdown.
  var endsAt: Double?
  /// The text while no countdown runs.
  var done: String?
}

enum WearWidgetTemplate {
  case progress, value, countdown
}

/// One widget as the app declares it. WearWidgetsTable lists them.
struct WearWidgetEntry {
  let id: String
  let name: String
  let description: String
  let template: WearWidgetTemplate
  /// The SF Symbol of its icon.
  let symbol: String?
  /// Red, green and blue, 0xRRGGBB.
  let tint: UInt32
  let sensitive: Bool
  /// The route a tap opens; without one it opens the app.
  let route: String?
  /// The params of the route, a JSON object as text.
  let params: String
  let placeholder: WearWidgetContent

  /// Whether `content` has what the template draws. An update of the app can
  /// give a widget another template than the one its stored content was made for.
  func draws(_ content: WearWidgetContent) -> Bool {
    switch template {
    case .progress: return content.text != nil && content.progress != nil
    case .value: return content.text != nil
    case .countdown: return content.endsAt != nil && content.done != nil
    }
  }

  /// The URL of a tap. It names the widget only: the app looks the route up.
  var url: URL? { URL(string: "\(WearWidgetsStore.scheme)://open/\(id)") }
}

/// The file the app writes and the widget extension reads: the content of
/// each widget the app has published to, in the container of the app group,
/// the one place both can reach.
///
/// `{"format":1,"widgets":{"<id>":{…}}}`, written as a whole.
struct WearWidgetsStore {
  static let scheme = "wearwidget"
  static let format = 1
  static let fileName = "wear-widgets.json"

  private struct File: Codable {
    var format: Int
    var widgets: [String: WearWidgetContent]
  }

  /// Nil when the app's signature has no app group.
  let url: URL?

  init(url: URL?) {
    self.url = url
  }

  init(group: String) {
    url = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: group)?
      .appendingPathComponent(WearWidgetsStore.fileName)
  }

  /// What `entry` shows now.
  func content(of entry: WearWidgetEntry) -> WearWidgetContent {
    guard let stored = read()[entry.id], entry.draws(stored) else { return entry.placeholder }
    return stored
  }

  /// Every stored content; none for a missing file, one that cannot be read
  /// and one of another format.
  func read() -> [String: WearWidgetContent] {
    guard let url = url, let data = try? Data(contentsOf: url),
      let file = try? JSONDecoder().decode(File.self, from: data), file.format == WearWidgetsStore.format
    else { return [:] }
    return file.widgets
  }

  enum Change { case stored, unchanged, failed }

  /// Stores `content` for the widget `id`; nil removes what is stored.
  func set(_ content: WearWidgetContent?, for id: String) -> Change {
    var widgets = read()
    guard let url = url else { return .failed }
    guard widgets[id] != content else { return .unchanged }
    widgets[id] = content
    let encoder = JSONEncoder()
    encoder.outputFormatting = .sortedKeys
    guard let data = try? encoder.encode(File(format: WearWidgetsStore.format, widgets: widgets)),
      (try? data.write(to: url, options: .atomic)) != nil
    else { return .failed }
    return .stored
  }

  /// The content of a `publish` call, or nil when it is not one.
  static func content(from value: Any?) -> WearWidgetContent? {
    guard let value = value as? [String: Any], JSONSerialization.isValidJSONObject(value),
      let data = try? JSONSerialization.data(withJSONObject: value)
    else { return nil }
    return try? JSONDecoder().decode(WearWidgetContent.self, from: data)
  }

  /// The widget id of a tap's URL, or nil when the URL is not one.
  static func id(from url: URL) -> String? {
    guard url.scheme == scheme, url.host == "open", url.pathComponents.count == 2 else { return nil }
    return url.pathComponents[1]
  }
}
