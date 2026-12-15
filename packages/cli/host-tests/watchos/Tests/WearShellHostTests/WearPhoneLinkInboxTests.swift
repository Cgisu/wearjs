import Foundation
import Testing

/// The inbox of the iPhone side of the phone link (WearPhoneLinkInbox.swift,
/// a source of @wearjs/plugin-phone-link): id order, capacity, take and
/// acknowledge, and the text it is stored as.
@Suite struct WearPhoneLinkInboxTests {
  /// The stored text of an inbox, in memory.
  private final class Store {
    var text: String?
    init(_ text: String? = nil) { self.text = text }
    func inbox() -> WearPhoneLinkInbox {
      WearPhoneLinkInbox(read: { self.text }, write: { self.text = $0 })
    }
  }

  @Test func takesInIdOrderAndKeepsUntilAcknowledged() {
    let inbox = Store().inbox()
    #expect(inbox.add(id: "0000000000002-00000000", json: #"{"n":2}"#))
    #expect(inbox.add(id: "0000000000001-00000000", json: #"{"n":1}"#))
    #expect(inbox.take().map { $0.id } == ["0000000000001-00000000", "0000000000002-00000000"])
    #expect(inbox.take().map { $0.json } == [#"{"n":1}"#, #"{"n":2}"#])
    inbox.ack(["0000000000001-00000000", "unknown"])
    #expect(inbox.take().map { $0.id } == ["0000000000002-00000000"])
  }

  @Test func ignoresAnIdItHasAlready() {
    let inbox = Store().inbox()
    #expect(inbox.add(id: "a", json: #"{"first":true}"#))
    #expect(!inbox.add(id: "a", json: #"{"first":false}"#))
    #expect(inbox.take().map { $0.json } == [#"{"first":true}"#])
  }

  @Test func dropsTheLowestIdsBeyondItsCapacity() {
    let inbox = Store().inbox()
    let ids = (0..<(WearPhoneLinkInbox.capacity + 2)).map { String(format: "%013d-00000000", $0) }
    for id in ids.reversed() { inbox.add(id: id, json: "{}") }
    #expect(inbox.take().count == WearPhoneLinkInbox.capacity)
    #expect(inbox.take().first?.id == ids[2])
    #expect(inbox.take().last?.id == ids.last)
  }

  @Test func storesEveryChangeAsOneJsonObject() {
    let store = Store()
    let inbox = store.inbox()
    inbox.add(id: "b", json: #"{"n":2}"#)
    inbox.add(id: "a", json: #"{"n":1}"#)
    #expect(store.text == #"{"a":"{\"n\":1}","b":"{\"n\":2}"}"#)
    #expect(store.inbox().take().map { $0.id } == ["a", "b"])
    inbox.ack(["a"])
    #expect(store.inbox().take().map { $0.id } == ["b"])
  }

  @Test func startsEmptyFromStoredTextItCannotRead() {
    #expect(Store("not json").inbox().take().isEmpty)
    #expect(Store(#"{"a":1}"#).inbox().take().isEmpty)
    #expect(Store().inbox().take().isEmpty)
  }
}
