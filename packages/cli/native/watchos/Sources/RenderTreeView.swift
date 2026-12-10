import ImageIO
import SwiftUI
import UIKit
import WatchKit

// The single green accent shared with the wear.js site and the Wear OS shell.
private let brandGreen = Color(red: 77 / 255, green: 240 / 255, blue: 140 / 255)

/// Point size of the three icon steps, matching the dp sizes of the Wear OS shell.
private func iconPointSize(_ size: String?) -> CGFloat {
  switch size {
  case "small": return 16
  case "large": return 36
  default: return 24
  }
}

/// A glyph drawn at a fixed point size. Decorative glyphs (before a label that
/// already names the action) are hidden from VoiceOver; a standalone icon is
/// labelled with its semantic name.
private struct IconGlyph: View {
  let symbol: String
  let name: String
  let pointSize: CGFloat
  var decorative = false

  var body: some View {
    // A glyph with a direction is flipped in a right-to-left layout, as the
    // Wear OS icons of the AutoMirrored group are. The .forward and .backward
    // symbols flip by themselves; the others are flipped here
    // (mirrorsInRightToLeft).
    if decorative {
      Image(systemName: symbol)
        .font(.system(size: pointSize))
        .flipsForRightToLeftLayoutDirection(mirrorsInRightToLeft(name))
        .accessibilityHidden(true)
    } else {
      Image(systemName: symbol)
        .font(.system(size: pointSize))
        .flipsForRightToLeftLayoutDirection(mirrorsInRightToLeft(name))
        .accessibilityLabel(name.replacingOccurrences(of: "-", with: " "))
    }
  }
}

/// Size of the glyph before the label of a button or a list row.
private let inlineIconSize: CGFloat = 18

/// Decodes the images bundled in the app's `app/` folder (copied there by
/// `wear sync`), downsampled with ImageIO so that the decoded picture is no
/// wider than the screen, and keeps the most recently drawn ones
/// (WearLruCache). The files are limited to 1 MB and 1024 pixels on the longer
/// side at sync. A source that is rejected, missing or undecodable is
/// remembered as a failure, reported once in debug builds, and drawn as a
/// placeholder without being read again. Decoding happens on the first draw,
/// on the main thread.
final class BundledImages {
  static let shared = BundledImages()

  /// Failures kept so they are not retried; beyond this, a new failure is
  /// still reported but not remembered.
  private static let failureLimit = 64

  private let lock = NSLock()
  private let images = WearLruCache<String, UIImage>()
  private var failures = Set<String>()

  func image(for src: String) -> UIImage? {
    lock.lock()
    defer { lock.unlock() }
    if let cached = images.value(for: src) { return cached }
    if failures.contains(src) { return nil }

    var reason: String?
    // The rule runs before any path is built from the source.
    if !isBundledImageSource(src) {
      reason = "the source is not a path under assets/"
    } else if let root = Bundle.main.resourcePath {
      let file = (root as NSString).appendingPathComponent("app/" + src)
      if let decoded = Self.decode(file) {
        images.insert(decoded, for: src)
        return decoded
      }
      reason = "the file is missing or cannot be decoded"
    } else {
      reason = "the app bundle has no resource folder"
    }
#if DEBUG
    // Release builds print nothing about the app's files.
    print("[wear] image \(src): \(reason ?? "failed")")
#endif
    if failures.count < BundledImages.failureLimit { failures.insert(src) }
    return nil
  }

  /// The picture of `file` with its orientation applied, decoded at most as many
  /// pixels wide as the screen (CGImageSourceCreateThumbnailAtIndex bounds the
  /// longer side, so the bound is scaled for a portrait picture).
  private static func decode(_ file: String) -> UIImage? {
    let options = [kCGImageSourceShouldCache: false] as CFDictionary
    guard let source = CGImageSourceCreateWithURL(URL(fileURLWithPath: file) as CFURL, options),
      let properties = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any],
      let pixelWidth = properties[kCGImagePropertyPixelWidth] as? Int,
      let pixelHeight = properties[kCGImagePropertyPixelHeight] as? Int
    else {
      return nil
    }
    // EXIF orientations 5 to 8 turn the picture a quarter: its width is the stored height.
    let turned = ((properties[kCGImagePropertyOrientation] as? Int) ?? 1) >= 5
    let screen = WKInterfaceDevice.current().screenBounds.width * WKInterfaceDevice.current().screenScale
    let longer = wearThumbnailMaxPixels(
      width: turned ? pixelHeight : pixelWidth, height: turned ? pixelWidth : pixelHeight,
      screenWidth: Int(screen.rounded(.up)))
    let thumbnail = [
      kCGImageSourceCreateThumbnailFromImageAlways: true,
      kCGImageSourceCreateThumbnailWithTransform: true,
      kCGImageSourceShouldCacheImmediately: true,
      kCGImageSourceThumbnailMaxPixelSize: longer,
    ] as [CFString: Any] as CFDictionary
    guard let image = CGImageSourceCreateThumbnailAtIndex(source, 0, thumbnail) else { return nil }
    return UIImage(cgImage: image)
  }
}

/// A picture of the app bundle. The box is the row's width and either the
/// image's own aspect ratio or, with a height, that height (`contain` shows the
/// whole picture, `cover` fills the box and crops). Without `alt` the image is
/// decorative and hidden from VoiceOver. Values outside the schema's ranges are
/// clamped so a malformed payload cannot size a view beyond them.
private struct BundledImageView: View {
  @WearDimmed private var isLuminanceReduced
  let src: String
  let alt: String?
  let height: Double?
  let fit: String?
  let radius: Double?
  /// In a row the box is as wide as the picture at its height, which is the
  /// width the row lays it out by; a row holds an image only with a height.
  var inRow = false

  var body: some View {
    if let image = BundledImages.shared.image(for: src) {
      framed(image)
        .clipShape(RoundedRectangle(cornerRadius: min(max(radius ?? 0, 0), 32), style: .continuous))
        // Dimmed with the screen, as Apple asks of images in Always On.
        .opacity(isLuminanceReduced ? 0.5 : 1)
        .modifier(ImageAccessibility(alt: alt))
    } else {
      // Same treatment as a node this shell cannot draw, with the file name.
      Text("unsupported: image \((src as NSString).lastPathComponent)")
        .font(.caption2)
        .foregroundStyle(.secondary)
    }
  }

  @ViewBuilder
  private func framed(_ image: UIImage) -> some View {
    if inRow, let height = height, image.size.height > 0 {
      let boxHeight = min(max(height, 16), 200)
      Image(uiImage: image)
        .resizable()
        .frame(width: boxHeight * image.size.width / image.size.height, height: boxHeight)
    } else if let height = height {
      Color.clear
        .frame(maxWidth: .infinity)
        .frame(height: min(max(height, 16), 200))
        .overlay(
          Image(uiImage: image)
            .resizable()
            .aspectRatio(contentMode: fit == "cover" ? .fill : .fit)
        )
        .clipped()
    } else {
      Image(uiImage: image)
        .resizable()
        .aspectRatio(contentMode: .fit)
        .frame(maxWidth: .infinity)
    }
  }
}

private struct ImageAccessibility: ViewModifier {
  let alt: String?

  func body(content: Content) -> some View {
    if let alt = alt {
      content.accessibilityLabel(alt).accessibilityAddTraits(.isImage)
    } else {
      content.accessibilityHidden(true)
    }
  }
}

/// A colour toned down for the dimmed screen: the system lowers the
/// brightness, and accents are drawn at a lower opacity on top of that
/// (developer.apple.com/documentation/watchos-apps/designing-your-app-for-the-always-on-state).
private func dimmedTone(_ color: Color) -> Color {
  color.opacity(0.7)
}

/// A node's dimmed hint. `hide` keeps the node's space and draws nothing
/// there, also for VoiceOver. `placeholder` is drawn by NodeView: "--" in
/// place of the value of a text or a metric (dimmedNode).
private struct DimmedHint: ViewModifier {
  let hint: String?
  @WearDimmed private var isLuminanceReduced

  @ViewBuilder
  func body(content: Content) -> some View {
    switch hint {
    // A branch: with only the value of accessibilityHidden changed, the
    // element stays in the accessibility tree.
    case "hide" where isLuminanceReduced:
      content
        .hidden()
        .accessibilityHidden(true)
    default:
      content
    }
  }
}

