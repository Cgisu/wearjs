import Foundation

/// Codable mirror of the @wearjs/ui render-tree schema. An unknown node type
/// decodes as .unknown, which the view draws as unsupported instead of
/// failing the whole payload.
struct RenderPayload: Codable {
  let version: Int
  let screen: ScreenNode
  let canGoBack: Bool
  /// Semantic color name → hex, overriding the built-in brand defaults.
  let theme: [String: String]?
  /// Monotonic id of this render, echoed with every action so JS can run the
  /// handler from the tree that was tapped.
  let renderId: Int
  /// Screens below this one on the JS navigation stack (0 at the root).
  let depth: Int
}

extension RenderPayload {
  /// Decodes a render payload. A payload of another schema version may not
  /// decode at all; its version is still readable, so it becomes an empty
  /// payload of that version, which the render model reports as a schema
  /// mismatch. Any other payload that does not decode throws the decoder's
  /// error.
  static func decode(from data: Data) throws -> RenderPayload {
    do {
      return try JSONDecoder().decode(RenderPayload.self, from: data)
    } catch {
      struct VersionProbe: Decodable { let version: Int }
      if let probe = try? JSONDecoder().decode(VersionProbe.self, from: data),
        probe.version != WearGenerated.schemaVersion
      {
        return RenderPayload(
          version: probe.version, screen: ScreenNode(title: nil, body: []),
          canGoBack: false, theme: nil, renderId: 0, depth: 0)
      }
      throw error
    }
  }

  /// Whether this shell draws the payload: only a payload of the shell's own
  /// schema version, older or newer is a mismatch.
  var matchesSchema: Bool { version == WearGenerated.schemaVersion }

  /// The stack level of the payload; a negative depth counts as the root.
  var level: Int { max(depth, 0) }

  /// The payload kept for each stack depth after `incoming` arrives: entries
  /// above its depth are dropped, missing lower entries are filled with
  /// `incoming`, and `incoming` is stored at its depth (index = depth).
  static func cacheLevels(_ levels: [RenderPayload], _ incoming: RenderPayload) -> [RenderPayload] {
    let depth = incoming.level
    var next = Array(levels.prefix(depth))
    while next.count < depth { next.append(incoming) }
    next.append(incoming)
    return next
  }
}

/// What the app shows instead of its screens when the script and this shell
/// speak different versions of a protocol ("bridge" or "schema"). A debug
/// build names the versions and the fix; a release build shows no script
/// text.
enum WearMismatch {
  static let releaseText = "This app cannot start. Update or reinstall it."

  static func debugText(protocolName: String, script: String, shell: String) -> String {
    "wear.js version mismatch: \(protocolName) protocol, script \(script), shell \(shell). "
      + "Install one version of every @wearjs package, run \"wear sync\" and build the app again."
  }
}

struct ScreenNode: Codable {
  let title: String?
  let body: [KeyedNode]

  private enum CodingKeys: String, CodingKey { case title, body }

  init(title: String?, body: [KeyedNode]) {
    self.title = title
    self.body = body
  }

  init(from decoder: Decoder) throws {
    let container = try decoder.container(keyedBy: CodingKeys.self)
    title = try container.decodeIfPresent(String.self, forKey: .title)
    body = keepingMotionOnKeyedPaths(try container.decode([KeyedNode].self, forKey: .body))
  }
}

/// A body node with the identity the payload gave it, if any. A key that is
/// not a string of 1 to 64 UTF-16 units (the schema's rule, counted as
/// JavaScript counts) is ignored, not an error.
struct KeyedNode: Codable {
  let key: String?
  let node: BodyNode
  /// How the node is drawn while the screen is dimmed: "hide", or
  /// "placeholder" on a text or a metric (see dimmedNode).
  let dimmed: String?

  private enum CodingKeys: String, CodingKey { case key, dimmed }

  init(key: String?, node: BodyNode, dimmed: String? = nil) {
    self.key = key
    self.node = node
    self.dimmed = dimmed
  }

  init(from decoder: Decoder) throws {
    let container = try decoder.container(keyedBy: CodingKeys.self)
    let raw = try? container.decodeIfPresent(String.self, forKey: .key)
    key = raw.flatMap { $0.isEmpty || $0.utf16.count > 64 ? nil : $0 }
    node = try BodyNode(from: decoder)
    // Any other value, or a placeholder on another node, is ignored and the
    // node is dimmed as every node is.
    let hint = try? container.decodeIfPresent(String.self, forKey: .dimmed)
    switch (hint, node) {
    case ("hide", _), ("placeholder", .text), ("placeholder", .metric): dimmed = hint
    default: dimmed = nil
    }
  }

