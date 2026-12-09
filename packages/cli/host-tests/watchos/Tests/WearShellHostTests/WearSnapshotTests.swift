import Foundation
import Testing

/// The snapshot a script saves for a relaunch: the decisions about the file's
/// content, the file itself (in a temporary folder, never the app's caches),
/// and the scroll positions kept beside the snapshot. The Wear OS counterpart
/// is WearSnapshotTest.kt.
@Suite(.serialized)
struct WearSnapshotTests {
  private let text = #"{"v":1,"state":{"n":1},"stack":[{"screenId":"home","params":{}}],"maxAgeSeconds":600}"#
  private let now = Date(timeIntervalSince1970: 1_000_000)

  private func envelope(
    savedAt: Date? = nil, maxAge: Double = 600, version: String = "1.0.0", build: String = "3",
    scroll: [Int?] = []
  ) throws -> Data {
    try #require(
      WearSnapshot.encode(
        snapshot: text, maxAgeSeconds: maxAge, now: savedAt ?? now, version: version, build: build,
        scroll: scroll))
  }

  private func accept(_ data: Data, at time: Date? = nil, version: String = "1.0.0", build: String = "3")
    -> WearSnapshot.Restored?
  {
    WearSnapshot.accept(data, now: time ?? now, version: version, build: build)
  }

  /// The envelope as a JSON object, changed by `edit`, as data again.
  private func edited(_ data: Data, _ edit: (inout [String: Any]) -> Void) throws -> Data {
    var object = try #require(try JSONSerialization.jsonObject(with: data) as? [String: Any])
    edit(&object)
    return try JSONSerialization.data(withJSONObject: object)
  }

  /// A snapshot file in a folder of its own, removed with the folder by `cleanUp`.
  private func temporaryFile() -> (file: WearSnapshotFile, folder: URL) {
    let folder = FileManager.default.temporaryDirectory
      .appendingPathComponent("wear-snapshot-\(UUID().uuidString)")
    return (WearSnapshotFile(url: folder.appendingPathComponent("wear/snapshot.json")), folder)
  }

  private func cleanUp(_ folder: URL) {
    try? FileManager.default.removeItem(at: folder)
  }

  @Test func acceptsAFreshSnapshotOfTheSameVersionAndBuild() throws {
    #expect(accept(try envelope(), at: now.addingTimeInterval(1)) == WearSnapshot.Restored(snapshot: text, scroll: []))
  }

  @Test func acceptsUpToTheEdgeOfTheWindowAndNotBeyond() throws {
    let data = try envelope(maxAge: 60)
    #expect(accept(data, at: now.addingTimeInterval(60))?.snapshot == text)
    #expect(accept(data, at: now.addingTimeInterval(60.001)) == nil)
  }

  @Test func rejectsASnapshotFromTheFuture() throws {
    #expect(accept(try envelope(savedAt: now.addingTimeInterval(5))) == nil)
  }

  @Test func rejectsAnotherVersionOrBuild() throws {
    #expect(accept(try envelope(), version: "1.0.1") == nil)
    #expect(accept(try envelope(), build: "4") == nil)
  }

  @Test func rejectsMalformedContent() throws {
    for bad in ["", "not json", "{}", "[]", #"{"v":2}"#, #"{"v":1,"savedAt":"x"}"#] {
      #expect(accept(Data(bad.utf8)) == nil, "\(bad)")
    }
    #expect(accept(try edited(try envelope()) { $0["v"] = 9 }) == nil)
    #expect(accept(try edited(try envelope()) { $0["snapshot"] = "" }) == nil)
    #expect(accept(try edited(try envelope()) { $0["maxAgeSeconds"] = 0 }) == nil)
  }

  @Test func refusesToEncodeWithoutASnapshotOrAWindow() {
    #expect(WearSnapshot.encode(snapshot: "", maxAgeSeconds: 600, now: now, version: "1", build: "1") == nil)
    for window in [0, -1, Double.nan, Double.infinity] {
      #expect(WearSnapshot.encode(snapshot: text, maxAgeSeconds: window, now: now, version: "1", build: "1") == nil)
    }
  }

  @Test func savesAndTakesOnceThenTheFileIsGone() throws {
    let (file, folder) = temporaryFile()
    defer { cleanUp(folder) }
    #expect(file.write(try envelope()))
    #expect(file.take(now: now.addingTimeInterval(5), version: "1.0.0", build: "3")?.snapshot == text)
    #expect(file.take(now: now.addingTimeInterval(5), version: "1.0.0", build: "3") == nil)
    #expect(!FileManager.default.fileExists(atPath: file.url.path))
  }

  @Test func deletesAFileItDoesNotUse() throws {
    let (file, folder) = temporaryFile()
    defer { cleanUp(folder) }
    #expect(file.write(try envelope(maxAge: 10)))
    #expect(file.take(now: now.addingTimeInterval(11), version: "1.0.0", build: "3") == nil)
    #expect(!FileManager.default.fileExists(atPath: file.url.path))
  }

  @Test func deletesAMalformedFileAndAnOversizedOne() throws {
    let (file, folder) = temporaryFile()
    defer { cleanUp(folder) }
    #expect(file.write(Data("garbage".utf8)))
    #expect(file.take(now: now, version: "1.0.0", build: "3") == nil)
    #expect(!FileManager.default.fileExists(atPath: file.url.path))
    // A file over the limit is not read, even with a current snapshot in it.
    let padded = try edited(try envelope()) {
      $0["padding"] = String(repeating: "x", count: WearSnapshot.maxFileBytes)
    }
    #expect(file.write(padded))
    #expect(file.take(now: now, version: "1.0.0", build: "3") == nil)
    #expect(!FileManager.default.fileExists(atPath: file.url.path))
  }

  @Test func savingReplacesTheEarlierFileAndLeavesNoTemporaryFile() throws {
    let (file, folder) = temporaryFile()
    defer { cleanUp(folder) }
    #expect(file.write(Data("first".utf8)))
    #expect(file.write(try envelope()))
    let names = try FileManager.default.contentsOfDirectory(atPath: file.url.deletingLastPathComponent().path)
    #expect(names == ["snapshot.json"])
    #expect(file.take(now: now, version: "1.0.0", build: "3")?.snapshot == text)
  }

  @Test func theFileIsExcludedFromBackup() throws {
    let (file, folder) = temporaryFile()
    defer { cleanUp(folder) }
    #expect(file.write(try envelope()))
    let values = try file.url.resourceValues(forKeys: [.isExcludedFromBackupKey])
    #expect(values.isExcludedFromBackup == true)
  }

  @Test func removeDeletesTheFile() throws {
    let (file, folder) = temporaryFile()
    defer { cleanUp(folder) }
    #expect(file.write(try envelope()))
    file.remove()
    #expect(file.take(now: now, version: "1.0.0", build: "3") == nil)
  }

  @Test func aWriteThatFailsReturnsFalse() throws {
    let folder = FileManager.default.temporaryDirectory
      .appendingPathComponent("wear-snapshot-\(UUID().uuidString)")
    defer { cleanUp(folder) }
    try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
    let blocker = folder.appendingPathComponent("blocked")
    try Data("a file where a directory is needed".utf8).write(to: blocker)
    let file = WearSnapshotFile(url: blocker.appendingPathComponent("snapshot.json"))
    #expect(!file.write(try envelope()))
  }

  @Test func scrollPositionsRoundTripBesideTheSnapshot() throws {
    let data = try envelope(scroll: [4, nil, 1])
    #expect(accept(data) == WearSnapshot.Restored(snapshot: text, scroll: [4, nil, 1]))
    // Beside the script's snapshot, not inside it.
    let object = try #require(try JSONSerialization.jsonObject(with: data) as? [String: Any])
    #expect(object["scroll"] != nil)
    #expect(object["snapshot"] as? String == text)
  }

  @Test func aFileWrittenBeforePositionsWereKeptStillRestoresTheSnapshot() throws {
    let old = try edited(try envelope(scroll: [2])) { $0.removeValue(forKey: "scroll") }
    #expect(accept(old) == WearSnapshot.Restored(snapshot: text, scroll: []))
  }

  /// The shared table (`scrollPositions` in render-tree-cases.ts), which the
  /// Wear OS shell's WearSnapshotTest reads too: a bad entry is unknown on its
  /// own and the other levels are kept; a field that is not a list gives no
  /// positions. The snapshot is kept either way.
  @Test func malformedPositionsAreIgnoredWithoutLosingTheSnapshot() throws {
    let table = try #require(
      try JSONSerialization.jsonObject(with: Data(RenderTreeCases.scrollPositions.utf8)) as? [[String: Any]])
    #expect(table.count > 5)
    for row in table {
      let name = try #require(row["name"] as? String)
      let field = try #require(row["watchos"])
      let restored = try #require(accept(try edited(try envelope()) { $0["scroll"] = field }), "\(name)")
      #expect(restored.snapshot == text, "\(name)")
      guard let known = row["known"] as? [Bool] else {
        #expect(row["known"] is NSNull, "\(name)")
        #expect(restored.scroll == [], "\(name)")
        continue
      }
      let written = try #require(field as? [Any], "\(name)")
      #expect(written.count == known.count, "\(name)")
      let expected: [Int?] = zip(known, written).map { isKnown, entry in isKnown ? entry as? Int : nil }
      #expect(restored.scroll == expected, "\(name)")
    }
    let tooMany = Array(repeating: 1, count: WearSnapshot.maxScrollLevels + 1)
    #expect(accept(try edited(try envelope()) { $0["scroll"] = tooMany })?.scroll == [])
    let most = Array(repeating: 1, count: WearSnapshot.maxScrollLevels)
    #expect(accept(try edited(try envelope()) { $0["scroll"] = most })?.scroll.count == 64)
    #expect(WearSnapshot.cleanScroll(Array(repeating: 1, count: WearSnapshot.maxScrollLevels)).count == 64)
    #expect(WearSnapshot.cleanScroll(nil) == [])
  }

  @Test func positionsFollowTheAgeVersionBuildAndOneUseRules() throws {
    let (file, folder) = temporaryFile()
    defer { cleanUp(folder) }
    #expect(file.write(try envelope(maxAge: 60, scroll: [3])))
    #expect(file.take(now: now.addingTimeInterval(61), version: "1.0.0", build: "3") == nil)
    #expect(file.write(try envelope(maxAge: 60, scroll: [3])))
    #expect(file.take(now: now, version: "1.0.1", build: "3") == nil)
    #expect(file.write(try envelope(maxAge: 60, scroll: [3])))
    #expect(file.take(now: now, version: "1.0.0", build: "3")?.scroll == [3])
    #expect(file.take(now: now, version: "1.0.0", build: "3") == nil)
  }
}

