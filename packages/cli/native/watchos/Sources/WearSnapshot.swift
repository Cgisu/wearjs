import Foundation

enum WearSnapshot {
  /// The layout of the file; a different value is not read.
  static let layoutVersion = 1
  /// A file larger than this is not read (the app saves at most 256 kB).
  static let maxFileBytes = 300_000

  /// The most navigation levels whose scroll positions are kept.
  static let maxScrollLevels = 64

  /// What a readable, current file holds: the script's snapshot and, per
  /// navigation level, the row that was at the top of the list (nil: unknown).
  struct Restored: Equatable {
    var snapshot: String
    var scroll: [Int?]
  }

  struct Envelope: Codable {
    var v: Int
    var savedAt: Double
    var maxAgeSeconds: Double
    var version: String
    var build: String
    var snapshot: String
    /// Beside the script's snapshot, not inside it. Absent in a file written
    /// before positions were kept.
    var scroll: [Int?]?

    enum CodingKeys: String, CodingKey {
      case v, savedAt, maxAgeSeconds, version, build, snapshot, scroll
    }
  }

  /// Rows are never negative, and a list of levels has a limit; anything else
  /// is treated as unknown.
  static func cleanScroll(_ raw: [Int?]?) -> [Int?] {
    guard let raw = raw, raw.count <= maxScrollLevels else { return [] }
    return raw.map { row in row.flatMap { $0 >= 0 ? $0 : nil } }
  }

  /// The file's content: the snapshot with the time, the app's version and
  /// build, and the scroll position of each navigation level.
  static func encode(
    snapshot: String, maxAgeSeconds: Double, now: Date, version: String, build: String,
    scroll: [Int?] = []
  ) -> Data? {
    guard !snapshot.isEmpty, maxAgeSeconds > 0, maxAgeSeconds.isFinite else { return nil }
    let envelope = Envelope(
      v: layoutVersion, savedAt: now.timeIntervalSince1970, maxAgeSeconds: maxAgeSeconds,
      version: version, build: build, snapshot: snapshot, scroll: cleanScroll(scroll))
    return try? JSONEncoder().encode(envelope)
  }

  /// The snapshot (and positions) when the file is readable, no older than its
  /// window, not from the future, and written by this version and build;
  /// otherwise nil. Positions that cannot be read are dropped on their own:
  /// the snapshot is still returned.
  static func accept(_ data: Data, now: Date, version: String, build: String) -> Restored? {
    guard data.count <= maxFileBytes,
      let envelope = try? JSONDecoder().decode(Envelope.self, from: data),
      envelope.v == layoutVersion,
      envelope.version == version, envelope.build == build,
      envelope.maxAgeSeconds > 0, envelope.maxAgeSeconds.isFinite, !envelope.snapshot.isEmpty
    else { return nil }
    let age = now.timeIntervalSince1970 - envelope.savedAt
    guard age >= 0 && age <= envelope.maxAgeSeconds else { return nil }
    return Restored(snapshot: envelope.snapshot, scroll: cleanScroll(envelope.scroll))
  }

  static func appVersion() -> String {
    Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? ""
  }

  static func appBuild() -> String {
    Bundle.main.object(forInfoDictionaryKey: "CFBundleVersion") as? String ?? ""
  }
}

extension WearSnapshot.Envelope {
  /// Decodes the fields as written; malformed positions are dropped without
  /// losing the snapshot, each entry on its own.
  init(from decoder: Decoder) throws {
    let c = try decoder.container(keyedBy: CodingKeys.self)
    v = try c.decode(Int.self, forKey: .v)
    savedAt = try c.decode(Double.self, forKey: .savedAt)
    maxAgeSeconds = try c.decode(Double.self, forKey: .maxAgeSeconds)
    version = try c.decode(String.self, forKey: .version)
    build = try c.decode(String.self, forKey: .build)
    snapshot = try c.decode(String.self, forKey: .snapshot)
    scroll = Self.readScroll(c)
  }