  func encode(to encoder: Encoder) throws {
    var container = encoder.container(keyedBy: CodingKeys.self)
    try container.encodeIfPresent(key, forKey: .key)
    try container.encodeIfPresent(dimmed, forKey: .dimmed)
    try node.encode(to: encoder)
  }
}

/// The node as it is drawn while the screen is dimmed: with the placeholder
/// hint, a text or a metric shows "--" in place of its value. Every other
/// node, and every other hint, is drawn as it is.
func dimmedNode(_ node: BodyNode, hint: String?) -> BodyNode {
  guard hint == "placeholder" else { return node }
  switch node {
  case let .text(_, role, color, animate):
    return .text(value: "--", role: role, color: color, animate: animate)
  case let .metric(label, _, unit, color, animate):
    return .metric(label: label, value: "--", unit: unit, color: color, animate: animate)
  default: return node
  }
}

/// The motion hint of a text or a metric: a change of its value is drawn with motion.
let animateValue = "value"

/// The body with each motion hint kept only where the renderer can follow
/// the node from one render to the next: on a node identified by its key
/// ("k:") whose containers are identified by their keys too (`keyed`).
/// Elsewhere the hint is dropped and the node is drawn without motion.
func keepingMotionOnKeyedPaths(_ body: [KeyedNode], keyed: Bool = true) -> [KeyedNode] {
  zip(rowIdentities(body.map { $0.key }), body).map { identity, child in
    KeyedNode(
      key: child.key, node: child.node.keepingMotion(keyed: keyed && identity.hasPrefix("k:")),
      dimmed: child.dimmed)
  }
}

extension BodyNode {
  /// The node with its motion hint kept only when `keyed`, and its
  /// children's hints kept only on their keyed paths.
  func keepingMotion(keyed: Bool) -> BodyNode {
    switch self {
    case let .text(value, role, color, animate):
      return .text(value: value, role: role, color: color, animate: keyed ? animate : nil)
    case let .metric(label, value, unit, color, animate):
      return .metric(label: label, value: value, unit: unit, color: color, animate: keyed ? animate : nil)
    case let .card(body):
      return .card(body: keepingMotionOnKeyedPaths(body, keyed: keyed))
    case let .stack(body, gap, align):
      return .stack(body: keepingMotionOnKeyedPaths(body, keyed: keyed), gap: gap, align: align)
    case let .row(body, gap, align, arrange):
      return .row(
        body: keepingMotionOnKeyedPaths(body, keyed: keyed), gap: gap, align: align, arrange: arrange)
    default:
      return self
    }
  }
}

/// When the renderer draws a change with motion. A payload moves
/// (`payloadMoves`) unless it is the first one drawn, its depth differs from
/// the depth of the payload drawn before it (a push, a pop, a return to a
/// covered screen), or it is the render that follows an action carrying a
/// control's value, whose control has already shown the change. A frame
/// moves (`allows`) when its payload moves, the screen is not dimmed and was
/// not dimmed in the frame before (the frame the dimmed state changes in
/// draws at once), and Reduce Motion is off. Each motion of the renderer's
/// own passes this gate; the payload's value is what is compared, never the
/// drawn text.
enum WearAnimationGate {
  static func payloadMoves(previousDepth: Int?, depth: Int, echo: Bool) -> Bool {
    previousDepth != nil && previousDepth == depth && !echo
  }

  static func allows(payloadMoves: Bool, dimmed: Bool, wasDimmed: Bool, reduceMotion: Bool) -> Bool {
    payloadMoves && !dimmed && !wasDimmed && !reduceMotion
  }
}

/// The identity of each element of a body, in order: "k:<key>" for the first
/// node with that key, "i:<index>" otherwise. Unique by construction: a
/// repeated key falls back to the position, and the two prefixes differ.
func rowIdentities(_ keys: [String?]) -> [String] {
  var seen = Set<String>()
  return keys.enumerated().map { index, key in
    if let key = key, seen.insert(key).inserted { return "k:" + key }
    return "i:\(index)"
  }
}

/// The identities of a list's items among themselves: an item's id is its
/// identity the first time it occurs in the list.
func itemIdentities(_ items: [ListItem]) -> [String] {
  rowIdentities(items.map { $0.id })
}

/// A body node with its identity among its siblings.
struct IdentifiedNode {
  let identity: String
  let node: BodyNode
  /// The node's dimmed hint (KeyedNode.dimmed).
  var dimmed: String? = nil
}

/// The nodes of a body with their identities (see rowIdentities).
func identified(_ body: [KeyedNode]) -> [IdentifiedNode] {
  zip(rowIdentities(body.map { $0.key }), body).map {
    IdentifiedNode(identity: $0, node: $1.node, dimmed: $1.dimmed)
  }
}

