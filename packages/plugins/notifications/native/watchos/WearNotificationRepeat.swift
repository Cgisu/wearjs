import Foundation

/// The repeat of a notification: `{ hour, minute, weekdays }` as the JS plugin
/// checked it, with no weekdays for every day. The DateComponents of a calendar
/// trigger hold one weekday, so the shell makes one request for each weekday of
/// a repeat, all with the content of the one notification.
enum WearNotificationRepeat {
  /// In the order of DateComponents.weekday, where Sunday is 1.
  private static let weekdays = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"]
  /// Between a notification's id, which cannot hold it, and the weekday's number.
  private static let separator: Character = "#"

  /// The identifier and the date of each request: nil for a notification that
  /// does not repeat, and for a damaged repeat. The dates name no time zone.
  static func triggers(of notification: [String: Any], id: String) -> [(identifier: String, date: DateComponents)]? {
    guard let rule = notification["repeat"] as? [String: Any],
      let hour = (rule["hour"] as? NSNumber)?.intValue, let minute = (rule["minute"] as? NSNumber)?.intValue,
      let names = rule["weekdays"] as? [String]
    else { return nil }
    let time = DateComponents(hour: hour, minute: minute)
    if names.isEmpty { return [(id, time)] }
    return names.compactMap { weekdays.firstIndex(of: $0) }.map { index in
      var date = time
      date.weekday = index + 1
      return ("\(id)\(separator)\(index + 1)", date)
    }
  }

  /// Every identifier a notification can have requests under.
  static func identifiers(of id: String) -> [String] {
    [id] + (1...weekdays.count).map { "\(id)\(separator)\($0)" }
  }

  /// The notification's id in the identifier of a request.
  static func id(in identifier: String) -> String {
    String(identifier.prefix { $0 != separator })
  }
}