  /// The positions as written, one entry per level: nil for the field when it
  /// is absent (written by an earlier shell), is not a list or holds more
  /// levels than are kept; nil for an entry that is not a whole number, which
  /// leaves the other levels as they are. cleanScroll then makes a negative
  /// row unknown.
  private static func readScroll(_ c: KeyedDecodingContainer<CodingKeys>) -> [Int?]? {
    guard var list = try? c.nestedUnkeyedContainer(forKey: .scroll) else { return nil }
    if let count = list.count, count > WearSnapshot.maxScrollLevels { return nil }
    var rows: [Int?] = []
    while !list.isAtEnd {
      let index = list.currentIndex
      if (try? list.decodeNil()) == true {
        rows.append(nil)
      } else {
        rows.append((try? list.decode(Entry.self))?.row)
      }
      // An entry that could not be consumed ends the list; the levels after it are unknown.
      if list.currentIndex == index { break }
    }
    return rows
  }

  /// One entry of the list: a row, or nil for anything else. Decoding it never
  /// fails, so a bad entry is consumed and the next one is read.
  private struct Entry: Decodable {
    let row: Int?

    init(from decoder: Decoder) throws {
      row = try? decoder.singleValueContainer().decode(Int.self)
    }
  }
}

/// Which row is at the top of each navigation level's list. Written on the main
/// thread as rows come and go and as they report their geometry, read on the JS
/// queue when a snapshot is saved, so access is locked. It is a plain class, not
/// observable: recording a position never invalidates a view.
///
/// Two sources, in this order:
/// 1. geometry: each row reports where its cell starts, in screen coordinates.
///    The row at the top is the one whose cell start is nearest the line, the
///    place where the list puts the first row at rest and where scrollTo(_:anchor: .top)
///    puts a row (the lower index wins a tie). The line is learned from the list
///    itself: it is the first value the level's probe row keeps for at least
///    `holdSeconds`. Rows report their start while the list scrolls, but a value
///    seen for less than that is provisional: a pushed screen first reports 0 and
///    then its settled value, and an overscroll at the top moves the first row
///    away from the line and back. A level that has learned no line uses the
///    most recently learned line of any level in the process. With no line known
///    at all, the area reported by the list is used: the first row whose cell
///    starts at or below it. Geometry is used only when it is newer than the last
///    appearance event of the level, so a value the list did not refresh while
///    scrolling is never preferred.
/// 2. appearance: the lowest row that has appeared and not disappeared. It is
///    the fallback for a level without usable geometry, and tends to be a row or
///    two above the first fully visible one.
/// A saved position that has not been applied yet is kept as it was (restored).
final class WearScrollTracker {
  enum Source: String {
    case geometry, appearance, restored
  }

  struct Resolved: Equatable {
    var row: Int
    var source: Source
    /// The line the row was chosen against, when one is known.
    var line: Double? = nil
  }

  /// Slack, in points, for a row edge that sits on the area's top.
  static let edgeTolerance = 1.0
  /// How long a probe row's value must stay the same to be taken as the line.
  static let holdSeconds = 0.3
  /// Two reports closer than this are the same value.
  static let sameValue = 0.5

  private let lock = NSLock()
  private let now: () -> TimeInterval
  /// A counter that orders reports and events.
  private var clock = 0
  private var visible: [Int: Set<Int>] = [:]
  private var top: [Int: Int] = [:]
  private var eventStamp: [Int: Int] = [:]
  private var rowTops: [Int: [Int: Double]] = [:]
  private var areaTop: [Int: Double] = [:]
  private var geometryStamp: [Int: Int] = [:]
  /// The row whose resting place is the line; row 0 unless a restore scroll targets another.
  private var probeRow: [Int: Int] = [:]
  /// The probe row's current value and when it first had it.
  private var probeValue: [Int: (value: Double, since: TimeInterval)] = [:]
  private var learned: [Int: Double] = [:]
  private var lastLearned: Double?
  /// Positions read from the saved file that have not been applied yet.
  private var restored: [Int: Int] = [:]

