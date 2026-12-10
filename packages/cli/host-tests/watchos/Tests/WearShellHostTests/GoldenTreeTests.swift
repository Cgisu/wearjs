import Foundation
import Testing

/// The golden render trees of @wearjs/ui (packages/ui/src/fixtures/), which the
/// JS side's serializer and schema tests check, decoded by the shell. Every
/// node must decode as its own type, never as unknown, with every prop the
/// tree gives it, and every container must draw all its children. The folder
/// is named by WEAR_UI_FIXTURES.
@Suite(.serialized)
struct GoldenTreeTests {
  /// Props a tree may carry that this shell does not decode, by node type,
  /// as the schema records them.
  private static let undecoded: [String: Set<String>] = ["picker": ["wrap"]]

  private func fixtures() throws -> [(name: String, data: Data)] {
    let folder = try #require(
      ProcessInfo.processInfo.environment["WEAR_UI_FIXTURES"], "WEAR_UI_FIXTURES names the fixture folder")
    let names = try FileManager.default.contentsOfDirectory(atPath: folder)
      .filter { $0.hasSuffix(".json") }.sorted()
    let files = try names.map { name in
      (name: name, data: try Data(contentsOf: URL(fileURLWithPath: folder).appendingPathComponent(name)))
    }
    try #require(files.count >= 3)
    return files
  }

  /// The props of a decoded node as the schema names them; a default the
  /// decoder fills in (false) is left out. Containers' bodies are compared
  /// child by child instead.
  private func props(_ keyed: KeyedNode) -> [String: Any] {
    var out: [String: Any] = [:]
    func put(_ key: String, _ value: Any?) {
      if let value = value { out[key] = value }
    }
    put("key", keyed.key)
    put("dimmed", keyed.dimmed)
    switch keyed.node {
    case let .text(value, role, color, animate):
      put("value", value); put("role", role); put("color", color); put("animate", animate)
    case let .metric(label, value, unit, color, animate):
      put("label", label); put("value", value); put("unit", unit); put("color", color)
      put("animate", animate)
    case let .list(items, onSelect):
      out["items"] = items.map { item -> [String: Any] in
        var entry: [String: Any] = ["id": item.id, "label": item.label]
        if let detail = item.detail { entry["detail"] = detail }
        if let icon = item.icon { entry["icon"] = icon }
        return entry
      }
      put("onSelect", onSelect)
    case let .button(label, onTap, role, icon, primaryAction, iconOnly):
      put("label", label); put("onTap", onTap); put("role", role); put("icon", icon)
      if primaryAction { out["primaryAction"] = true }
      if iconOnly { out["iconOnly"] = true }
    case let .progressRing(value, label, color):
      put("value", value); put("label", label); put("color", color)
    case .spacer, .divider, .card:
      break
    case let .toggle(label, value, onChange):
      put("label", label); put("value", value); put("onChange", onChange)
    case let .stack(_, gap, align):
      put("gap", gap); put("align", align)
    case let .row(_, gap, align, arrange):
      put("gap", gap); put("align", align); put("arrange", arrange)
    case let .sectionHeader(label):
      put("label", label)
    case let .icon(name, color, size):
      put("name", name); put("color", color); put("size", size)
    case let .image(src, alt, height, fit, radius):
      put("src", src); put("alt", alt); put("height", height); put("fit", fit); put("radius", radius)
    case let .slider(value, min, max, step, label, color, onChange):
      put("value", value); put("min", min); put("max", max); put("step", step)
      put("label", label); put("color", color); put("onChange", onChange)
    case let .stepper(value, min, max, step, label, unit, onChange):
      put("value", value); put("min", min); put("max", max); put("step", step)
      put("label", label); put("unit", unit); put("onChange", onChange)
    case let .chip(label, selected, icon, onTap):
      put("label", label); put("selected", selected); put("icon", icon); put("onTap", onTap)
    case let .picker(label, options, min, max, step, minDigits, unit, value, onChange):
      put("label", label)
      put("options", options?.map { ["id": $0.id, "label": $0.label] })
      put("min", min); put("max", max); put("step", step); put("minDigits", minDigits)
      put("unit", unit); put("value", value); put("onChange", onChange)
    case let .pickerGroup(label, separator, _):
      put("label", label); put("separator", separator)
    case let .input(value, placeholder, label, maxLength, onChange):
      put("value", value); put("placeholder", placeholder); put("label", label)
      put("maxLength", maxLength); put("onChange", onChange)
    case let .unknown(type):
      out["unknown"] = type
    }
    return out
  }

  /// The props of a tree's node that the decoder is expected to keep.
  private func expectedProps(_ raw: [String: Any]) -> [String: Any] {
    let type = raw["type"] as? String ?? ""
    let skipped = (GoldenTreeTests.undecoded[type] ?? []).union(["type", "body"])
    var out = raw.filter { !skipped.contains($0.key) }
    for flag in ["primaryAction", "iconOnly"] where out[flag] as? Bool == false {
      out.removeValue(forKey: flag)
    }
    return out
  }

  private func canonical(_ object: [String: Any]) throws -> String {
    String(decoding: try JSONSerialization.data(withJSONObject: object, options: [.sortedKeys]), as: UTF8.self)
  }

  private func children(_ node: BodyNode) -> [KeyedNode]? {
    switch node {
    case let .card(body), let .stack(body, _, _), let .row(body, _, _, _), let .pickerGroup(_, _, body):
      return body
    default:
      return nil
    }
  }

  /// What one tree holds, collected while it is compared.
  private struct Walk {
    var rawTypes: [String] = []
    var decodedTypes: [String] = []
    var icons: [String] = []
    var images: [String] = []
  }

  /// Compares a body of the tree with the decoded one, node by node, and
  /// checks that the container draws every child.
  private func compare(
    _ raw: [[String: Any]], _ decoded: [KeyedNode], container: String?, inRow: Bool, path: String,
    _ walk: inout Walk
  ) throws {
    #expect(raw.count == decoded.count, "\(path): number of nodes")
    if let container = container {
      let drawn = layoutChildren(container, identified(decoded), inRow: inRow)
      #expect(drawn.map { $0.node.typeName } == decoded.map { $0.node.typeName }, "\(path): drawn by the \(container)")
    }
    for (index, (rawNode, keyed)) in zip(raw, decoded).enumerated() {
      let at = "\(path)/\(index)"
      let type = rawNode["type"] as? String ?? "?"
      walk.rawTypes.append(type)
      walk.decodedTypes.append(keyed.node.typeName)
      if case .unknown = keyed.node { Issue.record("\(at): \(type) decodes as unknown") }
      #expect(try canonical(props(keyed)) == canonical(expectedProps(rawNode)), "\(at) (\(type))")
      switch keyed.node {
      case let .icon(name, _, _): walk.icons.append(name)
      case let .button(_, _, _, icon, _, _): walk.icons += icon.map { [$0] } ?? []
      case let .chip(_, _, icon, _): walk.icons += icon.map { [$0] } ?? []
      case let .list(items, _): walk.icons += items.compactMap { $0.icon }
      case let .image(src, _, _, _, _): walk.images.append(src)
      default: break
      }
      let rawBody = rawNode["body"] as? [[String: Any]]
      let body = children(keyed.node)
      #expect((rawBody == nil) == (body == nil), "\(at): body")
      if let rawBody = rawBody, let body = body {
        try compare(
          rawBody, body, container: type, inRow: container == "row", path: at, &walk)
      }
    }
  }

  @Test func everyGoldenTreeDecodesNodeByNodeWithItsProps() throws {
    for fixture in try fixtures() {
      let payload = try RenderPayload.decode(from: fixture.data)
      let raw = try #require(try JSONSerialization.jsonObject(with: fixture.data) as? [String: Any])
      let screen = try #require(raw["screen"] as? [String: Any])
      #expect(payload.matchesSchema, "\(fixture.name)")
      #expect(payload.version == raw["version"] as? Int)
      #expect(payload.canGoBack == raw["canGoBack"] as? Bool)
      #expect(payload.renderId == raw["renderId"] as? Int)
      #expect(payload.depth == raw["depth"] as? Int)
      #expect(payload.theme == raw["theme"] as? [String: String])
      #expect(payload.screen.title == screen["title"] as? String)

      var walk = Walk()
      try compare(
        try #require(screen["body"] as? [[String: Any]]), payload.screen.body, container: nil,
        inRow: false, path: fixture.name, &walk)
      #expect(walk.decodedTypes == walk.rawTypes, "\(fixture.name): node types in order")
      #expect(!walk.decodedTypes.isEmpty)
      for icon in walk.icons {
        #expect(symbolName(for: icon) != nil, "\(fixture.name): icon \(icon)")
      }
      for src in walk.images {
        #expect(isBundledImageSource(src), "\(fixture.name): image \(src)")
      }
    }
  }
}