/// A filled surface (a list row, a card, a chip): the fill while the screen
/// is on, a thin outline on black while it is dimmed, so the dimmed screen
/// stays mostly black ("stroked outlines and dimmed interiors", Apple's
/// Always On guidance).
private struct DimmableSurface<S: Shape>: ViewModifier {
  let shape: S
  let fill: Color
  /// The outline's colour; a light grey without one.
  var outline: Color? = nil
  @WearDimmed private var isLuminanceReduced

  @ViewBuilder
  func body(content: Content) -> some View {
    if isLuminanceReduced {
      content.overlay(shape.stroke(outline ?? Color.white.opacity(0.35), lineWidth: 1.5))
    } else {
      content.background(fill, in: shape)
    }
  }
}

/// The bordered button style while the screen is on; while it is dimmed the
/// same label with an outline in the button's colour (DimmedButtonStyle).
private struct ButtonSurface: ViewModifier {
  let outline: Color
  let capsule: Bool
  @WearDimmed private var isLuminanceReduced

  @ViewBuilder
  func body(content: Content) -> some View {
    if isLuminanceReduced {
      content.buttonStyle(DimmedButtonStyle(outline: outline, capsule: capsule))
    } else {
      content.buttonStyle(.bordered)
    }
  }
}

/// A button drawn as an outline on black, about the height of a bordered
/// button, so the rows keep their places when the screen dims.
private struct DimmedButtonStyle: ButtonStyle {
  let outline: Color
  let capsule: Bool

  func makeBody(configuration: Configuration) -> some View {
    configuration.label
      .padding(.horizontal, 12)
      .frame(minHeight: capsule ? 40 : 44)
      .frame(maxWidth: .infinity)
      .overlay(
        RoundedRectangle(cornerRadius: capsule ? 20 : 12, style: .continuous)
          .stroke(outline, lineWidth: 1.5))
  }
}

/// The timeline view's schedule for the dimmed screen (WearDisplay.dates).
struct WearDimmedSchedule: TimelineSchedule {
  let updates: String

  func entries(from startDate: Date, mode: TimelineScheduleMode) -> UnfoldFirstSequence<Date> {
    WearDisplay.dates(from: startDate, updates: updates)
  }
}

/// Renders the @wearjs/ui render tree with native watch idioms.
struct RenderTreeView: View {
  @ObservedObject var model: RenderModel
  @Environment(\.isLuminanceReduced) private var isLuminanceReduced

  var body: some View {
    Group {
      if model.incompatibleProtocol != nil {
        // Checked first: a bridge mismatch arrives before any payload.
        MismatchScreen(text: model.mismatchText)
      } else if model.payload != nil {
        // An app that is not active draws only through a timeline view (the
        // dimmed always-on screen): each minute it draws the latest render,
        // each second for an app with background runtime (a workout or audio
        // session), as the script is told (WearDisplay.updates)
        // (developer.apple.com/documentation/watchos-apps/designing-your-app-for-the-always-on-state).
        // Always present, so the stack keeps its identity when the screen dims.
        TimelineView(WearDimmedSchedule(updates: model.dimmedUpdates)) { _ in
          // Mirrors the JS stack so the system back button and edge swipe pop it.
          NavigationStack(
            path: Binding(get: { model.path }, set: { model.userSetPath($0) })
          ) {
            LevelView(model: model, level: 0)
              .modifier(ForcedDimming(model: model))
              .navigationDestination(for: Int.self) { level in
                LevelView(model: model, level: level)
                  .modifier(ForcedDimming(model: model))
              }
          }
        }
      } else {
        ProgressView()
      }
    }
    // The development channel's dimmed screen: what the system sets in Always
    // On, the reduced luminance and the privacy redaction.
    .environment(\.isLuminanceReduced, isLuminanceReduced || model.forcedDimmed)
    .redacted(reason: model.forcedDimmed ? .privacy : [])
  }
}

/// The development channel's dimmed screen inside the navigation stack, whose
/// screens take the reduced luminance from the system, not from the views
/// around the stack. The system sets its own value again below some views
/// (a button's label, a row's children), so the shell's drawing reads
/// WearDimmed, which also holds the channel's value in a key of its own.
private struct ForcedDimming: ViewModifier {
  @ObservedObject var model: RenderModel
  @Environment(\.isLuminanceReduced) private var isLuminanceReduced

  func body(content: Content) -> some View {
    content
      .environment(\.isLuminanceReduced, isLuminanceReduced || model.forcedDimmed)
      .environment(\.wearForcedDimmed, model.forcedDimmed)
  }
}

private struct WearForcedDimmedKey: EnvironmentKey {
  static let defaultValue = false
}

extension EnvironmentValues {
  /// The development channel's dimmed screen (RenderModel.forcedDimmed).
  var wearForcedDimmed: Bool {
    get { self[WearForcedDimmedKey.self] }
    set { self[WearForcedDimmedKey.self] = newValue }
  }
}

/// Whether the screen is dimmed: the system's reduced luminance, or the
/// development channel's dimmed screen. What the shell draws differently while
/// dimmed reads this, not the system's value alone.
@propertyWrapper
struct WearDimmed: DynamicProperty {
  @Environment(\.isLuminanceReduced) private var system
  @Environment(\.wearForcedDimmed) private var forced

  var wrappedValue: Bool { system || forced }
}

/// Shown instead of the app when the script and this shell speak different
/// versions of a protocol. The debug text is long, so it scrolls.
private struct MismatchScreen: View {
  let text: String

  var body: some View {
    ScrollView {
      Text(text)
        .font(.caption2)
        .multilineTextAlignment(.center)
        .frame(maxWidth: .infinity)
        .padding()
    }
    .accessibilityIdentifier("wear-mismatch")
  }
}

/// One stack level. It keeps the latest payload cached for its level and
/// updates in place when that level re-renders, so a covered screen keeps its
/// scroll position and a popping one does not blank during its transition.
private struct LevelView: View {
  @ObservedObject var model: RenderModel
  let level: Int
  @State private var shown: RenderPayload?
  @WearDimmed private var isLuminanceReduced
  @Environment(\.accessibilityReduceMotion) private var reduceMotion
  /// The dimmed state of the frame drawn before: the frame the state changes
  /// in reads the earlier one, so it draws at once whichever way it changes.
  @State private var wasDimmed = false

  var body: some View {
    Group {
      if let payload = shown ?? (level < model.levels.count ? model.levels[level] : nil) {
        ScreenScroll(payload: payload, model: model, level: level)
      } else {
        ProgressView()
      }
    }
    .environment(
      \.wearAnimates,
      WearAnimationGate.allows(
        payloadMoves: model.moves, dimmed: isLuminanceReduced, wasDimmed: wasDimmed,
        reduceMotion: reduceMotion)
    )
    .onChange(of: isLuminanceReduced) { wasDimmed = $0 }
    .onReceive(model.$levels) { levels in
      if level < levels.count { shown = levels[level] }
    }
  }
}

private struct WearAnimatesKey: EnvironmentKey {
  static let defaultValue = false
}

private extension EnvironmentValues {
  /// Whether a change drawn in this frame may move (WearAnimationGate.allows), set
  /// by each level from its payload, the dimmed state and Reduce Motion.
  var wearAnimates: Bool {
    get { self[WearAnimatesKey.self] }
    set { self[WearAnimatesKey.self] = newValue }
  }
}

/// The motion hint on a value. A change of the payload's value (`value`; nil
/// without the hint) is drawn with `transition` inside an animation scoped to
/// this view and to that value (animation(_:value:), "Applies the given
/// animation to this view when the specified value changes"), never around
/// the whole render, whose navigation path must not animate with it. The
/// content transition takes effect only inside an animation
/// (developer.apple.com/documentation/swiftui/view/contenttransition(_:)), so
/// a change the motion gate stops (wearAnimates) is drawn at once. VoiceOver
/// reads the new value at once.
private struct ValueMotion: ViewModifier {
  let value: String?
  let transition: ContentTransition
  @Environment(\.wearAnimates) private var motion

