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
}

/// A body node with the identity the payload gave it, if any. A key that is
/// not a string of 1 to 64 UTF-16 units (the schema's rule, counted as
/// JavaScript counts) is ignored, not an error.
struct KeyedNode: Codable {
  let key: String?
  let node: BodyNode

  private enum CodingKeys: String, CodingKey { case key }

  init(key: String?, node: BodyNode) {
    self.key = key
    self.node = node
  }

  init(from decoder: Decoder) throws {
    let container = try decoder.container(keyedBy: CodingKeys.self)
    let raw = try? container.decodeIfPresent(String.self, forKey: .key)
    key = raw.flatMap { $0.isEmpty || $0.utf16.count > 64 ? nil : $0 }
    node = try BodyNode(from: decoder)
  }

  func encode(to encoder: Encoder) throws {
    var container = encoder.container(keyedBy: CodingKeys.self)
    try container.encodeIfPresent(key, forKey: .key)
    try node.encode(to: encoder)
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
}

/// The nodes of a body with their identities (see rowIdentities).
func identified(_ body: [KeyedNode]) -> [IdentifiedNode] {
  zip(rowIdentities(body.map { $0.key }), body).map { IdentifiedNode(identity: $0, node: $1.node) }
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

enum BodyNode: Codable {
  case text(value: String, role: String?, color: String?)
  case metric(label: String, value: String, unit: String?, color: String?)
  case list(items: [ListItem], onSelect: String?)
  case button(label: String, onTap: String, role: String?, icon: String?, primaryAction: Bool)
  case progressRing(value: Double, label: String?, color: String?)
  case spacer
  case toggle(label: String, value: Bool, onChange: String)
  case card(body: [KeyedNode])
  case stack(body: [KeyedNode], gap: String?, align: String?)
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
  case unknown(type: String)

  private enum CodingKeys: String, CodingKey {
    case type, value, role, color, label, unit, items, onSelect, onTap, onChange, body, name, size, icon
    case src, alt, height, fit, radius
    case min, max, step, selected, primaryAction
    case gap, align
  }

  init(from decoder: Decoder) throws {
    let container = try decoder.container(keyedBy: CodingKeys.self)
    let type = try container.decode(String.self, forKey: .type)
    switch type {
    case "text":
      self = .text(
        value: try container.decode(String.self, forKey: .value),
        role: try container.decodeIfPresent(String.self, forKey: .role),
        color: try container.decodeIfPresent(String.self, forKey: .color)
      )
    case "metric":
      self = .metric(
        label: try container.decode(String.self, forKey: .label),
        value: try container.decode(String.self, forKey: .value),
        unit: try container.decodeIfPresent(String.self, forKey: .unit),
        color: try container.decodeIfPresent(String.self, forKey: .color)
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
        primaryAction: try container.decodeIfPresent(Bool.self, forKey: .primaryAction) ?? false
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
    case .sectionHeader: return "sectionHeader"
    case .divider: return "divider"
    case .icon: return "icon"
    case .image: return "image"
    case .slider: return "slider"
    case .stepper: return "stepper"
    case .chip: return "chip"
    case let .unknown(type): return type
    }
  }
}

/// What the layout containers hold, the rules of the render-tree schema
/// (`layout.ts` of @wearjs/ui). A stack holds every node except the ones it
/// refuses.
enum Containment {
  static let stackRefuses: Set<String> = ["stack", "card", "list"]
}

/// The children a container draws, in order, under their identities: a child
/// the container cannot hold becomes an unknown node named "<type> in <container>",
/// which the view draws as unsupported. A container without rules (a card)
/// draws every child.
func layoutChildren(_ container: String, _ body: [IdentifiedNode]) -> [IdentifiedNode] {
  guard container == "stack" else { return body }
  return body.map { child in
    let type = child.node.typeName
    guard Containment.stackRefuses.contains(type) else { return child }
    return IdentifiedNode(identity: child.identity, node: .unknown(type: type + " in stack"))
  }
}

/// The number rules of slider and stepper, the same as stepping.ts in @wearjs/ui.
/// Values are "anchor + k * step" for whole k. A slider anchors at min (default
/// 0), has max 1 and a tenth of the range as step by default, and ends at the
/// last grid value at or below max. A stepper anchors at min, or at its own
/// value without one. The text sent for index k is the grid value rounded to the
/// decimals of anchor and step (at most 9), written without exponent or trailing
/// zeros and independent of the locale, so 3 * 0.1 is sent as "0.3".
struct StepGrid {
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
