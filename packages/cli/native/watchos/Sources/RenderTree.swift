import Foundation

/// Codable mirror of the @wearjs/ui render-tree schema v1. Unknown node
/// types decode as .unknown so newer apps degrade instead of crashing.
struct RenderPayload: Codable {
  let version: Int
  let screen: ScreenNode
  let canGoBack: Bool
  /// Semantic color name → hex, overriding the built-in brand defaults.
  let theme: [String: String]?
  /// Monotonic id of this render, echoed with every action so JS can run the
  /// handler from the tree that was tapped. Absent from older apps.
  let renderId: Int?
  /// Screens below this one on the JS navigation stack (0 at the root). Absent
  /// from older apps, which get the single-screen fallback.
  let depth: Int?
}

extension RenderPayload {
  /// Decodes a render payload. A payload from a newer schema may not decode at
  /// all; its version is still readable, so it becomes an empty payload of that
  /// version, which the view shows as "update the shell". Any other payload
  /// that does not decode throws the decoder's error.
  static func decode(from data: Data) throws -> RenderPayload {
    do {
      return try JSONDecoder().decode(RenderPayload.self, from: data)
    } catch {
      struct VersionProbe: Decodable { let version: Int }
      if let probe = try? JSONDecoder().decode(VersionProbe.self, from: data),
        probe.version > supportedSchemaVersion
      {
        return RenderPayload(
          version: probe.version, screen: ScreenNode(title: nil, body: []),
          canGoBack: false, theme: nil, renderId: nil, depth: nil)
      }
      throw error
    }
  }

  /// The payload kept for each stack depth after `incoming` arrives: entries
  /// above its depth are dropped, missing lower entries are filled with
  /// `incoming`, and `incoming` is stored at its depth (index = depth). A
  /// payload without a depth clears the cache.
  static func cacheLevels(_ levels: [RenderPayload], _ incoming: RenderPayload) -> [RenderPayload] {
    guard let depth = incoming.depth, depth >= 0 else { return [] }
    var next = Array(levels.prefix(depth))
    while next.count < depth { next.append(incoming) }
    next.append(incoming)
    return next
  }
}

/// The highest render-tree schema version this shell can draw.
let supportedSchemaVersion = WearGenerated.schemaVersion

struct ScreenNode: Codable {
  let title: String?
  let body: [BodyNode]
}

struct ListItem: Codable, Identifiable {
  let id: String
  let label: String
  let detail: String?
  /// Semantic icon name drawn before the label; absent from older apps.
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
  case card(body: [BodyNode])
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
      self = .card(body: try container.decode([BodyNode].self, forKey: .body))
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