/// Identities that are unique across a screen's rows. A composed identity (a
/// list's identity, "/", an item's identity) can equal the identity of a node
/// whose key contains "/"; every repeat after the first becomes
/// "r:<position>", a prefix no node or item identity starts with.
func uniqueIdentities(_ identities: [String]) -> [String] {
  var seen = Set<String>()
  return identities.enumerated().map { index, identity in
    seen.insert(identity).inserted ? identity : "r:\(index)"
  }
}

struct ListItem: Codable {
  /// The value a tap sends, and the item's identity within its list.
  let id: String
  let label: String
  let detail: String?
  /// Semantic icon name drawn before the label; optional.
  let icon: String?
}

/// One choice of a picker: the id it sends and the label it shows.
struct PickerOption: Codable, Equatable {
  let id: String
  let label: String
}

enum BodyNode: Codable {
  /// `animate` is the motion hint ("value") where the renderer honours it, nil elsewhere.
  case text(value: String, role: String?, color: String?, animate: String?)
  case metric(label: String, value: String, unit: String?, color: String?, animate: String?)
  case list(items: [ListItem], onSelect: String?)
  case button(
    label: String, onTap: String, role: String?, icon: String?, primaryAction: Bool, iconOnly: Bool)
  case progressRing(value: Double, label: String?, color: String?)
  case spacer
  case toggle(label: String, value: Bool, onChange: String)
  case card(body: [KeyedNode])
  case stack(body: [KeyedNode], gap: String?, align: String?)
  case row(body: [KeyedNode], gap: String?, align: String?, arrange: String?)
  case sectionHeader(label: String)
  case divider
  case icon(name: String, color: String?, size: String?)
  case image(src: String, alt: String?, height: Double?, fit: String?, radius: Double?)
  case slider(
    value: Double, min: Double?, max: Double?, step: Double?, label: String?, color: String?,
    onChange: String)
  case stepper(
    value: Double, min: Double?, max: Double?, step: Double?, label: String?, unit: String?,
    onChange: String)
  case chip(label: String, selected: Bool?, icon: String?, onTap: String)
  /// `wrap` is not decoded; the schema records the prop as Wear OS only.
  case picker(
    label: String, options: [PickerOption]?, min: Double?, max: Double?, step: Double?,
    minDigits: Int?, unit: String?, value: String, onChange: String)
  case pickerGroup(label: String, separator: String?, body: [KeyedNode])
  case input(value: String, placeholder: String?, label: String?, maxLength: Int?, onChange: String)
  case unknown(type: String)

  private enum CodingKeys: String, CodingKey {
    case type, value, role, color, label, unit, items, onSelect, onTap, onChange, body, name, size, icon
    case src, alt, height, fit, radius
    case min, max, step, selected, primaryAction
    case gap, align, arrange, iconOnly
    case options, minDigits, separator
    case placeholder, maxLength
    case animate
  }