/// Which row is at the top of each level's list, from the rows' appearance and
/// geometry, with a clock the test moves.
@Suite(.serialized)
struct WearScrollTrackerTests {
  private final class Clock {
    var time: TimeInterval = 100
  }

  private func tracker() -> (WearScrollTracker, Clock) {
    let clock = Clock()
    return (WearScrollTracker(now: { clock.time }), clock)
  }

  @Test func theLowestVisibleRowIsTheTopWithoutGeometry() {
    let (scroll, _) = tracker()
    #expect(scroll.positions() == [])
    scroll.appeared(level: 0, row: 3)
    scroll.appeared(level: 0, row: 4)
    scroll.appeared(level: 0, row: 2)
    scroll.disappeared(level: 0, row: 2)
    #expect(scroll.resolved() == [WearScrollTracker.Resolved(row: 3, source: .appearance)])
    // A list with no row left keeps its last position.
    scroll.disappeared(level: 0, row: 3)
    scroll.disappeared(level: 0, row: 4)
    #expect(scroll.positions() == [4])
  }

  @Test func levelsWithoutRowsAreUnknown() {
    let (scroll, _) = tracker()
    scroll.appeared(level: 2, row: 1)
    #expect(scroll.positions() == [nil, nil, 1])
  }

  @Test func theLineIsTheFirstValueTheProbeRowHoldsLongEnough() {
    let (scroll, clock) = tracker()
    scroll.appeared(level: 0, row: 0)
    scroll.appeared(level: 0, row: 1)
    // A pushed screen first reports 0, then its settled value.
    scroll.reportTop(level: 0, row: 0, edge: 0)
    clock.time += 0.1
    scroll.reportTop(level: 0, row: 0, edge: 40)
    scroll.reportTop(level: 0, row: 1, edge: 90)
    clock.time += 1
    #expect(scroll.resolved() == [WearScrollTracker.Resolved(row: 0, source: .geometry, line: 40)])
    // Scrolled: the row nearest the line is the top.
    scroll.reportTop(level: 0, row: 0, edge: -20)
    scroll.reportTop(level: 0, row: 1, edge: 35)
    #expect(scroll.resolved() == [WearScrollTracker.Resolved(row: 1, source: .geometry, line: 40)])
  }