  @ViewBuilder
  func body(content: Content) -> some View {
    if let value = value {
      content
        .contentTransition(transition)
        .animation(motion ? .default : nil, value: value)
    } else {
      content
    }
  }
}

/// One row of a screen. The items of a top-level list are rows of their own,
/// so the Digital Crown ticks once per item, as it does in a system list.
private struct ScreenRow {
  enum Content {
    /// A node with its dimmed hint.
    case node(BodyNode, hint: String?)
    /// An item of a list at the top of the body, with the list's dimmed hint.
    case item(ListItem, onSelect: String?, hint: String?)
    /// Consecutive chips: one row that scrolls sideways.
    case chips([IdentifiedNode])
  }

  /// The row's position on the screen: what scroll tracking and the saved
  /// scroll position count in.
  let index: Int
  /// The row's identity across renders: the identity of its node, of the
  /// first chip of a run, or of its list followed by "/" and the item's.
  let identity: String
  let content: Content
}

private func isChip(_ node: BodyNode) -> Bool {
  if case .chip = node { return true }
  return false
}

/// Consecutive nodes drawn as one row, identified by its first node.
private struct NodeRun {
  let nodes: [IdentifiedNode]
  var identity: String { nodes[0].identity }
  var first: BodyNode { nodes[0].node }
}

/// Groups consecutive chip nodes into runs; every other node is a run of its own.
private func nodeRuns(_ body: [IdentifiedNode]) -> [NodeRun] {
  var runs: [[IdentifiedNode]] = []
  for node in body {
    if isChip(node.node), let last = runs.last, let first = last.first, isChip(first.node) {
      runs[runs.count - 1].append(node)
    } else {
      runs.append([node])
    }
  }
  return runs.map { NodeRun(nodes: $0) }
}

/// A list item with its identity within its list.
private struct IdentifiedItem {
  let identity: String
  let item: ListItem
}

private func identifiedItems(_ items: [ListItem]) -> [IdentifiedItem] {
  zip(itemIdentities(items), items).map { IdentifiedItem(identity: $0, item: $1) }
}

private func screenRows(_ body: [KeyedNode]) -> [ScreenRow] {
  var rows: [(identity: String, content: ScreenRow.Content)] = []
  for run in nodeRuns(identified(body)) {
    if isChip(run.first) {
      rows.append((run.identity, .chips(run.nodes)))
    } else if case let .list(items, onSelect) = run.first {
      for entry in identifiedItems(items) {
        rows.append(
          (
            run.identity + "/" + entry.identity,
            .item(entry.item, onSelect: onSelect, hint: run.nodes[0].dimmed)
          ))
      }
    } else {
      rows.append((run.identity, .node(run.first, hint: run.nodes[0].dimmed)))
    }
  }
  let identities = uniqueIdentities(rows.map { $0.identity })
  return rows.enumerated().map { index, row in
    ScreenRow(index: index, identity: identities[index], content: row.content)
  }
}

/// The top edge of a row's cell, in screen coordinates.
private struct WearRowTopKey: PreferenceKey {
  static var defaultValue: Double? { nil }
  static func reduce(value: inout Double?, nextValue: () -> Double?) {
    value = nextValue() ?? value
  }
}

/// Where the list's visible area starts under the navigation bar, in screen
/// coordinates.
private struct WearAreaTopKey: PreferenceKey {
  static var defaultValue: Double { 0 }
  static func reduce(value: inout Double, nextValue: () -> Double) {
    value = nextValue()
  }
}

/// One screen's scrollable content plus its title. Rendered at both the
/// navigation root and the pushed destination so the current screen shows
/// with a working native back affordance.
private struct ScreenScroll: View {
  let payload: RenderPayload
  let model: RenderModel
  /// The stack level this screen is drawn at (0 for the root).
  let level: Int
  /// The payload's rows with their identities, computed once per payload.
  private let rows: [ScreenRow]
  /// A restored launch draws the top screen hidden until it has been scrolled to
  /// its saved row, so the list does not show its first rows for a frame.
  @State private var held: Bool
  /// A scroll to the saved row has been scheduled.
  @State private var scrolling = false

  init(payload: RenderPayload, model: RenderModel, level: Int) {
    self.payload = payload
    self.model = model
    self.level = level
    rows = screenRows(payload.screen.body)
    _held = State(initialValue: model.isTopLevel(level) && model.scroll.hasRestored(level: level))
  }

  var body: some View {
    // ScrollViewReader and scrollTo(_:anchor:) are available from watchOS 7;
    // the modifiers that read or set a scroll position by id need watchOS 10 or later, and the deployment target is 9.
    ScrollViewReader { proxy in
      // A List rather than a ScrollView: the system plays Digital Crown detents
      // as list rows scroll by, and plays none for a plain scroll view
      // (developer.apple.com/design/human-interface-guidelines/digital-crown).
      List {
        // A row keeps its identity across renders when the payload keys its
        // node (or the item's id): an inserted, removed or moved keyed row is
        // an insertion, removal or move to SwiftUI, and the other rows keep
        // their state. The identity is also what scrollTo addresses; the
        // index is what scroll tracking counts.
        ForEach(rows, id: \.identity) { row in
          let index = row.index
          rowContent(row)
            .frame(maxWidth: .infinity)
            // Rows draw their own backgrounds, the same as inside a card.
            .listRowBackground(Color.clear)
            .listRowInsets(insets(for: row))
            // Which rows are on screen is recorded in a plain object, so
            // scrolling does not change any state the view reads.
            .onAppear { track(index, visible: true) }
            .onDisappear { track(index, visible: false) }
            // Where the row's cell starts, in screen coordinates, the same
            // space the line under the navigation bar is measured in, so the
            // two compare however the system lays the list out. The
            // background does not take part in layout, and the value goes
            // to a plain object, so scrolling changes no state of the view.
            .background(
              GeometryReader { geometry in
                Color.clear.preference(
                  key: WearRowTopKey.self,
                  value: Double(geometry.frame(in: .global).minY)
                    - Double(insets(for: row).top))
              }
            )
            .onPreferenceChange(WearRowTopKey.self) { edge in
              guard model.isTopLevel(level) else { return }
              model.scroll.reportTop(level: level, row: index, edge: edge)
            }
        }
      }
      // The same frame as the list. Its top edge plus its top safe-area inset
      // is where the navigation bar ends, whether the system lays the list out
      // below the bar (no inset) or under it (an inset as high as the bar);
      // that is where scrollTo(_:anchor: .top) puts a row.
      .background(
        GeometryReader { geometry in
          Color.clear.preference(
            key: WearAreaTopKey.self,
            value: Double(geometry.frame(in: .global).minY) + Double(geometry.safeAreaInsets.top))
        }
      )
      .onPreferenceChange(WearAreaTopKey.self) { edge in
        model.scroll.reportAreaTop(level: level, edge: edge)
      }
      // Short rows (a divider, a caption) keep their own height.
      .environment(\.defaultMinListRowHeight, 1)
      .opacity(held ? 0 : 1)
      .onAppear { restoreScroll(proxy) }
      // Safety net: the list is never left hidden if the scroll does not run.
      .task(id: held) {
        guard held else { return }
        try? await Task.sleep(nanoseconds: 700_000_000)
        held = false
      }
    }
    .navigationTitle(payload.screen.title ?? "")
  }

  /// A covered screen keeps what it recorded: its rows leave the screen when
  /// another is pushed, which says nothing about where it was scrolled to.
  private func track(_ row: Int, visible: Bool) {
    guard model.isTopLevel(level) else { return }
    if visible {
      model.scroll.appeared(level: level, row: row)
    } else {
      model.scroll.disappeared(level: level, row: row)
    }
  }

  /// Scrolls to the row saved for this level, once, when the level is on
  /// screen. The saved position is a row index; the list scrolls to the
  /// identity of the row at that index. A saved row the screen no longer has
  /// leaves the list at the top.
  private func restoreScroll(_ proxy: ScrollViewProxy) {
    guard model.isTopLevel(level), let saved = model.scroll.takeRestored(level: level) else {
      if !scrolling { held = false }
      return
    }
    guard let row = WearScrollTracker.target(row: saved, rowCount: rows.count) else {
      held = false
      return
    }
    // The list has its rows after this turn of the run loop.
    scrolling = true
    // The row the list puts at its resting place is now the probe for the line.
    model.scroll.scrollIssued(level: level, row: row)
    let identity = rows[row].identity
    DispatchQueue.main.async {
      var transaction = Transaction(animation: nil)
      transaction.disablesAnimations = true
      withTransaction(transaction) { proxy.scrollTo(identity, anchor: .top) }
      held = false
    }
  }