  /// `now` is the clock for the hold time, in seconds; the system uptime by default.
  init(now: @escaping () -> TimeInterval = { ProcessInfo.processInfo.systemUptime }) {
    self.now = now
  }

  func appeared(level: Int, row: Int) {
    lock.lock(); defer { lock.unlock() }
    clock += 1
    eventStamp[level] = clock
    visible[level, default: []].insert(row)
    top[level] = visible[level]?.min()
  }

  func disappeared(level: Int, row: Int) {
    lock.lock(); defer { lock.unlock() }
    clock += 1
    eventStamp[level] = clock
    visible[level]?.remove(row)
    rowTops[level]?.removeValue(forKey: row)
    // A list with no row left keeps its last position.
    if let first = visible[level]?.min() { top[level] = first }
  }

  /// A row's cell start, in points from the top of the screen; nil when the
  /// row no longer reports.
  func reportTop(level: Int, row: Int, edge: Double?) {
    lock.lock(); defer { lock.unlock() }
    clock += 1
    geometryStamp[level] = clock
    if let edge = edge, edge.isFinite {
      rowTops[level, default: [:]][row] = edge
    } else {
      rowTops[level]?.removeValue(forKey: row)
    }
    // A level that waits for its restore scroll has no probe row yet.
    guard learned[level] == nil, restored[level] == nil, row == (probeRow[level] ?? 0) else { return }
    let time = now()
    if let current = probeValue[level] {
      if let edge = edge, abs(edge - current.value) < WearScrollTracker.sameValue { return }
      // The value changes: the one that is leaving was the line if it was held long enough.
      if time - current.since >= WearScrollTracker.holdSeconds { learn(level, current.value) }
    }
    if let edge = edge, edge.isFinite, learned[level] == nil {
      probeValue[level] = (edge, time)
    } else {
      probeValue[level] = nil
    }
  }

  /// A scroll to `row` was issued for the level: that row is now the probe, and
  /// what the old probe reported says nothing about the line.
  func scrollIssued(level: Int, row: Int) {
    lock.lock(); defer { lock.unlock() }
    probeRow[level] = row
    probeValue[level] = nil
  }

  private func learn(_ level: Int, _ value: Double) {
    guard learned[level] == nil else { return }
    learned[level] = value
    lastLearned = value
  }

  /// Where the area below the navigation bar starts, in the same space. Used
  /// only while no line has been learned anywhere.
  func reportAreaTop(level: Int, edge: Double) {
    lock.lock(); defer { lock.unlock() }
    if edge.isFinite { areaTop[level] = edge }
  }

  /// Levels above `depth` were popped: their rows and positions are gone. A
  /// line learned in the process stays.
  func forget(levelsAbove depth: Int) {
    lock.lock(); defer { lock.unlock() }
    visible = visible.filter { $0.key <= depth }
    top = top.filter { $0.key <= depth }
    eventStamp = eventStamp.filter { $0.key <= depth }
    rowTops = rowTops.filter { $0.key <= depth }
    areaTop = areaTop.filter { $0.key <= depth }
    geometryStamp = geometryStamp.filter { $0.key <= depth }
    probeRow = probeRow.filter { $0.key <= depth }
    probeValue = probeValue.filter { $0.key <= depth }
    learned = learned.filter { $0.key <= depth }
    restored = restored.filter { $0.key <= depth }
  }

  /// Takes the positions of a restored launch, one per level (nil: none).
  func restore(_ positions: [Int?]) {
    lock.lock(); defer { lock.unlock() }
    restored = [:]
    for (level, row) in positions.enumerated() {
      if let row = row, row > 0 { restored[level] = row }
    }
  }

  /// An open request replaced the restored stack: the saved positions of the
  /// levels above `depth` belong to screens that are no longer there. The
  /// scroll positions of the levels at or below `depth` stay.
  func dropRestored(levelsAbove depth: Int) {
    lock.lock(); defer { lock.unlock() }
    restored = restored.filter { $0.key <= depth }
  }

