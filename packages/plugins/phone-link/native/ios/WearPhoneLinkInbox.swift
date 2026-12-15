import Foundation

/// The messages of the watch that the iPhone app has not taken yet: id to the
/// JSON text of the message, kept in user defaults, so that the messages stay
/// between runs of the app. The ids sort as text in the order the messages
/// were sent; beyond `capacity` the lowest ids are dropped. A message stays until it is acknowledged, so
/// one taken by a process that ended before handling it is taken again. Not
/// synchronized: WearPhoneLink uses it on the main queue only.
final class WearPhoneLinkInbox {
  /// The most messages kept while no one takes them.
  static let capacity = 100

  /// The user defaults key of the stored inbox: a JSON object, id to message text.
  static let key = "wearjs.phoneLink.inbox"

  private let write: (String?) -> Void
  private(set) var entries: [String: String]

  /// An inbox stored under `key` in `defaults`.
  convenience init(defaults: UserDefaults = .standard) {
    self.init(
      read: { defaults.string(forKey: WearPhoneLinkInbox.key) },
      write: { defaults.set($0, forKey: WearPhoneLinkInbox.key) })
  }

  /// An inbox stored as text through `read` and `write`; text that is not a
  /// JSON object of strings gives an empty inbox.
  init(read: () -> String?, write: @escaping (String?) -> Void) {
    self.write = write
    entries = WearPhoneLinkInbox.parse(read())
  }

  /// Adds a message unless its id is there already, and stores the inbox.
  /// True when the inbox changed.
  @discardableResult
  func add(id: String, json: String) -> Bool {
    guard entries[id] == nil else { return false }
    entries[id] = json
    let excess = entries.count - WearPhoneLinkInbox.capacity
    if excess > 0 {
      for key in entries.keys.sorted().prefix(excess) { entries[key] = nil }
    }
    save()
    return true
  }

  /// The waiting messages in id order, which is the order they were sent in.
  /// Nothing is removed until `ack`.
  func take() -> [(id: String, json: String)] {
    entries.keys.sorted().map { (id: $0, json: entries[$0] ?? "{}") }
  }

  /// Removes the ids that are there and ignores the rest, and stores the inbox.
  func ack(_ ids: [String]) {
    let before = entries.count
    for id in ids { entries[id] = nil }
    if entries.count != before { save() }
  }

  private static func parse(_ text: String?) -> [String: String] {
    guard let text = text,
      let stored = (try? JSONSerialization.jsonObject(with: Data(text.utf8))) as? [String: String]
    else { return [:] }
    return stored
  }

  private func save() {
    let data = try? JSONSerialization.data(withJSONObject: entries, options: [.sortedKeys])
    write(data.flatMap { String(data: $0, encoding: .utf8) })
  }
}