  @Test func aLevelWithoutALineUsesTheLastLineLearnedAnywhere() {
    let (scroll, clock) = tracker()
    scroll.appeared(level: 0, row: 0)
    scroll.reportTop(level: 0, row: 0, edge: 40)
    clock.time += 1
    #expect(scroll.positions() == [0])
    scroll.appeared(level: 1, row: 5)
    scroll.appeared(level: 1, row: 6)
    scroll.reportTop(level: 1, row: 5, edge: 10)
    scroll.reportTop(level: 1, row: 6, edge: 42)
    #expect(scroll.resolved()[1] == WearScrollTracker.Resolved(row: 6, source: .geometry, line: 40))
  }

  @Test func withoutALineTheFirstRowAtOrBelowTheAreaIsTheTop() {
    let (scroll, _) = tracker()
    scroll.appeared(level: 0, row: 0)
    scroll.reportAreaTop(level: 0, edge: 30)
    scroll.reportTop(level: 0, row: 0, edge: 10)
    scroll.reportTop(level: 0, row: 1, edge: 29.5)
    scroll.reportTop(level: 0, row: 2, edge: 80)
    #expect(scroll.resolved() == [WearScrollTracker.Resolved(row: 1, source: .geometry, line: nil)])
  }

  @Test func geometryOlderThanTheLastAppearanceIsNotUsed() {
    let (scroll, clock) = tracker()
    scroll.appeared(level: 0, row: 0)
    scroll.reportTop(level: 0, row: 0, edge: 40)
    clock.time += 1
    scroll.reportTop(level: 0, row: 3, edge: 41)
    scroll.appeared(level: 0, row: 7)
    scroll.disappeared(level: 0, row: 0)
    #expect(scroll.resolved() == [WearScrollTracker.Resolved(row: 7, source: .appearance, line: 40)])
  }