  @ViewBuilder
  private func rowContent(_ row: ScreenRow) -> some View {
    switch row.content {
    case let .node(node, hint):
      NodeView(node: node, model: model, renderId: payload.renderId, hint: hint)
    case let .item(item, onSelect, hint):
      ListItemButton(item: item, onSelect: onSelect, model: model, renderId: payload.renderId)
        .modifier(DimmedHint(hint: hint))
    case let .chips(chips):
      ChipRow(chips: chips, model: model, renderId: payload.renderId)
    }
  }

  private func insets(for row: ScreenRow) -> EdgeInsets {
    switch row.content {
    case .item: return EdgeInsets(top: 3, leading: 6, bottom: 3, trailing: 6)
    case .node, .chips: return EdgeInsets(top: 6, leading: 6, bottom: 6, trailing: 6)
    }
  }
}

/// One list item: a full-width capsule that sends its id when tapped.
private struct ListItemButton: View {
  let item: ListItem
  let onSelect: String?
  let model: RenderModel
  let renderId: Int

  var body: some View {
    Button {
      if let onSelect = onSelect {
        model.send(handlerId: onSelect, value: item.id, renderId: renderId)
      }
    } label: {
      HStack(spacing: 8) {
        // A name this shell does not know leaves the row without a glyph.
        if let name = item.icon, let symbol = symbolName(for: name) {
          IconGlyph(symbol: symbol, name: name, pointSize: inlineIconSize, decorative: true)
        }
        VStack(alignment: .leading, spacing: 1) {
          Text(item.label).fontWeight(.medium)
          if let detail = item.detail {
            Text(detail).font(.caption2).foregroundStyle(.secondary)
          }
        }
      }
      .frame(maxWidth: .infinity, alignment: .leading)
      .padding(.vertical, 10)
      .padding(.horizontal, 14)
      .modifier(DimmableSurface(shape: Capsule(), fill: Color.white.opacity(0.12)))
    }
    .buttonStyle(.plain)
  }
}

/// The slider row: SwiftUI's Slider (watchOS 6.0+,
/// developer.apple.com/documentation/swiftui/slider) over the step index, so the
/// value sent is the exact decimal text of a grid value (see StepGrid). On watchOS
/// the system draws a bar with decrease and increase buttons
/// (developer.apple.com/design/human-interface-guidelines/sliders).
/// Digital Crown: no crown handler is attached here and the List keeps the crown
/// for scrolling. Whether a Slider takes the crown while it is focused, and the
/// haptics it plays, are decided by the system and are not described on the
/// Slider page or in the crown guidelines
/// (developer.apple.com/design/human-interface-guidelines/digital-crown); not confirmed.
private struct SliderRow: View {
  let grid: StepGrid
  let value: Double
  let label: String?
  let tint: Color
  let send: (String) -> Void
  /// The index the control shows; follows the payload when a render changes it.
  @State private var index = 0

  var body: some View {
    let current = grid.index(of: value)
    let highest = grid.highest ?? 0
    let name = label ?? "Slider"
    VStack(alignment: .leading, spacing: 2) {
      if let label = label {
        Text(label).font(.caption2).foregroundStyle(.secondary)
      }
      if highest < 1 {
        // A range without a second value cannot be moved.
        Text(StepGrid.display(value))
      } else {
        Slider(
          value: Binding(
            get: { Double(index) },
            set: { newValue in
              let next = Int(newValue.rounded())
              guard next != index else { return }
              index = next
              send(grid.text(at: next))
            }),
          in: 0...Double(highest),
          step: 1
        )
        .tint(tint)
        .accessibilityLabel(name)
        .accessibilityValue(StepGrid.display(value))
        .accessibilityIdentifier("wear-slider:" + name)
      }
    }
    .onAppear { index = current }
    .onChange(of: current) { index = $0 }
  }
}

/// The stepper row: SwiftUI's Stepper with increment and decrement closures
/// (watchOS 9.0+, developer.apple.com/documentation/swiftui/stepper), so the value
/// sent is computed here from the step index and never by the control. A closure
/// that is nil at a bound disables that button. The Human Interface Guidelines page
/// for steppers says the control is not supported in watchOS
/// (developer.apple.com/design/human-interface-guidelines/steppers) while the
/// SwiftUI type is available from watchOS 9; the shell uses the type.
/// Digital Crown: no crown handler is attached here and the List keeps the crown
/// for scrolling; what a focused Stepper does with the crown is not documented on
/// the pages above and is not confirmed.
private struct StepperRow: View {
  let grid: StepGrid
  let value: Double
  let label: String?
  let unit: String?
  let send: (String) -> Void

  var body: some View {
    let k = grid.index(of: value)
    let name = label ?? "Stepper"
    let shown = StepGrid.display(value) + (unit.map { " " + $0 } ?? "")
    Stepper(
      label: {
        VStack(alignment: .leading, spacing: 1) {
          if let label = label {
            Text(label).font(.caption2).foregroundStyle(.secondary)
          }
          Text(shown).fontWeight(.semibold)
        }
      },
      onIncrement: grid.highest.map { k >= $0 } == true ? nil : { send(grid.text(at: k + 1)) },
      onDecrement: grid.lowest.map { k <= $0 } == true ? nil : { send(grid.text(at: k - 1)) }
    )
    .accessibilityElement(children: .contain)
    .accessibilityLabel(name)
    .accessibilityValue(shown)
    .accessibilityIdentifier("wear-stepper:" + name)
  }
}

/// The height of a picker's wheel.
private let pickerWheelHeight: CGFloat = 84

/// A wheel of a picker's surface: the picker's identity (in its group, or its
/// handler id on its own), its label, its values, the payload's value, and
/// how a choice is sent.
private struct SurfaceWheel {
  let identity: String
  let label: String
  let column: PickerColumn
  let value: String
  let send: (String) -> Void
}

/// The text a picker's field shows for it: the value the payload holds, or
/// nothing for a picker without values.
private func pickerShown(_ column: PickerColumn, _ value: String) -> String {
  column.count == 0 ? "" : column.text(at: column.index(of: value) ?? 0)
}

/// The field of a picker, or of a picker group, in the screen: a button with
/// the label and, under it, the value the payload holds. A tap opens the
/// surface (PickerSurface) in a sheet (sheet(isPresented:onDismiss:content:),
/// watchOS 6.0+,
/// developer.apple.com/documentation/swiftui/view/sheet(ispresented:ondismiss:content:)).
/// A field without a wheel cannot be opened.
private struct PickerField: View {
  let label: String
  let shown: String
  let wheels: [SurfaceWheel]
  let separator: String?
  @State private var open = false

  var body: some View {
    Button {
      open = true
    } label: {
      VStack(alignment: .leading, spacing: 1) {
        Text(label).font(.caption2).foregroundStyle(.secondary)
        Text(shown).fontWeight(.semibold)
      }
      .frame(maxWidth: .infinity, alignment: .leading)
    }
    .disabled(wheels.isEmpty)
    .accessibilityIdentifier("wear-picker:" + label)
    .sheet(isPresented: $open) {
      PickerSurface(label: label, wheels: wheels, separator: separator) { open = false }
    }
  }
}

/// The field of an input node: SwiftUI's TextFieldLink (watchOS 9.0+), "a
/// control that requests text input from the user when pressed"
/// (developer.apple.com/documentation/swiftui/textfieldlink). A tap opens the
/// system's text input: dictation, Scribble, or a keyboard where the watch has
/// one (support.apple.com/guide/watch/apdaf7837856/watchos), with the
/// placeholder as its prompt. Its onSubmit runs "when text input has been
/// accepted and dismissed", so the field sends one action per confirm, with
/// the text as `inputText` makes it; the system's input has no length limit
/// of its own. The field shows the label above the value, or the placeholder
/// in the secondary style while the value is empty, at most two lines of it.
/// VoiceOver reads the label, or the placeholder without one, as the name and
/// the value as the value.
private struct InputField: View {
  let value: String
  let placeholder: String?
  let label: String?
  let send: (String) -> Void

