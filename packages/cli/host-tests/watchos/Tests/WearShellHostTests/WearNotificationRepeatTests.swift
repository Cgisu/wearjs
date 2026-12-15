import Foundation
import Testing

/// The requests of a notification that repeats (WearNotificationRepeat.swift,
/// a source of @wearjs/plugin-notifications).
@Suite struct WearNotificationRepeatTests {
  private func notification(_ weekdays: [String]) -> [String: Any] {
    ["id": "walk", "title": "Walk", "repeat": ["hour": 18, "minute": 30, "weekdays": weekdays]]
  }

  @Test func everyDayIsOneRequestUnderTheIdItself() throws {
    let triggers = try #require(WearNotificationRepeat.triggers(of: notification([]), id: "walk"))
    #expect(triggers.map { $0.identifier } == ["walk"])
    #expect(triggers[0].date == DateComponents(hour: 18, minute: 30))
  }

  @Test func eachWeekdayIsARequestOfItsOwn() throws {
    let triggers = try #require(
      WearNotificationRepeat.triggers(of: notification(["sun", "mon", "sat"]), id: "walk"))
    #expect(triggers.map { $0.identifier } == ["walk#1", "walk#2", "walk#7"])
    #expect(triggers.map { $0.date.weekday } == [1, 2, 7])
    #expect(triggers.allSatisfy { $0.date.hour == 18 && $0.date.minute == 30 && $0.date.timeZone == nil })
  }

  /// The number is the one the Gregorian calendar gives the day: 2026-12-15 is a Tuesday.
  @Test func theNumbersAreThoseOfTheCalendar() throws {
    var calendar = Calendar(identifier: .gregorian)
    calendar.timeZone = try #require(TimeZone(identifier: "UTC"))
    let tuesday = try #require(calendar.date(from: DateComponents(year: 2026, month: 12, day: 15)))
    let triggers = try #require(WearNotificationRepeat.triggers(of: notification(["tue"]), id: "walk"))
    #expect(triggers[0].date.weekday == calendar.component(.weekday, from: tuesday))
  }

  @Test func aNotificationWithoutARepeatHasNone() {
    #expect(WearNotificationRepeat.triggers(of: ["id": "a", "title": "A", "at": 0], id: "a") == nil)
    #expect(WearNotificationRepeat.triggers(of: ["repeat": ["hour": 18]], id: "a") == nil)
  }

  @Test func everyRequestLeadsBackToItsNotification() throws {
    let identifiers = WearNotificationRepeat.identifiers(of: "walk.1-a_b")
    #expect(identifiers.count == 8)
    #expect(Set(identifiers.map { WearNotificationRepeat.id(in: $0) }) == ["walk.1-a_b"])
    let triggers = try #require(
      WearNotificationRepeat.triggers(of: notification(["wed", "fri"]), id: "walk.1-a_b"))
    #expect(Set(triggers.map { $0.identifier }).isSubset(of: identifiers))
  }
}