  @Test func aRestoredPositionIsKeptUntilItIsTakenOnce() {
    let (scroll, _) = tracker()
    scroll.restore([4, nil, 0, 9])
    #expect(scroll.hasRestored(level: 0))
    #expect(!scroll.hasRestored(level: 1))
    // Row 0 is the start of a list: nothing to restore.
    #expect(!scroll.hasRestored(level: 2))
    scroll.appeared(level: 0, row: 0)
    #expect(scroll.resolved().first == WearScrollTracker.Resolved(row: 4, source: .restored))
    #expect(scroll.positions() == [4, nil, nil, 9])
    #expect(scroll.takeRestored(level: 0) == 4)
    #expect(scroll.takeRestored(level: 0) == nil)
    #expect(scroll.positions() == [0, nil, nil, 9])
  }

  @Test func poppedLevelsAreForgotten() {
    let (scroll, _) = tracker()
    scroll.appeared(level: 0, row: 2)
    scroll.appeared(level: 1, row: 3)
    scroll.restore([nil, nil, 5])
    scroll.forget(levelsAbove: 0)
    #expect(scroll.positions() == [2])
    scroll.forget(levelsAbove: -1)
    #expect(scroll.positions() == [])
  }

  @Test func atMostTheKeptNumberOfLevelsIsReported() {
    let (scroll, _) = tracker()
    scroll.appeared(level: WearSnapshot.maxScrollLevels + 5, row: 1)
    #expect(scroll.positions().count == WearSnapshot.maxScrollLevels)
  }

  @Test func theNearestRowWinsAndTheLowerIndexOnATie() {
    #expect(WearScrollTracker.nearestRow(to: 40, tops: [1: 30, 2: 50, 3: 90]) == 1)
    #expect(WearScrollTracker.nearestRow(to: 40, tops: [:]) == nil)
    #expect(WearScrollTracker.firstRow(atOrBelow: 30, tops: [0: 10, 1: 29, 2: 28.9]) == 1)
    #expect(WearScrollTracker.firstRow(atOrBelow: 30, tops: [0: 10]) == nil)
  }

  @Test func aSavedRowIsScrolledToOnlyWhileTheListHasIt() {
    #expect(WearScrollTracker.target(row: 4, rowCount: 10) == 4)
    #expect(WearScrollTracker.target(row: 0, rowCount: 10) == nil)
    #expect(WearScrollTracker.target(row: 10, rowCount: 10) == nil)
  }
}