  var body: some View {
    TextFieldLink(prompt: placeholder.map { Text($0) }) {
      VStack(alignment: .leading, spacing: 1) {
        if let label = label {
          Text(label).font(.caption2).foregroundStyle(.secondary).lineLimit(1)
        }
        if value.isEmpty {
          Text(placeholder ?? "").foregroundStyle(.secondary).lineLimit(2)
        } else {
          Text(value).fontWeight(.semibold).lineLimit(2)
        }
      }
      .frame(maxWidth: .infinity, alignment: .leading)
    } onSubmit: { text in
      send(text)
    }
    .accessibilityIdentifier("wear-input:" + (label ?? placeholder ?? ""))
    .accessibilityLabel(label ?? placeholder ?? "")
    .accessibilityValue(value)
  }
}

/// A picker group in the screen: one field with the group's label and the
/// value each picker shows, joined by the separator (a space without one; a
/// picker without values keeps its place with an empty part), and under it
/// each child the group cannot hold, drawn as unsupported. Its surface has a
/// wheel for each picker with values.
private struct PickerGroupField: View {
  let label: String
  let separator: String?
  let children: [KeyedNode]
  let model: RenderModel
  let renderId: Int

  var body: some View {
    let parts = pickers()
    VStack(alignment: .leading, spacing: 2) {
      PickerField(
        label: label, shown: parts.shown.joined(separator: separator ?? " "), wheels: parts.wheels,
        separator: separator)
      ForEach(parts.others, id: \.identity) { child in
        NodeView(node: child.node, model: model, renderId: renderId, hint: child.dimmed)
      }
    }
  }

  private func pickers() -> (shown: [String], wheels: [SurfaceWheel], others: [IdentifiedNode]) {
    var shown: [String] = []
    var wheels: [SurfaceWheel] = []
    var others: [IdentifiedNode] = []
    for child in layoutChildren("pickerGroup", identified(children)) {
      guard
        case let .picker(name, options, lower, upper, step, minDigits, unit, value, onChange) =
          child.node
      else {
        others.append(child)
        continue
      }
      let column = PickerColumn(
        options: options, min: lower, max: upper, step: step, minDigits: minDigits, unit: unit)
      shown.append(pickerShown(column, value))
      if column.count > 0 {
        wheels.append(
          SurfaceWheel(
            identity: child.identity, label: name, column: column, value: value,
            send: { model.send(handlerId: onChange, value: $0, renderId: renderId) }))
      }
    }
    return (shown, wheels, others)
  }
}

/// The surface of a picker or a picker group, in the sheet its field opens:
/// the label, the wheels side by side with the separator between them, and a
/// confirm button. Each wheel is SwiftUI's Picker in the wheel style (Picker
/// and WheelPickerStyle, watchOS 6.0+,
/// developer.apple.com/documentation/swiftui/pickerstyle/wheel) over the
/// indices of its values (PickerColumn), its label kept as the accessible
/// name (labelsHidden,
/// developer.apple.com/documentation/swiftui/view/labelshidden()). The shell
/// attaches no focus handling and no crown handler to the wheels, and does not
/// read `wrap`. The surface keeps each wheel's value, from the payload's at
/// the opening on, so a render that arrives while the sheet is open does not
/// move a wheel; when a render changes a picker's values, its wheel keeps its
/// value by id or by number. Confirm sends one action for each wheel whose
/// resting value is not the payload's, with the handlers and render of the
/// latest payload, and closes the sheet; the sheet's own close button closes
/// it without an action.
private struct PickerSurface: View {
  let label: String
  let wheels: [SurfaceWheel]
  let separator: String?
  let close: () -> Void
  /// The value of each wheel, by the wheel's identity; set once per opening.
  @State private var chosen: [String: String]

  init(label: String, wheels: [SurfaceWheel], separator: String?, close: @escaping () -> Void) {
    self.label = label
    self.wheels = wheels
    self.separator = separator
    self.close = close
    _chosen = State(
      initialValue: Dictionary(
        wheels.map { ($0.identity, $0.value) }, uniquingKeysWith: { first, _ in first }))
  }

  var body: some View {
    VStack(spacing: 2) {
      Text(label).font(.caption2).foregroundStyle(.secondary).lineLimit(1)
      HStack(spacing: 2) {
        ForEach(wheels, id: \.identity) { wheel in
          if wheel.identity != wheels.first?.identity, let separator = separator {
            Text(separator).font(.title3).fontWeight(.semibold).accessibilityHidden(true)
          }
          Picker(
            wheel.label,
            selection: Binding(
              get: { resting(wheel) },
              set: { chosen[wheel.identity] = wheel.column.value(at: $0) })
          ) {
            ForEach(0..<wheel.column.count, id: \.self) { index in
              Text(wheel.column.text(at: index)).tag(index)
            }
          }
          .pickerStyle(.wheel)
          .labelsHidden()
          .frame(height: pickerWheelHeight)
          .accessibilityIdentifier("wear-picker-surface:" + wheel.label)
        }
      }
      Button {
        confirm()
      } label: {
        Image(systemName: "checkmark")
      }
      .accessibilityIdentifier("wear-picker-confirm")
    }
  }

  /// The index the wheel shows: its kept value, or the payload's for a wheel
  /// that a render added while the sheet is open.
  private func resting(_ wheel: SurfaceWheel) -> Int {
    wheel.column.index(of: chosen[wheel.identity] ?? wheel.value) ?? 0
  }

  private func confirm() {
    for wheel in wheels {
      if let sent = wheel.column.sends(resting: resting(wheel), payload: wheel.value) {
        wheel.send(sent)
      }
    }
    close()
  }
}

/// A button inside a row is a capsule.
private struct CapsuleInRow: ViewModifier {
  let enabled: Bool

  func body(content: Content) -> some View {
    if enabled {
      content.buttonBorderShape(.capsule)
    } else {
      content
    }
  }
}

/// The screen's primary action answers Double Tap: handGestureShortcut is
/// watchOS 11 and later (developer.apple.com/documentation/watchOS-Apps/enabling-double-tap),
/// so older watches keep the plain button.
private struct PrimaryActionShortcut: ViewModifier {
  let enabled: Bool

  func body(content: Content) -> some View {
    if #available(watchOS 11.0, *) {
      content.handGestureShortcut(.primaryAction, isEnabled: enabled)
    } else {
      content
    }
  }
}

/// A run of chips: a horizontal ScrollView of capsule buttons, because SwiftUI at
/// watchOS 9 has no wrapping layout without custom layout code. Each chip has an
/// explicit plain button style so one tap in a list row fires one chip, and the
/// selected chip is filled with the accent and carries the selected trait.
private struct ChipRow: View {
  let chips: [IdentifiedNode]
  let model: RenderModel
  let renderId: Int
  @WearDimmed private var isLuminanceReduced

  /// The app theme's accent when it sets one, else the brand default.
  private var accent: Color {
    if let hex = model.payload?.theme?["accent"], let themed = Color(wearHex: hex) { return themed }
    return brandGreen
  }

  var body: some View {
    ScrollView(.horizontal, showsIndicators: false) {
      HStack(spacing: 6) {
        ForEach(chips, id: \.identity) { chip in
          if case let .chip(label, selected, icon, onTap) = chip.node {
            Button {
              model.send(handlerId: onTap, renderId: renderId, echoes: true)
            } label: {
              HStack(spacing: 4) {
                if let name = icon, let symbol = symbolName(for: name) {
                  IconGlyph(symbol: symbol, name: name, pointSize: inlineIconSize, decorative: true)
                }
                Text(label).font(.footnote).fontWeight(.medium).lineLimit(1)
              }
              .padding(.vertical, 6)
              .padding(.horizontal, 12)
              // While dimmed the selected chip is an outline in the accent,
              // with its label in the accent, as every surface is.
              .foregroundStyle(
                selected == true
                  ? (isLuminanceReduced ? dimmedTone(accent) : Color.black) : Color.primary)
              .modifier(
                DimmableSurface(
                  shape: Capsule(), fill: selected == true ? accent : Color.white.opacity(0.12),
                  outline: selected == true ? dimmedTone(accent) : nil))
            }
            .buttonStyle(.plain)
            .accessibilityAddTraits(selected == true ? .isSelected : [])
            .accessibilityIdentifier("wear-chip:" + label)
            .modifier(DimmedHint(hint: chip.dimmed))
          }
        }
      }
    }
  }
}