  init(from decoder: Decoder) throws {
    let container = try decoder.container(keyedBy: CodingKeys.self)
    let type = try container.decode(String.self, forKey: .type)
    switch type {
    case "text":
      self = .text(
        value: try container.decode(String.self, forKey: .value),
        role: try container.decodeIfPresent(String.self, forKey: .role),
        color: try container.decodeIfPresent(String.self, forKey: .color),
        // Any other value is ignored: the node is drawn without motion.
        animate: (try? container.decodeIfPresent(String.self, forKey: .animate)).flatMap {
          $0 == animateValue ? $0 : nil
        }
      )
    case "metric":
      self = .metric(
        label: try container.decode(String.self, forKey: .label),
        value: try container.decode(String.self, forKey: .value),
        unit: try container.decodeIfPresent(String.self, forKey: .unit),
        color: try container.decodeIfPresent(String.self, forKey: .color),
        animate: (try? container.decodeIfPresent(String.self, forKey: .animate)).flatMap {
          $0 == animateValue ? $0 : nil
        }
      )
    case "list":
      self = .list(
        items: try container.decode([ListItem].self, forKey: .items),
        onSelect: try container.decodeIfPresent(String.self, forKey: .onSelect)
      )
    case "button":
      self = .button(
        label: try container.decode(String.self, forKey: .label),
        onTap: try container.decode(String.self, forKey: .onTap),
        role: try container.decodeIfPresent(String.self, forKey: .role),
        icon: try container.decodeIfPresent(String.self, forKey: .icon),
        primaryAction: try container.decodeIfPresent(Bool.self, forKey: .primaryAction) ?? false,
        iconOnly: try container.decodeIfPresent(Bool.self, forKey: .iconOnly) ?? false
      )
    case "progressRing":
      self = .progressRing(
        value: try container.decode(Double.self, forKey: .value),
        label: try container.decodeIfPresent(String.self, forKey: .label),
        color: try container.decodeIfPresent(String.self, forKey: .color)
      )
    case "spacer":
      self = .spacer
    case "toggle":
      self = .toggle(
        label: try container.decode(String.self, forKey: .label),
        value: try container.decode(Bool.self, forKey: .value),
        onChange: try container.decode(String.self, forKey: .onChange)
      )
    case "card":
      self = .card(body: try container.decode([KeyedNode].self, forKey: .body))
    case "stack":
      self = .stack(
        body: try container.decode([KeyedNode].self, forKey: .body),
        gap: try container.decodeIfPresent(String.self, forKey: .gap),
        align: try container.decodeIfPresent(String.self, forKey: .align)
      )
    case "row":
      self = .row(
        body: try container.decode([KeyedNode].self, forKey: .body),
        gap: try container.decodeIfPresent(String.self, forKey: .gap),
        align: try container.decodeIfPresent(String.self, forKey: .align),
        arrange: try container.decodeIfPresent(String.self, forKey: .arrange)
      )
    case "sectionHeader":
      self = .sectionHeader(label: try container.decode(String.self, forKey: .label))
    case "divider":
      self = .divider
    case "icon":
      self = .icon(
        name: try container.decode(String.self, forKey: .name),
        color: try container.decodeIfPresent(String.self, forKey: .color),
        size: try container.decodeIfPresent(String.self, forKey: .size)
      )
    case "image":
      self = .image(
        src: try container.decode(String.self, forKey: .src),
        alt: try container.decodeIfPresent(String.self, forKey: .alt),
        height: try container.decodeIfPresent(Double.self, forKey: .height),
        fit: try container.decodeIfPresent(String.self, forKey: .fit),
        radius: try container.decodeIfPresent(Double.self, forKey: .radius)
      )
    case "slider":
      self = .slider(
        value: try container.decode(Double.self, forKey: .value),
        min: try container.decodeIfPresent(Double.self, forKey: .min),
        max: try container.decodeIfPresent(Double.self, forKey: .max),
        step: try container.decodeIfPresent(Double.self, forKey: .step),
        label: try container.decodeIfPresent(String.self, forKey: .label),
        color: try container.decodeIfPresent(String.self, forKey: .color),
        onChange: try container.decode(String.self, forKey: .onChange)
      )
    case "stepper":
      self = .stepper(
        value: try container.decode(Double.self, forKey: .value),
        min: try container.decodeIfPresent(Double.self, forKey: .min),
        max: try container.decodeIfPresent(Double.self, forKey: .max),
        step: try container.decodeIfPresent(Double.self, forKey: .step),
        label: try container.decodeIfPresent(String.self, forKey: .label),
        unit: try container.decodeIfPresent(String.self, forKey: .unit),
        onChange: try container.decode(String.self, forKey: .onChange)
      )
    case "chip":
      self = .chip(
        label: try container.decode(String.self, forKey: .label),
        selected: try container.decodeIfPresent(Bool.self, forKey: .selected),
        icon: try container.decodeIfPresent(String.self, forKey: .icon),
        onTap: try container.decode(String.self, forKey: .onTap)
      )
    case "picker":
      self = .picker(
        label: try container.decode(String.self, forKey: .label),
        options: try container.decodeIfPresent([PickerOption].self, forKey: .options),
        min: try container.decodeIfPresent(Double.self, forKey: .min),
        max: try container.decodeIfPresent(Double.self, forKey: .max),
        step: try container.decodeIfPresent(Double.self, forKey: .step),
        minDigits: try container.decodeIfPresent(Int.self, forKey: .minDigits),
        unit: try container.decodeIfPresent(String.self, forKey: .unit),
        value: try container.decode(String.self, forKey: .value),
        onChange: try container.decode(String.self, forKey: .onChange)
      )
    case "pickerGroup":
      self = .pickerGroup(
        label: try container.decode(String.self, forKey: .label),
        separator: try container.decodeIfPresent(String.self, forKey: .separator),
        body: try container.decode([KeyedNode].self, forKey: .body)
      )
    case "input":
      self = .input(
        value: try container.decode(String.self, forKey: .value),
        placeholder: try container.decodeIfPresent(String.self, forKey: .placeholder),
        label: try container.decodeIfPresent(String.self, forKey: .label),
        maxLength: try container.decodeIfPresent(Int.self, forKey: .maxLength),
        onChange: try container.decode(String.self, forKey: .onChange)
      )
    default:
      self = .unknown(type: type)
    }
  }

  func encode(to encoder: Encoder) throws {
    // The shell only decodes; encoding is unused.
  }

