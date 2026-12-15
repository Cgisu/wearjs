import Foundation

/// The payload rules of the phone link. The messages are the ones the JS plugin
/// rejects with, so a call fails the same way whichever side notices first.
enum WearPhoneLinkCodec {
  /// The largest message or context, in bytes of its UTF-8 JSON.
  static let maxPayloadBytes = 65536

  /// What a payload of `method` is called in a message: "message" for "send"
  /// and "transfer", "context" for "updateContext".
  static func noun(_ method: String) -> String {
    method == "send" || method == "transfer" ? "message" : "context"
  }

  /// The UTF-8 JSON of a message (`method` "send" or "transfer") or a context
  /// (`method` "updateContext"), or the reason it cannot be carried, with the
  /// size in bytes of its JSON when that is what is wrong.
  static func encode(_ value: Any?, method: String) -> (data: Data?, error: String?, size: Int?) {
    let noun = Self.noun(method)
    guard let object = value as? [String: Any], JSONSerialization.isValidJSONObject(object),
      let data = try? JSONSerialization.data(
        withJSONObject: object, options: [.sortedKeys, .withoutEscapingSlashes])
    else {
      return (nil, "PhoneLink.\(method) needs a \(noun) that is a JSON object", nil)
    }
    if data.count > maxPayloadBytes {
      return (
        nil,
        "PhoneLink.\(method) failed: the \(noun) is \(data.count) bytes as JSON; the limit is \(maxPayloadBytes)",
        data.count
      )
    }
    return (data, nil, nil)
  }

  /// The JSON object in received bytes; nil when they hold anything else.
  static func decode(_ data: Data) -> [String: Any]? {
    (try? JSONSerialization.jsonObject(with: data)) as? [String: Any]
  }

  /// The id of a queued message: 13 digits of milliseconds since 1970, a dash
  /// and 8 lowercase hex digits. Ids sort as text in the order they were made.
  static func newQueueId() -> String {
    let millis = String(Int64(Date().timeIntervalSince1970 * 1000))
    let suffix = String(UInt32.random(in: 0...UInt32.max), radix: 16)
    return String(repeating: "0", count: max(0, 13 - millis.count)) + millis + "-"
      + String(repeating: "0", count: 8 - suffix.count) + suffix
  }

  /// A JSON object as text, for an event payload or a display.
  static func json(_ object: [String: Any]) -> String {
    (try? JSONSerialization.data(
      withJSONObject: object, options: [.sortedKeys, .withoutEscapingSlashes]))
      .flatMap { String(data: $0, encoding: .utf8) } ?? "{}"
  }
}