/// Where a node is drawn: at the full width of a list row or a card, or in a
/// stack that places it across the width by its alignment.
private struct WearPlace {
  /// Inside a row: the compact form, at the width the row gives, without the
  /// full-width frame a node has elsewhere.
  var inRow = false
  /// Where the node sits across the width.
  var align: HorizontalAlignment = .center
  /// How the lines of a text align; the system's leading default outside a stack.
  var textAlignment: TextAlignment = .leading
}

private struct WearPlaceKey: EnvironmentKey {
  static let defaultValue = WearPlace()
}

private extension EnvironmentValues {
  var wearPlace: WearPlace {
    get { self[WearPlaceKey.self] }
    set { self[WearPlaceKey.self] = newValue }
  }
}

/// The spacing of a gap token, in points; the same numbers in dp on Wear OS.
/// `medium`, the default, is the spacing between the children of a card.
private func gapPoints(_ gap: String?) -> CGFloat {
  switch gap {
  case "none": return 0
  case "small": return 4
  case "large": return 12
  default: return 8
  }
}

/// The horizontal alignment of a stack's `align` token; start and end follow
/// the layout direction.
private func stackAlignment(_ align: String?) -> HorizontalAlignment {
  switch align {
  case "start": return .leading
  case "end": return .trailing
  default: return .center
  }
}

private func textAlignment(_ align: String?) -> TextAlignment {
  switch align {
  case "start": return .leading
  case "end": return .trailing
  default: return .center
  }
}

/// The `align` token of a text alignment: leading and trailing follow the
/// layout direction, as start and end do.
private func alignToken(_ alignment: TextAlignment) -> String {
  switch alignment {
  case .leading: return "start"
  case .trailing: return "end"
  default: return "center"
  }
}

/// A side of `lineAlign` as a text alignment in a `layout` direction: SwiftUI
/// resolves leading and trailing by the layout direction, also for a text
/// whose words read the other way.
private func sideAlignment(_ side: String, layout: String) -> TextAlignment {
  switch side {
  case "left": return layout == "rtl" ? .trailing : .leading
  case "right": return layout == "rtl" ? .leading : .trailing
  default: return .center
  }
}

/// The lines of a text node, aligned by `lineAlign`: start and end follow the
/// layout direction (`WearPlace.textAlignment`), and a paragraph whose words
/// read the other way aligns to the start of its own language
/// (developer.apple.com/design/human-interface-guidelines/right-to-left). Only
/// a text that is not centred and whose words read the other way is measured,
/// by `ParagraphLayout`; any other text is one Text, so a list of texts in the
/// layout's own language costs nothing more.
private struct AlignedText<Content: View>: View {
  let value: String
  @ViewBuilder let content: (TextAlignment) -> Content
  @Environment(\.wearPlace) private var place
  @Environment(\.layoutDirection) private var layoutDirection

  var body: some View {
    let layout = layoutDirection == .rightToLeft ? "rtl" : "ltr"
    let align = alignToken(place.textAlignment)
    let own = ownDirection(value)
    if align != "center", let own = own, own != layout {
      ParagraphLayout(lines: value.split(separator: "\n", omittingEmptySubsequences: false).count) {
        content(sideAlignment(lineAlign(align: align, layout: layout, own: own, lines: 1), layout: layout))
        content(
          sideAlignment(
            lineAlign(align: align, layout: layout, own: own, lines: paragraphLines), layout: layout))
      }
      // The layout draws one of the two copies; VoiceOver reads the text once.
      .clipShape(Rectangle().inset(by: -ParagraphLayout.overflow))
      .accessibilityElement(children: .ignore)
      .accessibilityLabel(Text(value))
      .accessibilityAddTraits(.isStaticText)
    } else {
      content(place.textAlignment)
    }
  }
}

/// Lays out the first of two copies of a text, its lines aligned by the
/// layout, unless the text takes `paragraphLines` lines or more at the width
/// it is offered: then the second, aligned by its own language. The two copies
/// break their lines at the same places (alignment moves lines, it does not
/// break them), so the line count of the first decides in the same layout pass
/// that sizes the text: no copy is drawn first and replaced in a later pass.
/// The copy not chosen is placed far below the bounds, outside the clip of
/// the view.
private struct ParagraphLayout: Layout {
  /// The lines of the text set without wrapping: its line breaks plus one.
  let lines: Int

  /// How far the clip reaches past the bounds, for glyphs that draw beyond their line.
  static let overflow: CGFloat = 16

  func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
    subviews[chosen(proposal.width, subviews)].sizeThatFits(proposal)
  }

  func placeSubviews(
    in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()
  ) {
    let pick = chosen(proposal.width, subviews)
    for index in subviews.indices {
      let away = CGPoint(x: bounds.minX, y: bounds.maxY + 10 * (bounds.height + Self.overflow))
      subviews[index].place(at: index == pick ? bounds.origin : away, proposal: proposal)
    }
  }

  /// 1 when the text wraps to `paragraphLines` lines or more at `width`: its
  /// height there over the height of one line, which its ideal size, one line
  /// per line break, gives.
  private func chosen(_ width: CGFloat?, _ subviews: Subviews) -> Int {
    guard subviews.count == 2 else { return 0 }
    let wrapped = subviews[0].sizeThatFits(ProposedViewSize(width: width, height: nil)).height
    let line = subviews[0].sizeThatFits(.unspecified).height / CGFloat(Swift.max(lines, 1))
    guard line > 0 else { return 0 }
    return Int((wrapped / line).rounded()) >= paragraphLines ? 1 : 0
  }
}

/// True when a node, or a node inside it, sends actions.
private func sendsActions(_ node: BodyNode) -> Bool {
  switch node {
  case .list, .button, .toggle, .slider, .stepper, .chip, .picker, .input: return true
  case let .card(children), let .stack(children, _, _), let .row(children, _, _, _),
    let .pickerGroup(_, _, children):
    return children.contains { sendsActions($0.node) }
  default: return false
  }
}

/// A stack: its children top to bottom, `gap` apart, placed across the width
/// by `align` (the lines of its texts too), as one group without a surface.
/// A child the stack cannot hold is drawn as unsupported. A stack without a
/// control is read by VoiceOver as one element; one with a control keeps each
/// child as its own element.
private struct StackGroup: View {
  let children: [KeyedNode]
  let gap: String?
  let align: String?
  let model: RenderModel
  let renderId: Int
  @Environment(\.wearPlace) private var place

  var body: some View {
    let alignment = stackAlignment(align)
    VStack(alignment: alignment, spacing: gapPoints(gap)) {
      BodyNodes(
        nodes: layoutChildren("stack", identified(children), inRow: place.inRow), model: model,
        renderId: renderId)
    }
    .environment(
      \.wearPlace,
      WearPlace(inRow: place.inRow, align: alignment, textAlignment: textAlignment(align)))
    .modifier(FullWidth(enabled: !place.inRow, alignment: alignment))
    .accessibilityElement(children: children.contains { sendsActions($0.node) } ? .contain : .combine)
  }
}

/// The full width of a list row, a card or a stack, with the node placed by
/// `alignment`; inside a row the row gives the width.
private struct FullWidth: ViewModifier {
  let enabled: Bool
  var alignment: HorizontalAlignment = .center

  func body(content: Content) -> some View {
    if enabled {
      content.frame(maxWidth: .infinity, alignment: Alignment(horizontal: alignment, vertical: .center))
    } else {
      content
    }
  }
}

/// Marks the spacers among the subviews of a row.
private struct RowSpacerKey: LayoutValueKey {
  static let defaultValue = false
}