  /// The node's type as the payload names it.
  var typeName: String {
    switch self {
    case .text: return "text"
    case .metric: return "metric"
    case .list: return "list"
    case .button: return "button"
    case .progressRing: return "progressRing"
    case .spacer: return "spacer"
    case .toggle: return "toggle"
    case .card: return "card"
    case .stack: return "stack"
    case .row: return "row"
    case .sectionHeader: return "sectionHeader"
    case .divider: return "divider"
    case .icon: return "icon"
    case .image: return "image"
    case .slider: return "slider"
    case .stepper: return "stepper"
    case .chip: return "chip"
    case .picker: return "picker"
    case .pickerGroup: return "pickerGroup"
    case .input: return "input"
    case let .unknown(type): return type
    }
  }
}

/// What the layout containers hold, the rules of the render-tree schema
/// (`layout.ts` of @wearjs/ui). A row holds the listed types, at most
/// rowMaxNodes of them besides spacers, and an image only with a height; a
/// stack holds every node except the ones it refuses, and inside a row only
/// the listed leaves.
enum Containment {
  static let rowHolds: Set<String> = [
    "text", "metric", "icon", "image", "progressRing", "button", "spacer", "stack",
  ]
  static let stackRefuses: Set<String> = ["stack", "card", "list"]
  static let stackInRowHolds: Set<String> = ["text", "metric", "icon", "image", "progressRing"]
  static let rowMaxNodes = 3
  static let rowMaxLabelledButtons = 2
  static let pickerGroupHolds: Set<String> = ["picker"]
  static let pickerGroupMaxNodes = 3
}

/// A button drawn as its glyph alone: iconOnly with an icon.
func isGlyphButton(_ node: BodyNode) -> Bool {
  if case let .button(_, _, _, icon, _, iconOnly) = node { return iconOnly && icon != nil }
  return false
}

private func isButton(_ node: BodyNode) -> Bool {
  if case .button = node { return true }
  return false
}

/// An image has a width of its own only with a height.
private func lacksHeight(_ node: BodyNode) -> Bool {
  if case let .image(_, _, height, _, _) = node { return height == nil }
  return false
}

/// The children a container draws, in order, under their identities. A child
/// the container cannot hold becomes an unknown node named
/// "<type> in <container>", which the view draws as unsupported: in a row a
/// type the row does not hold, an image without a height, and a button after
/// the second when one of the row's buttons shows its label. A row of more
/// than rowMaxNodes nodes besides spacers draws its first ones and, in place
/// of the next, one unknown node "<n> more nodes in row" that stands for the
/// rest. `inRow` is true for a stack inside a row. A picker group draws its
/// pickers, any other child as unsupported, and after its third child one
/// placeholder "<n> more nodes in pickerGroup". A container without rules (a
/// card) draws every child.
func layoutChildren(_ container: String, _ body: [IdentifiedNode], inRow: Bool = false)
  -> [IdentifiedNode]
{
  if container == "pickerGroup" {
    var drawn: [IdentifiedNode] = []
    for (index, child) in body.enumerated() {
      if index == Containment.pickerGroupMaxNodes {
        let rest = body.count - index
        let named = "\(rest) more \(rest == 1 ? "node" : "nodes") in pickerGroup"
        drawn.append(IdentifiedNode(identity: child.identity, node: .unknown(type: named)))
        break
      }
      let type = child.node.typeName
      drawn.append(
        Containment.pickerGroupHolds.contains(type)
          ? child
          : IdentifiedNode(
            identity: child.identity, node: .unknown(type: type + " in pickerGroup"), dimmed: child.dimmed))
    }
    return drawn
  }
  let row = container == "row"
  guard row || container == "stack" else { return body }
  let buttons = body.filter { isButton($0.node) }
  let labelled =
    row && buttons.count > Containment.rowMaxLabelledButtons
    && buttons.contains { !isGlyphButton($0.node) }
  var drawn: [IdentifiedNode] = []
  var nodes = 0
  var buttonCount = 0
  for (index, child) in body.enumerated() {
    let type = child.node.typeName
    if row && type != "spacer" {
      nodes += 1
      if nodes > Containment.rowMaxNodes {
        let rest = body[index...].filter { $0.node.typeName != "spacer" }.count
        let named = "\(rest) more \(rest == 1 ? "node" : "nodes") in row"
        drawn.append(IdentifiedNode(identity: child.identity, node: .unknown(type: named)))
        break
      }
    }
    var refused: Bool
    if row {
      refused = !Containment.rowHolds.contains(type) || lacksHeight(child.node)
    } else if inRow {
      refused = !Containment.stackInRowHolds.contains(type) || lacksHeight(child.node)
    } else {
      refused = Containment.stackRefuses.contains(type)
    }
    if isButton(child.node) {
      buttonCount += 1
      if labelled && buttonCount > Containment.rowMaxLabelledButtons { refused = true }
    }
    drawn.append(
      refused
        ? IdentifiedNode(
          identity: child.identity, node: .unknown(type: type + " in " + container), dimmed: child.dimmed)
        : child)
  }
  return drawn
}

