import XCTest

/// The widgets' file and its rules. WearWidgetsStore.swift holds only
/// Foundation, so these tests run on the Mac as well.
final class WearWidgetsStoreTests: XCTestCase {
  private var folder: URL!
  private var store: WearWidgetsStore { WearWidgetsStore(url: folder.appendingPathComponent(WearWidgetsStore.fileName)) }

  override func setUpWithError() throws {
    folder = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
  }

  override func tearDownWithError() throws {
    try FileManager.default.removeItem(at: folder)
  }

  private func entry(_ id: String, _ template: WearWidgetTemplate) -> WearWidgetEntry {
    WearWidgetEntry(
      id: id, name: id, description: id, template: template, symbol: nil, tint: 0, sensitive: false, route: nil,
      params: "{}", placeholder: WearWidgetContent(label: "declared", text: "0"))
  }

  func testShowsTheDeclaredContentUntilTheAppPublishes() {
    let water = entry("water", .progress)
    XCTAssertEqual(store.content(of: water).label, "declared")
    let content = WearWidgetContent(label: "Water", text: "4 of 8", progress: 0.5)
    XCTAssertEqual(store.set(content, for: "water"), .stored)
    XCTAssertEqual(store.content(of: water), content)
    XCTAssertEqual(store.set(content, for: "water"), .unchanged)
    XCTAssertEqual(store.set(nil, for: "water"), .stored)
    XCTAssertEqual(store.content(of: water).label, "declared")
  }

  func testKeepsTheOtherWidgets() {
    let steps = WearWidgetContent(label: "Steps", text: "6,240", unit: "steps")
    XCTAssertEqual(store.set(steps, for: "steps"), .stored)
    XCTAssertEqual(store.set(WearWidgetContent(label: "Tea", endsAt: 1, done: "Ready"), for: "tea"), .stored)
    XCTAssertEqual(store.read()["steps"], steps)
  }

  func testShowsTheDeclaredContentForContentOfAnotherTemplate() {
    XCTAssertEqual(store.set(WearWidgetContent(label: "Water", text: "4"), for: "water"), .stored)
    XCTAssertEqual(store.content(of: entry("water", .progress)).label, "declared")
    XCTAssertEqual(store.content(of: entry("water", .countdown)).label, "declared")
    XCTAssertEqual(store.content(of: entry("water", .value)).label, "Water")
  }

  func testReadsNothingFromAnotherFormatOrABrokenFile() throws {
    for text in ["", "{", #"{"format":2,"widgets":{"water":{"label":"L","text":"T"}}}"#, #"{"format":1,"widgets":[]}"#] {
      try Data(text.utf8).write(to: XCTUnwrap(store.url))
      XCTAssertEqual(store.read(), [:])
    }
    XCTAssertEqual(store.set(WearWidgetContent(label: "Water", text: "4"), for: "water"), .stored)
    XCTAssertEqual(store.read().count, 1)
  }

  func testFailsWithoutAnAppGroup() {
    let store = WearWidgetsStore(url: nil)
    XCTAssertEqual(store.set(WearWidgetContent(label: "Water", text: "4"), for: "water"), .failed)
    XCTAssertEqual(store.read(), [:])
  }

  func testReadsTheContentOfACall() {
    XCTAssertEqual(
      WearWidgetsStore.content(from: ["label": "Water", "text": "4 of 8", "progress": 0.5]),
      WearWidgetContent(label: "Water", text: "4 of 8", progress: 0.5))
    XCTAssertNil(WearWidgetsStore.content(from: ["text": "4"]))
    XCTAssertNil(WearWidgetsStore.content(from: ["label": 4]))
    XCTAssertNil(WearWidgetsStore.content(from: nil))
  }

  func testReadsTheWidgetOfATap() throws {
    XCTAssertEqual(WearWidgetsStore.id(from: try XCTUnwrap(entry("water", .value).url)), "water")
    for text in ["https://open/water", "wearwidget://close/water", "wearwidget://open", "wearwidget://open/a/b"] {
      XCTAssertNil(WearWidgetsStore.id(from: try XCTUnwrap(URL(string: text))))
    }
  }
}