/// A row's layout (Layout, watchOS 9.0, developer.apple.com/documentation/swiftui/layout):
/// rowPlan over the ideal width of each child, which is its width on one line
/// (a subview asked with an unspecified proposal returns its ideal size,
/// developer.apple.com/documentation/swiftui/proposedviewsize/unspecified).
/// When the row fits, each child is offered its slot and centred in it, and
/// `align` places it across the row's height; otherwise the children are
/// placed top to bottom at the full width, `gap` apart, without the spacers,
/// on the side of the arrangement. One set of subviews serves both
/// arrangements. Positions are for a left-to-right layout; SwiftUI mirrors them in a right-to-left one
/// (developer.apple.com/documentation/swiftui/layoutsubviews/layoutdirection).
private struct RowLayout: Layout {
  let gap: CGFloat
  let arrange: String?
  let align: String?

  func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
    arrangement(width: proposal.width, subviews: subviews).size
  }

  func placeSubviews(
    in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()
  ) {
    let frames = arrangement(width: bounds.width, subviews: subviews).frames
    for (index, frame) in frames.enumerated() {
      subviews[index].place(
        at: CGPoint(x: bounds.minX + frame.minX, y: bounds.minY + frame.minY), anchor: .topLeading,
        proposal: ProposedViewSize(width: frame.width, height: frame.height))
    }
  }

  /// The size of the row and the frame of each subview, for a proposed width;
  /// without one the row is as wide as its children on one line.
  private func arrangement(width proposed: CGFloat?, subviews: Subviews) -> (
    size: CGSize, frames: [CGRect]
  ) {
    let spacers = subviews.map { $0[RowSpacerKey.self] }
    let natural = subviews.indices.map { index -> CGFloat in
      spacers[index] ? 0 : subviews[index].sizeThatFits(.unspecified).width
    }
    let oneLine = natural.reduce(0, +) + gap * CGFloat(max(subviews.count - 1, 0))
    let width = proposed.flatMap { $0.isFinite ? $0 : nil } ?? oneLine
    let children = subviews.indices.map { RowChild(width: Double(natural[$0]), spacer: spacers[$0]) }
    if let slots = rowPlan(width: Double(width), gap: Double(gap), arrange: arrange, children: children) {
      let sizes = subviews.indices.map { index -> CGSize in
        spacers[index]
          ? .zero
          : subviews[index].sizeThatFits(
            ProposedViewSize(width: CGFloat(slots[index].width), height: nil))
      }
      let height = sizes.map { $0.height }.max() ?? 0
      let frames = subviews.indices.map { index -> CGRect in
        let slot = slots[index]
        let size = sizes[index]
        let childWidth = min(size.width, CGFloat(slot.width))
        let y: CGFloat
        switch align {
        case "top": y = 0
        case "bottom": y = height - size.height
        default: y = (height - size.height) / 2
        }
        return CGRect(
          x: CGFloat(slot.x) + (CGFloat(slot.width) - childWidth) / 2, y: y, width: childWidth,
          height: size.height)
      }
      return (CGSize(width: width, height: height), frames)
    }
    var frames: [CGRect] = []
    var y: CGFloat = 0
    var placed = false
    for index in subviews.indices {
      if spacers[index] {
        frames.append(CGRect(x: 0, y: y, width: 0, height: 0))
        continue
      }
      if placed { y += gap }
      placed = true
      let size = subviews[index].sizeThatFits(ProposedViewSize(width: width, height: nil))
      let childWidth = min(size.width, width)
      let x: CGFloat
      switch arrange {
      case "start": x = 0
      case "end": x = width - childWidth
      default: x = (width - childWidth) / 2
      }
      frames.append(CGRect(x: x, y: y, width: childWidth, height: size.height))
      y += size.height
    }
    return (CGSize(width: width, height: y), frames)
  }
}

/// A row: its children side by side when they fit on one line, top to bottom
/// otherwise (RowLayout). A child the row cannot hold is drawn as unsupported,
/// and the children after the third, spacers not counted, as one unsupported
/// placeholder. A
/// spacer is flexible space. The children are drawn in their compact forms. A
/// row without a control is read by VoiceOver as one element; one with a
/// control keeps each child as its own element, in order.
private struct RowGroup: View {
  let children: [KeyedNode]
  let gap: String?
  let align: String?
  let arrange: String?
  let model: RenderModel
  let renderId: Int

  var body: some View {
    RowLayout(gap: gapPoints(gap), arrange: arrange, align: align) {
      ForEach(layoutChildren("row", identified(children)), id: \.identity) { child in
        if isSpacer(child.node) {
          Color.clear.frame(width: 0, height: 0).layoutValue(key: RowSpacerKey.self, value: true)
        } else {
          NodeView(node: child.node, model: model, renderId: renderId, hint: child.dimmed)
        }
      }
    }
    .environment(\.wearPlace, WearPlace(inRow: true))
    .accessibilityElement(children: children.contains { sendsActions($0.node) } ? .contain : .combine)
  }
}

private func isSpacer(_ node: BodyNode) -> Bool {
  if case .spacer = node { return true }
  return false
}

/// The nodes of a container's body, in order: consecutive chips as one row,
/// every other node on its own, each run identified by its first node. The
/// container lays the runs out.
private struct BodyNodes: View {
  let nodes: [IdentifiedNode]
  let model: RenderModel
  let renderId: Int

  var body: some View {
    ForEach(nodeRuns(nodes), id: \.identity) { run in
      if isChip(run.first) {
        ChipRow(chips: run.nodes, model: model, renderId: renderId)
      } else {
        NodeView(node: run.first, model: model, renderId: renderId, hint: run.nodes[0].dimmed)
      }
    }
  }
}

/// Renders one node. A struct (not a some-View function) so it can recurse
/// into itself for container nodes like a card.
private struct NodeView: View {
  let node: BodyNode
  let model: RenderModel
  /// The render this node was drawn from; sent back with every action.
  let renderId: Int
  /// The node's dimmed hint, applied in the frame the screen dims in.
  var hint: String? = nil
  @Environment(\.wearPlace) private var place
  @Environment(\.wearAnimates) private var motion
  @WearDimmed private var isLuminanceReduced

  var body: some View {
    content(isLuminanceReduced ? dimmedNode(node, hint: hint) : node)
      .modifier(DimmedHint(hint: hint))
  }

  /// The value of a text or a metric with the motion hint, as the payload
  /// has it (not the dimmed placeholder): what a change is measured by.
  private var movingValue: String? {
    switch node {
    case let .text(value, _, _, animate?) where animate == animateValue: return value
    case let .metric(_, value, _, _, animate?) where animate == animateValue: return value
    default: return nil
    }
  }