/// A child of a row for its plan: the width it takes on one line in its
/// compact form, or a spacer, which has none.
struct RowChild {
  let width: Double
  let spacer: Bool
}

/// Where a child of a row goes: its offset from the row's start edge and its width.
struct RowSlot: Equatable {
  let x: Double
  let width: Double
}

/// The row layout rule, the same in every renderer (`rowPlan` of
/// @wearjs/preview and of the Wear OS shell, tested with the same table).
/// `equal` (the default, and any unknown value): the row fits when the widest
/// child fits one share, the width less the gaps divided among the children,
/// spacers counted; each child gets its share. `start`, `center`, `end`: the
/// row fits when the natural widths and one gap between each two nodes that
/// are not spacers fit; each child gets its own width, the spacers share what
/// is left (a spacer adds no gap of its own), and without a spacer the group
/// sits at the start, the centre or the end. Half a point of excess still fits,
/// so a measurement rounded up does not stack a row. Nil when the row does
/// not fit and is drawn top to bottom.
func rowPlan(width: Double, gap: Double, arrange: String?, children: [RowChild]) -> [RowSlot]? {
  if children.isEmpty { return [] }
  let tolerance = 0.5
  let gaps = gap * Double(children.count - 1)
  switch arrange {
  case "start", "center", "end":
    let nodes = children.filter { !$0.spacer }
    let used = nodes.reduce(0) { $0 + $1.width } + gap * Double(Swift.max(nodes.count - 1, 0))
    if used > width + tolerance { return nil }
    let free = Swift.max(0, width - used)
    let spacers = children.count - nodes.count
    var x = spacers > 0 ? 0 : arrange == "center" ? free / 2 : arrange == "end" ? free : 0
    var slots: [RowSlot] = []
    var placed = false
    for child in children {
      if child.spacer {
        slots.append(RowSlot(x: x, width: free / Double(spacers)))
        x += free / Double(spacers)
      } else {
        if placed { x += gap }
        slots.append(RowSlot(x: x, width: child.width))
        x += child.width
        placed = true
      }
    }
    return slots
  default:
    let share = (width - gaps) / Double(children.count)
    let widest = children.filter { !$0.spacer }.map { $0.width }.max() ?? 0
    if share < 0 || widest > share + tolerance { return nil }
    return children.indices.map { RowSlot(x: Double($0) * (share + gap), width: share) }
  }
}

/// The text an input node sends for the text the user confirmed: one line,
/// each line break (CR LF, LF, CR, U+2028, U+2029) turned into a space, cut
/// to `maxLength` UTF-16 code units, one unit less where the cut would split
/// a surrogate pair. A `maxLength` below 1, or none, sets no limit. The same
/// rule as `inputText` of @wearjs/ui and of the Wear OS shell, tested with the
/// same table (`inputTexts`). The system's text input has no length limit of
/// its own.
func inputText(_ text: String, maxLength: Int?) -> String {
  let units = Array(text.utf16)
  var line: [UInt16] = []
  line.reserveCapacity(units.count)
  var index = 0
  while index < units.count {
    let unit = units[index]
    switch unit {
    case 0x0D:
      line.append(0x20)
      if index + 1 < units.count && units[index + 1] == 0x0A { index += 1 }
    case 0x0A, 0x2028, 0x2029:
      line.append(0x20)
    default:
      line.append(unit)
    }
    index += 1
  }
  if let limit = maxLength, limit >= 1, line.count > limit {
    let cut = (0xD800...0xDBFF).contains(line[limit - 1]) ? limit - 1 : limit
    line.removeSubrange(cut...)
  }
  return String(decoding: line, as: UTF16.self)
}

/// The lines from which a text is a paragraph: "a paragraph — defined as
/// three or more lines of text"
/// (developer.apple.com/design/human-interface-guidelines/right-to-left).
let paragraphLines = 3

/// The direction of a text's own words, "ltr" or "rtl", from its first strong
/// character; nil for a text without one, such as digits and punctuation
/// alone. A letter of a right-to-left script (the Hebrew, Arabic, Syriac,
/// Thaana, NKo, Samaritan and Mandaic blocks, their presentation forms and the
/// right-to-left blocks outside the basic plane) or a right-to-left mark reads
/// right to left; any other letter or a left-to-right mark reads left to
/// right; digits, punctuation and marks are skipped. The same rule as
/// `ownDirection` of the Wear OS shell, tested with the same table.
func ownDirection(_ text: String) -> String? {
  for scalar in text.unicodeScalars {
    switch scalar.value {
    case 0x200F, 0x061C: return "rtl"
    case 0x200E: return "ltr"
    default: break
    }
    switch scalar.properties.generalCategory {
    case .uppercaseLetter, .lowercaseLetter, .titlecaseLetter, .modifierLetter, .otherLetter:
      return rightToLeftBlocks.contains { $0.contains(scalar.value) } ? "rtl" : "ltr"
    default: continue
    }
  }
  return nil
}