  func hasRestored(level: Int) -> Bool {
    lock.lock(); defer { lock.unlock() }
    return restored[level] != nil
  }

  /// The saved row of a level, once: a later call returns nil.
  func takeRestored(level: Int) -> Int? {
    lock.lock(); defer { lock.unlock() }
    return restored.removeValue(forKey: level)
  }

  /// The row whose cell start is nearest the line; the lower index on a tie.
  static func nearestRow(to line: Double, tops: [Int: Double]) -> Int? {
    tops.min { a, b in
      let da = abs(a.value - line), db = abs(b.value - line)
      return da != db ? da < db : a.key < b.key
    }?.key
  }

  /// The first row whose cell start is at or below the line, or nil when no row
  /// qualifies.
  static func firstRow(atOrBelow line: Double, tops: [Int: Double]) -> Int? {
    tops.filter { $0.value >= line - edgeTolerance }.min { $0.key < $1.key }?.key
  }

  /// One entry per level up to the highest known; nil where unknown.
  func resolved() -> [Resolved?] {
    lock.lock(); defer { lock.unlock() }
    // A probe value that has been held long enough by now is the line.
    let time = now()
    for (level, current) in probeValue where learned[level] == nil {
      if time - current.since >= WearScrollTracker.holdSeconds { learn(level, current.value) }
    }
    let levels = Set(top.keys).union(restored.keys)
    guard let highest = levels.max() else { return [] }
    return (0...min(highest, WearSnapshot.maxScrollLevels - 1)).map { level in
      if let row = restored[level] { return Resolved(row: row, source: .restored) }
      let line = learned[level] ?? lastLearned
      if let stamp = geometryStamp[level], stamp > (eventStamp[level] ?? 0),
        let tops = rowTops[level]
      {
        if let line = line, let row = WearScrollTracker.nearestRow(to: line, tops: tops) {
          return Resolved(row: row, source: .geometry, line: line)
        }
        if line == nil, let area = areaTop[level],
          let row = WearScrollTracker.firstRow(atOrBelow: area, tops: tops)
        {
          return Resolved(row: row, source: .geometry, line: nil)
        }
      }
      return top[level].map { Resolved(row: $0, source: .appearance, line: line) }
    }
  }

  /// The row per level, as written into the snapshot file.
  func positions() -> [Int?] {
    resolved().map { $0?.row }
  }

  /// The row to scroll to for a saved row, or nil when the list has no such
  /// row (the screen has fewer rows now) or the row is the first.
  static func target(row: Int, rowCount: Int) -> Int? {
    row > 0 && row < rowCount ? row : nil
  }
}

/// The snapshot file: one file in the caches directory, which is not backed
/// up, written atomically and read once.
struct WearSnapshotFile {
  let url: URL

  static func standard() -> WearSnapshotFile {
    let base = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask).first
      ?? URL(fileURLWithPath: NSTemporaryDirectory())
    return WearSnapshotFile(url: base.appendingPathComponent("wear/snapshot.json"))
  }

  /// Replaces the file in one step, so a reader sees the old or the new content.
  @discardableResult
  func write(_ data: Data) -> Bool {
    do {
      try FileManager.default.createDirectory(
        at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
      try data.write(to: url, options: .atomic)
      var values = URLResourceValues()
      values.isExcludedFromBackup = true
      var target = url
      try? target.setResourceValues(values)
      return true
    } catch {
      return false
    }
  }

  /// Reads the file and deletes it, whatever it holds, so a snapshot that
  /// makes the app fail cannot do so twice. Returns the snapshot when it fits.
  func take(now: Date, version: String, build: String) -> WearSnapshot.Restored? {
    guard let data = try? Data(contentsOf: url) else { return nil }
    remove()
    return WearSnapshot.accept(data, now: now, version: version, build: build)
  }

  func remove() {
    try? FileManager.default.removeItem(at: url)
  }
}