  @ViewBuilder
  private func content(_ node: BodyNode) -> some View {
    switch node {
    case let .text(value, role, color, _):
      AlignedText(value: value) { alignment in
        Text(value)
          .font(font(for: role))
          .foregroundStyle(style(for: color))
          .multilineTextAlignment(alignment)
      }
      // With the motion hint, the new text fades in.
      .modifier(ValueMotion(value: movingValue, transition: .opacity))
    case let .metric(label, value, unit, color, _):
      VStack(alignment: place.align, spacing: 2) {
        Text(label.uppercased())
          .font(.caption2)
          .foregroundStyle(.secondary)
        // In a row, title2. The row plan cases (render-tree-cases.ts) hold
        // the widths, computed from the platform's fonts, behind the choice.
        let number = Text(value)
          .font(.system(place.inRow ? .title2 : .largeTitle, design: .rounded).weight(.semibold))
          .foregroundColor(style(for: color))
        // Value and unit are one text, on one baseline, ordered by the
        // bidirectional algorithm from the text's own words: a number keeps
        // its place before a unit in Latin letters in a right-to-left layout
        // ("148 bpm"), and a unit in Arabic or Hebrew reads after it from the
        // right. Two texts side by side were mirrored with the layout:
        // "bpm 148". The digits of a number keep their order in any layout
        // (developer.apple.com/design/human-interface-guidelines/right-to-left).
        // With the motion hint, the value changes as numeric text
        // (contentTransition(.numericText()), watchOS 9.0); the unit is part
        // of the same text.
        if let unit = unit {
          Text("\(number) \(Text(unit).font(.caption).foregroundColor(.secondary))")
            .modifier(ValueMotion(value: movingValue, transition: .numericText()))
        } else {
          number
            .modifier(ValueMotion(value: movingValue, transition: .numericText()))
        }
      }
      .modifier(FullWidth(enabled: !place.inRow, alignment: place.align))
      .padding(.vertical, 2)
      // Label, value and unit are read as one item.
      .accessibilityElement(children: .combine)
    case let .list(items, onSelect):
      // A list inside a container (a card) stays one block of rows. Items are
      // identified by their ids, a repeated id by its position.
      VStack(spacing: 6) {
        ForEach(identifiedItems(items), id: \.identity) { entry in
          ListItemButton(item: entry.item, onSelect: onSelect, model: model, renderId: renderId)
        }
      }
    case let .button(label, onTap, role, icon, primaryAction, iconOnly):
      Button(role: role == "destructive" ? .destructive : nil) {
        model.send(handlerId: onTap, renderId: renderId)
      } label: {
        // The glyph alone only when the payload asks for it and this shell
        // knows the icon; otherwise the label, after the glyph if there is one.
        if iconOnly, let name = icon, let symbol = symbolName(for: name) {
          IconGlyph(symbol: symbol, name: name, pointSize: inlineIconSize, decorative: true)
            .frame(maxWidth: .infinity)
        } else {
          HStack(spacing: 6) {
            if let name = icon, let symbol = symbolName(for: name) {
              IconGlyph(symbol: symbol, name: name, pointSize: inlineIconSize, decorative: true)
            }
            Text(label).fontWeight(.medium).lineLimit(place.inRow ? 1 : nil)
          }
          .frame(maxWidth: .infinity)
        }
      }
      // Explicit, because a button in a list row would otherwise take the
      // row's style and lose its own background. While dimmed: an outline.
      .modifier(
        ButtonSurface(
          outline: role == "primary"
            ? style(for: "accent")
            : role == "destructive" ? style(for: "critical") : Color.white.opacity(0.35),
          capsule: place.inRow))
      // Inline buttons are capsules (developer.apple.com/design/human-interface-guidelines/buttons);
      // buttonBorderShape is watchOS 8.0.
      .modifier(CapsuleInRow(enabled: place.inRow))
      // The label is the name VoiceOver reads, also when only the glyph is drawn.
      .accessibilityLabel(label)
      // The roles take the theme's accent and critical colours, as on Wear OS.
      .tint(
        role == "primary"
          ? style(for: "accent") : role == "destructive" ? style(for: "critical") : nil)
      .modifier(PrimaryActionShortcut(enabled: primaryAction))
    case let .progressRing(value, label, color):
      Gauge(value: value) {
        if let label = label {
          Text(label)
        }
      }
      .gaugeStyle(.accessoryCircularCapacity)
      .tint(style(for: color))
      .scaleEffect(1.15)
      .padding(.vertical, 6)
      // The ring moves to a new value, as the Wear OS indicator does, when
      // the motion gate lets it: never while dimmed, under Reduce Motion, on
      // the first render of a screen, after a navigation or a control's change.
      .animation(motion ? .default : nil, value: value)
    case .spacer:
      Spacer(minLength: 12)
    case let .card(children):
      VStack(alignment: .center, spacing: 8) {
        BodyNodes(nodes: identified(children), model: model, renderId: renderId)
      }
      .frame(maxWidth: .infinity)
      .padding(12)
      .modifier(
        DimmableSurface(shape: RoundedRectangle(cornerRadius: 18), fill: Color.white.opacity(0.08)))
    case let .stack(children, gap, align):
      StackGroup(children: children, gap: gap, align: align, model: model, renderId: renderId)
    case let .row(children, gap, align, arrange):
      RowGroup(
        children: children, gap: gap, align: align, arrange: arrange, model: model, renderId: renderId)
    case let .toggle(label, value, onChange):
      Toggle(
        label,
        isOn: Binding(
          get: { value },
          set: { model.send(handlerId: onChange, value: String($0), renderId: renderId) }
        )
      )
      .tint(style(for: "accent"))
    case let .sectionHeader(label):
      Text(label.uppercased())
        .font(.caption2)
        .foregroundStyle(.secondary)
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.top, 6)
        .accessibilityAddTraits(.isHeader)
    case .divider:
      Divider().padding(.vertical, 4)
    case let .icon(name, color, size):
      if let symbol = symbolName(for: name) {
        IconGlyph(symbol: symbol, name: name, pointSize: iconPointSize(size))
          .foregroundStyle(style(for: color))
          .modifier(FullWidth(enabled: !place.inRow, alignment: place.align))
      } else {
        Text("unsupported: icon \(name)").font(.caption2).foregroundStyle(.secondary)
      }
    case let .image(src, alt, height, fit, radius):
      BundledImageView(
        src: src, alt: alt, height: height, fit: fit, radius: radius, inRow: place.inRow)
    case let .slider(value, lower, upper, step, label, color, onChange):
      SliderRow(
        grid: StepGrid.slider(min: lower, max: upper, step: step), value: value, label: label,
        tint: style(for: color == nil ? "accent" : color),
        send: { model.send(handlerId: onChange, value: $0, renderId: renderId) })
    case let .stepper(value, lower, upper, step, label, unit, onChange):
      StepperRow(
        grid: StepGrid.stepper(value: value, min: lower, max: upper, step: step), value: value,
        label: label, unit: unit,
        send: { model.send(handlerId: onChange, value: $0, renderId: renderId) })
    case let .chip(label, selected, icon, onTap):
      // A chip outside a run (nested in a container that does not group) is a run of one.
      ChipRow(
        chips: [
          IdentifiedNode(
            identity: "i:0", node: .chip(label: label, selected: selected, icon: icon, onTap: onTap))
        ], model: model, renderId: renderId)
    case let .picker(label, options, lower, upper, step, minDigits, unit, value, onChange):
      let column = PickerColumn(
        options: options, min: lower, max: upper, step: step, minDigits: minDigits, unit: unit)
      PickerField(
        label: label, shown: pickerShown(column, value),
        wheels: column.count == 0
          ? []
          : [
            SurfaceWheel(
              identity: onChange, label: label, column: column, value: value,
              send: { model.send(handlerId: onChange, value: $0, renderId: renderId) })
          ],
        separator: nil)
    case let .pickerGroup(label, separator, children):
      PickerGroupField(
        label: label, separator: separator, children: children, model: model, renderId: renderId)
    case let .input(value, placeholder, label, maxLength, onChange):
      InputField(
        value: value, placeholder: placeholder, label: label,
        send: { model.send(handlerId: onChange, value: inputText($0, maxLength: maxLength), renderId: renderId) })
    case let .unknown(type):
      Text("unsupported: \(type)").font(.caption2).foregroundStyle(.secondary)
    }
  }

  private func font(for role: String?) -> Font {
    switch role {
    case "title": return .headline
    case "caption": return .caption2
    default: return .body
    }
  }

  /// A semantic colour, toned down while the screen is dimmed.
  private func style(for color: String?) -> Color {
    let full = fullStyle(for: color)
    return isLuminanceReduced && color != nil && color != "default" && color != "muted"
      ? dimmedTone(full) : full
  }

  private func fullStyle(for color: String?) -> Color {
    // An app theme override wins for any semantic name; else the brand default.
    if let color = color, let hex = model.payload?.theme?[color], let themed = Color(wearHex: hex) {
      return themed
    }
    switch color {
    case "accent": return brandGreen
    case "positive": return brandGreen
    case "warning": return Color(red: 240 / 255, green: 190 / 255, blue: 60 / 255)
    case "critical": return Color(red: 240 / 255, green: 100 / 255, blue: 90 / 255)
    case "muted": return .secondary
    default: return .primary
    }
  }
}

private extension Color {
  /// Parse a "#RRGGBB" (or "RRGGBB") hex string; nil when malformed.
  init?(wearHex: String) {
    var s = wearHex.trimmingCharacters(in: .whitespaces)
    if s.hasPrefix("#") { s.removeFirst() }
    guard s.count == 6, let value = UInt32(s, radix: 16) else { return nil }
    self.init(
      red: Double((value >> 16) & 0xff) / 255,
      green: Double((value >> 8) & 0xff) / 255,
      blue: Double(value & 0xff) / 255
    )
  }
}