/// The blocks whose letters read right to left.
private let rightToLeftBlocks: [ClosedRange<UInt32>] = [
  0x0590...0x08FF, 0xFB1D...0xFDFF, 0xFE70...0xFEFF, 0x10800...0x10FFF, 0x1E800...0x1EFFF,
]

/// The side the lines of a text align to, "left", "right" or "center", for its
/// `align` token in a `layout` direction ("ltr" or "rtl"), with the direction
/// of its own words (`ownDirection`) and the number of lines it lays out to.
/// Start and end follow the layout direction, so one or two lines sit with
/// the layout. A paragraph (`paragraphLines` or more) whose words read the
/// other way aligns to the start of its own language: "align a paragraph to
/// match its language"
/// (developer.apple.com/design/human-interface-guidelines/right-to-left).
/// Centred text stays centred. The same rule as `lineAlign` of the Wear OS
/// shell, tested with the same table.
func lineAlign(align: String, layout: String, own: String?, lines: Int) -> String {
  if align != "start" && align != "end" { return "center" }
  if lines >= paragraphLines, let own = own, own != layout { return own == "rtl" ? "right" : "left" }
  let startsRight = layout == "rtl"
  return (align == "start") == startsRight ? "right" : "left"
}

/// The number rules of slider, stepper and picker, the same as stepping.ts in @wearjs/ui.
/// Values are "anchor + k * step" for whole k. A slider anchors at min (default
/// 0), has max 1 and a tenth of the range as step by default, and ends at the
/// last grid value at or below max. A stepper anchors at min, or at its own
/// value without one. The text sent for index k is the grid value rounded to the
/// decimals of anchor and step (at most 9), written without exponent or trailing
/// zeros and independent of the locale, so 3 * 0.1 is sent as "0.3".
struct StepGrid: Equatable {
  let anchor: Double
  let step: Double
  let lowest: Int?
  let highest: Int?

  static let maxDecimals = 9
  private static let tolerance = 1e-9

  /// min and max are the schema's props; the parameter names do not shadow the
  /// global functions inside the body because it calls them as Swift.min/Swift.max.
  static func slider(min: Double?, max: Double?, step: Double?) -> StepGrid {
    let low = min ?? 0
    let high = max ?? 1
    return make(anchor: low, step: step ?? (high - low) / 10, min: low, max: high)
  }

  static func stepper(value: Double, min: Double?, max: Double?, step: Double?) -> StepGrid {
    return make(anchor: min ?? value, step: step ?? 1, min: min, max: max)
  }

  /// The range form of a picker: anchored at min, a step of 1 by default.
  static func picker(min: Double, max: Double, step: Double?) -> StepGrid {
    return make(anchor: min, step: step ?? 1, min: min, max: max)
  }

  private static func make(anchor: Double, step: Double, min: Double?, max: Double?) -> StepGrid {
    let safeStep = step > 0 && step.isFinite ? step : 1
    let highest = max.map { Swift.max(0, Int((($0 - anchor) / safeStep + tolerance).rounded(.down))) }
    return StepGrid(anchor: anchor, step: safeStep, lowest: min == nil ? nil : 0, highest: highest)
  }

  /// The index nearest to a value, kept inside the bounds.
  func index(of value: Double) -> Int {
    var k = Int(((value - anchor) / step + 0.5).rounded(.down))
    if let highest = highest, k > highest { k = highest }
    if let lowest = lowest, k < lowest { k = lowest }
    return k
  }

  /// The decimal text of the grid value at index k: what an action carries.
  func text(at k: Int) -> String {
    let places = Swift.min(StepGrid.maxDecimals, Swift.max(StepGrid.decimals(anchor), StepGrid.decimals(step)))
    let rounded = Double(String(format: "%.\(places)f", anchor + Double(k) * step)) ?? 0
    return StepGrid.display(rounded)
  }

  /// Decimals needed to write a number, from its shortest round-trip form.
  static func decimals(_ value: Double) -> Int {
    var text = "\(abs(value))"
    var exponent = 0
    if let e = text.firstIndex(where: { $0 == "e" || $0 == "E" }) {
      exponent = Int(text[text.index(after: e)...]) ?? 0
      text = String(text[..<e])
    }
    var fraction = ""
    if let dot = text.firstIndex(of: ".") { fraction = String(text[text.index(after: dot)...]) }
    while fraction.hasSuffix("0") { fraction.removeLast() }
    return Swift.max(0, fraction.count - exponent)
  }

  /// Plain decimal text: at most 9 decimals, no exponent, no trailing zeros, no "-0".
  /// String(format:) without a locale always writes a decimal point.
  static func display(_ value: Double) -> String {
    var text = String(format: "%.9f", value)
    if text.contains(".") {
      while text.hasSuffix("0") { text.removeLast() }
      if text.hasSuffix(".") { text.removeLast() }
    }
    return text == "-0" || text.isEmpty ? "0" : text
  }
}

/// The values of a picker, the same in every renderer (`pickerColumns` in
/// render-tree-cases.ts, `PickerColumn` of the Wear OS shell, `pickerColumn` of
/// @wearjs/preview): the options in order, or the grid of the range form from
/// min, by step (1 when omitted), to the last grid value at or below max (min
/// alone when max is below it), at most `maxValues` of them. A value is sent as
/// the option id or as the decimal text of the grid value; it is shown as the
/// option label, or as that text with its whole part padded with zeros to
/// `minDigits` and the unit after it.
struct PickerColumn: Equatable {
  let options: [PickerOption]?
  let grid: StepGrid?
  let count: Int
  let minDigits: Int?
  let unit: String?

  /// The most values a range picker draws (`PICKER_MAX_VALUES` of the schema).
  static let maxValues = 1000

  init(options: [PickerOption]?, min: Double?, max: Double?, step: Double?, minDigits: Int?, unit: String?) {
    self.minDigits = minDigits
    self.unit = unit
    if let options = options {
      self.options = options
      grid = nil
      count = options.count
    } else {
      let low = min ?? 0
      let grid = StepGrid.picker(min: low, max: Swift.max(max ?? low, low), step: step)
      self.options = nil
      self.grid = grid
      count = Swift.min((grid.highest ?? 0) + 1, PickerColumn.maxValues)
    }
  }

  /// What a choice of the value at index k sends.
  func value(at k: Int) -> String {
    if let options = options { return options[k].id }
    return grid?.text(at: k) ?? ""
  }

  /// What the picker shows for the value at index k.
  func text(at k: Int) -> String {
    if let options = options { return options[k].label }
    let padded = PickerColumn.pad(value(at: k), minDigits: minDigits)
    return unit.map { padded + " " + $0 } ?? padded
  }

  /// The index of a payload value: the first option with that id, or the grid
  /// value nearest to a plain decimal, kept inside the range. Nil when the
  /// value is not found.
  func index(of value: String) -> Int? {
    if let options = options { return options.firstIndex { $0.id == value } }
    guard let grid = grid, PickerColumn.isPlainDecimal(value), let number = Double(value) else {
      return nil
    }
    return Swift.min(grid.index(of: number), count - 1)
  }

  /// What a choice sends when the picker rests at index k: its value, or nil
  /// when that is the payload's value already.
  func sends(resting k: Int, payload: String) -> String? {
    index(of: payload) == k ? nil : value(at: k)
  }

  /// A minus sign, whole digits without a leading zero (or one zero), and an
  /// optional fraction: the text an action carries.
  static func isPlainDecimal(_ text: String) -> Bool {
    text.range(of: "^-?(0|[1-9][0-9]*)(\\.[0-9]+)?$", options: .regularExpression) != nil
  }

  /// The whole part of a decimal text padded with zeros to minDigits digits,
  /// after the sign: "-5" with 2 is "-05", "5.25" with 2 is "05.25".
  static func pad(_ text: String, minDigits: Int?) -> String {
    guard let digits = minDigits else { return text }
    let negative = text.hasPrefix("-")
    let unsigned = negative ? String(text.dropFirst()) : text
    let whole = unsigned.split(separator: ".", maxSplits: 1, omittingEmptySubsequences: false)
    let wholePart = String(whole.first ?? "")
    let zeros = String(repeating: "0", count: Swift.max(0, digits - wholePart.count))
    return (negative ? "-" : "") + zeros + unsigned
  }
}

/// The rule every image source must satisfy before a file is opened: the
/// pattern of the render-tree schema (`IMAGE_SRC_PATTERN`), which allows only
/// `assets/` plus plain path segments ending in .png, .jpg or .jpeg. The whole
/// string must match, because ICU's `$` also matches before a final newline.
private let imageSourceRule = try? NSRegularExpression(pattern: __WEAR_TOKEN_IMAGE_SRC_PATTERN__)

func isBundledImageSource(_ src: String) -> Bool {
  guard let rule = imageSourceRule else { return false }
  let whole = NSRange(src.startIndex..., in: src)
  guard let match = rule.firstMatch(in: src, options: [], range: whole) else { return false }
  return match.range == whole
}
