/**
 * Swift sources for the watchOS host shell: QuickJS runtime wrapper, the
 * render-tree model (Codable mirror of @wearjs/ui schema v1), and the
 * SwiftUI renderer.
 */

import { normalizeAllowList } from '../network-policy'
import { DEFAULT_CAPABILITIES, disabledPlugins, type ShellCapabilities } from './capabilities'
import { IMAGE_SRC_PATTERN } from '../assets'
import { swiftSymbolCases } from './icon-table'

/** The app delegate carries what the system hands the app outside the views. */
const hasAppDelegate = (capabilities: ShellCapabilities): boolean =>
  capabilities.health || capabilities.phoneLink || capabilities.notifications

export const wearAppSwiftFor = (
  capabilities: ShellCapabilities = DEFAULT_CAPABILITIES,
): string => `import SwiftUI
${capabilities.health || capabilities.phoneLink || capabilities.notifications ? 'import WatchKit\n' : ''}${capabilities.phoneLink ? 'import WatchConnectivity\n' : ''}${capabilities.notifications ? 'import UserNotifications\n' : ''}
@main
struct WearShellApp: App {
${
  capabilities.phoneLink
    ? `  /// The phone link is activated at launch, so a message that wakes the app
  /// is delivered once the runtime has registered the plugin.
  init() {
    WearPhoneLinkSource.shared.activate()
  }

`
    : ''
}${
  hasAppDelegate(capabilities)
    ? `  /// The system calls this delegate for what it hands the app outside the
  /// views: ${[
    capabilities.health ? 'the recovery of an interrupted workout' : '',
    capabilities.phoneLink ? 'the background task a queued phone message wakes the app with' : '',
    capabilities.notifications ? 'the launch that gives the notification center its delegate' : '',
  ]
    .filter(Boolean)
    .join(', ')
    .replace(/, ([^,]*)$/, ' and $1')}.
  @WKApplicationDelegateAdaptor(WearAppDelegate.self) private var appDelegate
`
    : ''
}  @StateObject private var model = RenderModel()
  /// The app's phase, as the system reports it (developer.apple.com/documentation/swiftui/scenephase).
  @Environment(\\.scenePhase) private var scenePhase

  var body: some Scene {
    WindowGroup {
      RenderTreeView(model: model)
        .onAppear { model.startRuntimeIfNeeded() }
        // Runs when the view appears and again each time the phase changes;
        // the runtime tells the JS app, which runs its onPause and onResume.
        .task(id: scenePhase) { model.reportPhase(Self.name(of: scenePhase)) }
    }
  }

  private static func name(of phase: ScenePhase) -> String {
    switch phase {
    case .active: return "active"
    case .inactive: return "inactive"
    case .background: return "background"
    @unknown default: return "inactive"
    }
  }
}
${
  hasAppDelegate(capabilities)
    ? `
final class WearAppDelegate: NSObject, WKApplicationDelegate {${
        capabilities.notifications
          ? `
  /// The notification center's delegate is set before anything else runs, so a
  /// tap on a notification that launched the app is received.
  func applicationDidFinishLaunching() {
    WearNotifications.shared.activate()${
      capabilities.push
        ? `
    WKApplication.shared().registerForRemoteNotifications()`
        : ''
    }
  }${
    capabilities.push
      ? `

  func didRegisterForRemoteNotifications(withDeviceToken deviceToken: Data) {
    WearNotifications.shared.pushRegistered(token: deviceToken)
  }

  func didFailToRegisterForRemoteNotificationsWithError(_ error: Error) {
    WearNotifications.shared.pushFailed(error)
  }`
      : ''
  }
`
          : ''
      }${
        capabilities.health
          ? `
  func handleActiveWorkoutRecovery() {
    WearHealthSource.shared.recoverActiveWorkout()
  }
`
          : ''
      }${
        capabilities.phoneLink
          ? `
  /// Every task the system hands over is completed. A WatchConnectivity task
  /// is kept until the system has no more content pending for the app and the
  /// phone link has written what it received (at most 20 seconds), so queued
  /// messages are in the inbox before the app is suspended again.
  func handle(_ backgroundTasks: Set<WKRefreshBackgroundTask>) {
    for task in backgroundTasks {
      if task is WKWatchConnectivityRefreshBackgroundTask {
        WearPhoneLinkSource.shared.activate()
        finish(task, deadline: Date().addingTimeInterval(20))
      } else {
        task.setTaskCompletedWithSnapshot(false)
      }
    }
  }

  private func finish(_ task: WKRefreshBackgroundTask, deadline: Date) {
    let pending = WCSession.isSupported() && WCSession.default.hasContentPending
    if !pending {
      // Queued behind every write the delegate calls started.
      WearPhoneLinkSource.shared.afterWrites {
        DispatchQueue.main.async { task.setTaskCompletedWithSnapshot(false) }
      }
    } else if Date() >= deadline {
      task.setTaskCompletedWithSnapshot(false)
    } else {
      DispatchQueue.main.asyncAfter(deadline: .now() + 0.25) {
        self.finish(task, deadline: deadline)
      }
    }
  }
`
          : ''
      }}
`
    : ''
}`

/**
 * The render-tree types the shell decodes, with the pure rules that go with
 * them (stack levels, slider and stepper numbers, image sources). The file
 * needs Foundation only, so the decoder unit tests (UnitTests/) also build
 * and run for macOS without a simulator.
 */
export const renderTreeSwift = `import Foundation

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

  /// The payload kept for each stack depth after \`incoming\` arrives: entries
  /// above its depth are dropped, missing lower entries are filled with
  /// \`incoming\`, and \`incoming\` is stored at its depth (index = depth). A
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
let supportedSchemaVersion = 1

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
    let rounded = Double(String(format: "%.\\(places)f", anchor + Double(k) * step)) ?? 0
    return StepGrid.display(rounded)
  }

  /// Decimals needed to write a number, from its shortest round-trip form.
  static func decimals(_ value: Double) -> Int {
    var text = "\\(abs(value))"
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
/// pattern of the render-tree schema (\`IMAGE_SRC_PATTERN\`), which allows only
/// \`assets/\` plus plain path segments ending in .png, .jpg or .jpeg. The whole
/// string must match, because ICU's \`$\` also matches before a final newline.
private let imageSourceRule = try? NSRegularExpression(pattern: ${JSON.stringify(IMAGE_SRC_PATTERN)})

func isBundledImageSource(_ src: String) -> Bool {
  guard let rule = imageSourceRule else { return false }
  let whole = NSRange(src.startIndex..., in: src)
  guard let match = rule.firstMatch(in: src, options: [], range: whole) else { return false }
  return match.range == whole
}
`

export const renderModelSwift = `import Foundation

/// Observable state driving the SwiftUI renderer, updated by WearRuntime.
final class RenderModel: ObservableObject {
  @Published var payload: RenderPayload?
  /// The last payload received for each stack depth (index = depth).
  @Published private(set) var levels: [RenderPayload] = []
  /// Stack levels 1...depth, mirrored by the NavigationStack path.
  @Published private(set) var path: [Int] = []
  /// Back actions sent for user pops whose renders have not arrived yet.
  private var pendingBacks = 0
  private var runtime: WearRuntime?
  /// The row at the top of each level's list. Not published: see WearScrollTracker.
  let scroll = WearScrollTracker()
  /// The last phase reported before the runtime existed, or since.
  private var phase: String?

  /// Takes the payloads of the screens below the top one, ahead of the first
  /// render of a restored stack. They fill the level cache and change nothing
  /// on screen: the render that follows shows the top screen with the whole
  /// path at once, so back goes to the screen below without animating through it.
  func seed(_ payloads: [RenderPayload]) {
    levels = payloads
  }

  /// Whether a level is the one on screen (not covered by a pushed screen).
  /// Read in event handlers, never in a view body.
  func isTopLevel(_ level: Int) -> Bool {
    level == path.count
  }

  /// Takes an incoming payload (main thread). Never sends an action: programmatic
  /// path changes must not echo back to JS as a user pop.
  func apply(_ incoming: RenderPayload) {
    guard let depth = incoming.depth, depth >= 0 else {
      payload = incoming
      levels = []
      path = []
      pendingBacks = 0
      scroll.forget(levelsAbove: -1)
      return
    }
    if pendingBacks > 0 {
      if depth > path.count {
        // A render from before an earlier pop in a multi-level pop; the view
        // already left that level.
        pendingBacks -= 1
        return
      }
      pendingBacks = 0
    }
    payload = incoming
    scroll.forget(levelsAbove: depth)
    levels = RenderPayload.cacheLevels(levels, incoming)
    let target = depth > 0 ? Array(1...depth) : []
    if path != target { path = target }
  }

  /// The user shortened the path (back button or edge swipe): update the
  /// mirror immediately and tell JS to pop once per level.
  func userSetPath(_ newPath: [Int]) {
    guard newPath != path else { return }
    guard newPath.count < path.count else {
      path = newPath
      return
    }
    let popped = path.count - newPath.count
    path = newPath
    scroll.forget(levelsAbove: newPath.count)
    levels = Array(levels.prefix(newPath.count + 1))
    pendingBacks = popped
    for _ in 0..<popped { send(handlerId: "__back") }
  }

  func startRuntimeIfNeeded() {
    if runtime == nil {
      runtime = WearRuntime(model: self)
      if let phase = phase { runtime?.reportPhase(phase) }
    }
  }

  /// The app's phase changed: "active", "inactive" or "background".
  func reportPhase(_ phase: String) {
    self.phase = phase
    runtime?.reportPhase(phase)
  }

#if DEBUG
  /// Development builds only: the script restarts, so the UI forgets the old
  /// app's screens and stack; the new script draws its first screen. Main thread.
  func resetForReload() {
    payload = nil
    levels = []
    path = []
    pendingBacks = 0
    scroll.forget(levelsAbove: -1)
  }

  /// Development builds only: what the screen says when the new script did not load.
  func showReloadFailure() {
    let json = #"{"version":1,"screen":{"title":"Reload failed","body":[{"type":"text","value":"The new script did not load. Fix the error and save again.","role":"body"}]},"canGoBack":false}"#
    if let payload = try? JSONDecoder().decode(RenderPayload.self, from: Data(json.utf8)) {
      apply(payload)
    }
  }
#endif

  func send(handlerId: String, value: String? = nil, renderId: Int? = nil) {
    runtime?.sendAction(handlerId: handlerId, value: value, renderId: renderId)
  }
}
`

export const appPluginsSwift = `import Foundation

// App-owned native code: "wear sync" never overwrites this file. Called once
// from WearRuntime.init after the built-in plugins are registered. Register a
// handler for a plugin that calls into the bridge, for example:
//
//   runtime.registerPlugin("Greeter") { method, argsJson, complete in
//     complete("{\\"greeting\\":\\"hello\\"}", nil) // or complete(nil, "error message")
//   }
//
// and send an event to the plugin's JS listeners at any time with
//
//   runtime.emitPluginEvent("Greeter", "greeted", dataJson: "{\\"name\\":\\"Ada\\"}")
func registerAppPlugins(_ runtime: WearRuntime) {
}
`

export const wearRuntimeSwift = (
  capabilities: ShellCapabilities = DEFAULT_CAPABILITIES,
  allowedHosts: string[] = [],
): string => `import Foundation
${capabilities.secureStorage ? 'import Security\n' : ''}import WatchKit

/// Trampoline for the C host callback (C function pointers cannot capture).
private func wearHostTrampoline(
  op: UnsafePointer<CChar>?, payload: UnsafePointer<CChar>?
) -> UnsafeMutablePointer<CChar>? {
  guard let op = op else { return nil }
  let opString = String(cString: op)
  let payloadString = payload.map { String(cString: $0) } ?? ""
  guard let result = WearRuntime.shared?.handleHost(op: opString, payload: payloadString) else {
    return nil
  }
  return strdup(result)
}

/// Hosts the app may reach (wear.config.json network.allow). Empty allows any
/// HTTPS host; "*.example.com" matches subdomains of example.com.
private let wearNetworkAllow: [String] = ${JSON.stringify(normalizeAllowList(allowedHosts))}

/// Returns why a request must not be sent, or nil when the policy allows it.
/// Release builds allow https only; debug builds also allow http to loopback.
private func wearNetworkViolation(_ url: URL) -> String? {
  let scheme = (url.scheme ?? "").lowercased()
  var host = (url.host ?? "").lowercased()
  if host.hasSuffix(".") { host.removeLast() }
  if host.isEmpty { return "URL has no host" }
  if scheme != "https" {
    #if DEBUG
    if scheme == "http" && ["localhost", "127.0.0.1", "::1"].contains(host) { return nil }
    #endif
    return "only https URLs are allowed"
  }
  return wearHostAllowed(host, wearNetworkAllow) ? nil : "host \\(host) is not in network.allow"
}

/// Known plugins whose handler is not generated, with the capability that enables each.
private let wearDisabledPlugins: [String: String] = ${
  disabledPlugins(capabilities).length === 0
    ? '[:]'
    : `[${disabledPlugins(capabilities)
        .map(([plugin, capability]) => `${JSON.stringify(plugin)}: ${JSON.stringify(capability)}`)
        .join(', ')}]`
}

/// The host part of the network policy alone: why \`url\`'s host is outside a
/// non-empty network.allow, or nil. Sign-in checks its authorization URL with it.
func wearAllowListViolation(_ url: URL) -> String? {
  let host = (url.host ?? "").lowercased()
  if host.isEmpty { return wearNetworkAllow.isEmpty ? nil : "URL has no host" }
  return wearHostAllowed(host, wearNetworkAllow) ? nil : "host \\(host) is not in network.allow"
}

/// One fetch. Applies the network policy to every redirect target: a rejected
/// redirect is not followed, and the reason is kept so the fetch reports it as
/// a policy error. Follows at most wearMaxRedirects redirects, and once a
/// redirect leaves the host of the hop before it, the Authorization and Cookie
/// headers the script set are no longer sent (WearRedirects), as on Wear OS.
/// Collects the body up to wearMaxFetchBodyBytes and cancels the request beyond
/// it. Its callbacks run on the session's serial delegate queue.
private final class WearFetchDelegate: NSObject, URLSessionDataDelegate {
  private var violation: String?
  private var tooManyRedirects = false
  private var redirects: WearRedirects
  private var body = WearBoundedBody()
  private let done: (_ status: Int, _ body: String, _ error: String) -> Void

  init(origin: URL, done: @escaping (_ status: Int, _ body: String, _ error: String) -> Void) {
    self.redirects = WearRedirects(origin: origin)
    self.done = done
  }

  func urlSession(
    _ session: URLSession, dataTask: URLSessionDataTask, didReceive response: URLResponse,
    completionHandler: @escaping (URLSession.ResponseDisposition) -> Void
  ) {
    completionHandler(body.accept(expectedLength: response.expectedContentLength) ? .allow : .cancel)
  }

  func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive data: Data) {
    if !body.append(data) { dataTask.cancel() }
  }

  func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
    if let reason = violation {
      done(0, "", "blocked by network policy: \\(reason)")
    } else if tooManyRedirects {
      done(0, "", "too many redirects")
    } else if body.exceeded {
      done(0, "", wearFetchLimitMessage(body.limit))
    } else {
      let status = (task.response as? HTTPURLResponse)?.statusCode ?? 0
      done(status, String(data: body.data, encoding: .utf8) ?? "", error?.localizedDescription ?? "")
    }
  }

  func urlSession(
    _ session: URLSession, task: URLSessionTask,
    willPerformHTTPRedirection response: HTTPURLResponse,
    newRequest request: URLRequest,
    completionHandler: @escaping (URLRequest?) -> Void
  ) {
    if let url = request.url, let reason = wearNetworkViolation(url) {
      violation = reason
      completionHandler(nil)
    } else if let url = request.url {
      guard redirects.follow(to: url) else {
        tooManyRedirects = true
        completionHandler(nil)
        return
      }
      var next = request
      if redirects.dropsCredentials {
        next.setValue(nil, forHTTPHeaderField: "Authorization")
        next.setValue(nil, forHTTPHeaderField: "Cookie")
      }
      completionHandler(next)
    } else {
      violation = "redirect has no URL"
      completionHandler(nil)
    }
  }
}

/// A plugin method handler. Completes with (dataJson, errorMessage).
typealias WearPluginHandler =
  (_ method: String, _ argsJson: String, _ complete: @escaping (String?, String?) -> Void) -> Void

/// The JavaScript runtime for the wear.js watchOS shell: a vendored QuickJS
/// engine plus the host operations bootstrap.js multiplexes through
/// __wearHost (console, timers, fetch, the plugin bridge).
final class WearRuntime {
  static var shared: WearRuntime?

  private let model: RenderModel
  /// All engine access happens on this serial executor — QuickJS is not
  /// thread-safe, and long-running app JS must never block the UI thread. It is
  /// one thread with a 4 MiB stack (WearPolicy.swift), not a dispatch queue,
  /// whose worker threads have too little stack for deep app code.
  private let jsQueue = WearJsThread(name: "wear-js")
  private var engine: UnsafeMutableRawPointer?
  private var timers: [Int: DispatchWorkItem] = [:] // accessed on jsQueue only
  private var plugins: [String: WearPluginHandler] = [:]
  /// The plugins the shell registered itself, whose messages are classified by
  /// their wording (WearError.classify). Set once they are registered.
  private var builtInPlugins = Set<String>()
  /// The snapshot a JS app saved for a relaunch (see WearSnapshot.swift).
  private let snapshots = WearSnapshotFile.standard()
  /// Identifies the running script. A timer, a fetch or a plugin call remembers
  /// the value it was started under, and its answer is dropped when the value
  /// has moved on: ids such as timer 1 or callback 1 are reused by a new script.
  private let generationLock = NSLock()
  private var scriptGeneration = 0
  /// Plugin state that belongs to one script, reset when a development reload
  /// replaces it. Most native state stays across that; these hooks stop what
  /// would otherwise go on for a script that is gone. Appended to while the
  /// plugins register, run on the JS queue.
  private var scriptResetHooks: [() -> Void] = []
  private var generation: Int {
    generationLock.lock()
    defer { generationLock.unlock() }
    return scriptGeneration
  }
#if DEBUG
  /// Development builds only: the link to the dev server (see WearDevChannel).
  private var devChannel: WearDevChannel?
#endif

  init(model: RenderModel) {
    self.model = model
    WearRuntime.shared = self
    wear_set_host(wearHostTrampoline)

    registerUiPlugin()
    ${capabilities.haptics ? 'registerHapticsPlugin()' : '// haptics capability off (wear.config.json capabilities.haptics)'}
    ${capabilities.storage ? 'registerStoragePlugin()' : '// storage capability off (wear.config.json capabilities.storage)'}
    ${capabilities.health ? 'registerHealthPlugin()' : '// health capability off (wear.config.json capabilities.health)'}
    ${capabilities.secureStorage ? 'registerSecureStoragePlugin()' : '// secureStorage capability off (wear.config.json capabilities.secureStorage)'}${capabilities.phoneLink ? '\n    registerPhoneLinkPlugin()' : ''}${capabilities.notifications ? '\n    registerNotificationsPlugin()' : ''}${capabilities.sessions ? '\n    registerSessionsPlugin()' : ''}${capabilities.motion ? '\n    registerMotionPlugin()' : ''}${capabilities.location ? '\n    registerLocationPlugin()' : ''}${capabilities.buttons ? '\n    registerButtonsPlugin()' : ''}${capabilities.speech ? '\n    registerSpeechPlugin()' : ''}${capabilities.signIn ? '\n    registerSignInPlugin()' : ''}${capabilities.attestation ? '\n    registerAttestationPlugin()' : ''}
    builtInPlugins = Set(plugins.keys)
    // App-owned handlers (Native/AppPlugins.swift).
    registerAppPlugins(self)

#if DEBUG
    // Started before the bootstrap script runs, so the script can see whether
    // a channel exists. Absent without WEAR_DEV_TRANSPORT in the environment.
    if let config = WearDevChannel.Config.fromEnvironment() {
      let channel = WearDevChannel(config: config, runtime: self)
      devChannel = channel
      channel.start()
    }
#endif

    jsQueue.async { [self] in
      engine = wear_engine_new()
      loadBundledScript(name: "bootstrap", subdirectory: nil)
#if DEBUG
      // Gives the developer-tools hook its transport; only when a channel exists.
      if devChannel != nil {
        evaluateNow(WearDevChannel.bootstrapScript, filename: "devchannel.js")
      }
#endif
      // A snapshot the app saved when it left the front, offered to the app
      // before its bundle runs. It is read once: the file is gone after this.
      if let restored = snapshots.take(
        now: Date(), version: WearSnapshot.appVersion(), build: WearSnapshot.appBuild())
      {
        // The scroll positions reach the render model before any render of the
        // app does: both go through the main queue, in this order.
        if !restored.scroll.isEmpty {
          let positions = restored.scroll
          let generation = self.generation
          DispatchQueue.main.async { [weak self] in
            if let self = self, self.generation == generation {
              self.model.scroll.restore(positions)
            }
          }
        }
        evaluateNow(WearSnapshot.restoreScript(restored.snapshot), filename: "restore.js")
      }
      if !loadBundledScript(name: "app", subdirectory: "app") {
        print("[wear] no app/app.js in the bundle — run \\"wear sync\\"")
      }
    }
  }

  deinit {
#if DEBUG
    devChannel?.stop()
#endif
    let engine = self.engine
    jsQueue.async {
      if let engine = engine {
        wear_engine_free(engine)
      }
    }
  }

#if DEBUG
  /// Development builds only. Runs \`source\` as the app script in place of the
  /// current one, on the JS queue:
  ///
  /// - the generation moves on, so no answer to a request of the old script
  ///   (fetch, plugin call, render) reaches the new one, and every timer of the
  ///   old script is cancelled and forgotten (their ids start again at 1);
  /// - the QuickJS runtime and context of the old script are freed and a new
  ///   engine is created; globals, closures and pending jobs are gone with it;
  /// - the dev channel says hello again and drops what the old script posted;
  /// - the render model forgets the old screens;
  /// - bootstrap.js, the transport script and then \`source\` are evaluated;
  /// - a snapshot saved for a relaunch is discarded, and none is offered: the
  ///   new script starts fresh.
  ///
  /// What stays: registered plugins and their native state (storage values,
  /// a running health stream, which the new script subscribes to again) and
  /// the dev channel, except the per-script state each plugin resets through
  /// scriptResetHooks (the speech and cue that are playing, a sign-in that
  /// waits, attestation calls that wait). When \`source\` throws while
  /// loading, the error goes through the channel and the screen says that the
  /// reload failed; the next successful reload recovers.
  func restartScript(_ source: String, build: String) {
    jsQueue.async { [self] in
      generationLock.lock()
      scriptGeneration += 1
      generationLock.unlock()
      for work in timers.values { work.cancel() }
      timers.removeAll()
      for hook in scriptResetHooks { hook() }
      snapshots.remove()
      if let old = engine {
        engine = nil
        wear_engine_free(old)
      }
      devChannel?.scriptRestarting()
      DispatchQueue.main.async { [weak self] in self?.model.resetForReload() }
      engine = wear_engine_new()
      loadBundledScript(name: "bootstrap", subdirectory: nil)
      if devChannel != nil {
        evaluateNow(WearDevChannel.bootstrapScript, filename: "devchannel.js")
      }
      if let error = evaluateNow(source, filename: "app.js") {
        reportReloadFailure(build: build, message: error)
      }
    }
  }

  private func reportReloadFailure(build: String, message: String) {
    let event: [String: Any] = [
      "type": "error",
      "at": Int64(Date().timeIntervalSince1970 * 1000),
      "context": "reload of build \\(build)",
      "name": "Error",
      "message": message,
    ]
    if let data = try? JSONSerialization.data(withJSONObject: [event]),
      let json = String(data: data, encoding: .utf8)
    {
      devChannel?.post(json)
    }
    DispatchQueue.main.async { [weak self] in self?.model.showReloadFailure() }
  }
#endif

  /// Register a native plugin so JS calls through @wearjs/core reach it. A
  /// handler registered here after the built-in ones (registerAppPlugins)
  /// replaces a built-in one of the same name, and its unmarked error
  /// messages reach the script as NATIVE_ERROR.
  func registerPlugin(_ name: String, handler: @escaping WearPluginHandler) {
    plugins[name] = handler
    builtInPlugins.remove(name)
  }

  /// Send a plugin event to its JS listeners. \`dataJson\` is a JSON object as
  /// text. May be called from any thread.
  func emitPluginEvent(_ plugin: String, _ event: String, dataJson: String) {
    jsQueue.async { [weak self] in
      self?.callGlobal("__wearNativeEvent", [plugin, event, dataJson])
    }
  }

  /// Tell the JS app its phase: "active", "inactive" or "background". May be
  /// called from any thread. The report is handled in one job on the JS queue,
  /// so a snapshot saved while handling an earlier pause is in place before the
  /// one removed here, once the app is in front again; the snapshot that
  /// outlives a later pause is therefore the newest. Leaving the front keeps
  /// the process running until the JS queue has handled the report (the app's
  /// onPause and its save).
  func reportPhase(_ phase: String) {
    jsQueue.async { [weak self] in
      guard let self = self else { return }
      self.evaluateNow(
        "typeof __wearNativeEvent === 'function' && __wearNativeEvent('Ui', 'lifecycle', '{\\"phase\\":\\"\\(phase)\\"}')",
        filename: "lifecycle.js")
      if phase == "active" { self.snapshots.remove() }
    }
    if phase != "active" {
      ProcessInfo.processInfo.performExpiringActivity(withReason: "wear.lifecycle") { [weak self] expired in
        if !expired { self?.jsQueue.sync {} }
      }
    }
  }

  /// Must be called on jsQueue.
  @discardableResult
  private func loadBundledScript(name: String, subdirectory: String?) -> Bool {
    guard
      let url = Bundle.main.url(forResource: name, withExtension: "js", subdirectory: subdirectory),
      let source = try? String(contentsOf: url, encoding: .utf8)
    else { return false }
    evaluateNow(source, filename: url.lastPathComponent)
    return true
  }

  /// Thread-safe: hops to the JS queue. With \`generation\`, the code is dropped
  /// when the script it was meant for has been replaced.
  func evaluate(_ code: String, filename: String = "<eval>", generation: Int? = nil) {
    jsQueue.async { [self] in
      if let generation = generation, generation != self.generation { return }
      evaluateNow(code, filename: filename)
    }
  }

  /// Must be called on jsQueue. Returns the engine's error message, if any.
  @discardableResult
  private func evaluateNow(_ code: String, filename: String = "<eval>") -> String? {
    guard let engine = engine else { return nil }
    guard let error = wear_engine_eval(engine, code, filename) else { return nil }
    let message = String(cString: error)
#if DEBUG
    print("[wear js error] \\(message)")
#else
    // Release builds print no script-provided text.
    print("[wear js error] in \\(filename)")
#endif
    free(error)
    return message
  }

  /// Call a JS global with JSON-encoded arguments (safe quoting).
  func callGlobal(_ name: String, _ args: [Any], generation: Int? = nil) {
    let encoded = args.map { argument -> String in
      let data = try? JSONSerialization.data(withJSONObject: argument, options: [.fragmentsAllowed])
      return data.flatMap { String(data: $0, encoding: .utf8) } ?? "null"
    }
    evaluate(
      "typeof \\(name) === 'function' && \\(name)(\\(encoded.joined(separator: ",")))",
      generation: generation)
  }

  /// Forward a UI action (tap/select/back) into the JS app.
  func sendAction(handlerId: String, value: String?, renderId: Int? = nil) {
    var action: [String: Any] = ["handlerId": handlerId]
    if let value = value {
      action["value"] = value
    }
    if let renderId = renderId {
      action["renderId"] = renderId
    }
    let data = try? JSONSerialization.data(withJSONObject: action)
    let json = data.flatMap { String(data: $0, encoding: .utf8) } ?? "{}"
    callGlobal("__wearNativeEvent", ["Ui", "action", json])
  }

  // MARK: - host operations (called from JS via __wearHost)

  func handleHost(op: String, payload: String) -> String? {
    switch op {
    case "console":
      // Script console output reaches standard output in debug builds only.
#if DEBUG
      print("[wear js] \\(payload)")
#endif
      return nil
    case "bridge":
      handleBridgeMessage(payload)
      return nil
    case "timer.set":
      scheduleTimer(payload)
      return nil
    case "timer.clear":
      if let id = Int(payload) {
        timers.removeValue(forKey: id)?.cancel()
      }
      return nil
    case "fetch":
      startFetch(payload)
      return nil
#if DEBUG
    case "devchannel.post":
      devChannel?.post(payload)
      return nil
#endif
    default:
      return nil
    }
  }

  // MARK: - timers (jsQueue only — scheduleTimer is called during eval)

  private func scheduleTimer(_ payload: String) {
    guard
      let data = payload.data(using: .utf8),
      let spec = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
      let id = spec["id"] as? Int
    else { return }
    armTimer(
      id: id, ms: (spec["ms"] as? Double) ?? 0, repeats: (spec["repeat"] as? Bool) ?? false,
      generation: generation)
  }

  /// Arms one cycle; repeating timers re-arm with a fresh work item.
  private func armTimer(id: Int, ms: Double, repeats: Bool, generation: Int) {
    let work = DispatchWorkItem { [weak self] in
      guard let self = self, self.generation == generation, self.timers[id] != nil else { return }
      if repeats {
        self.armTimer(id: id, ms: ms, repeats: true, generation: generation)
      } else {
        self.timers.removeValue(forKey: id)
      }
      self.evaluateNow("typeof __wearTimerFire === 'function' && __wearTimerFire(\\(id))")
    }
    timers[id] = work
    jsQueue.asyncAfter(deadline: .now() + max(ms, 0) / 1000, execute: work)
  }

  // MARK: - fetch

  private func startFetch(_ payload: String) {
    guard
      let data = payload.data(using: .utf8),
      let spec = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
      let id = spec["id"] as? Int
    else { return }
    // Read on the JS queue, where the request was made: the answer is for this script only.
    let generation = self.generation
    // A URL that Foundation cannot parse rejects the fetch, like one the policy refuses.
    guard let urlString = spec["url"] as? String, let url = URL(string: urlString) else {
      callGlobal("__wearFetchDone", [id, 0, "", "invalid URL"], generation: generation)
      return
    }
    if let reason = wearNetworkViolation(url) {
      callGlobal("__wearFetchDone", [id, 0, "", "blocked by network policy: \\(reason)"], generation: generation)
      return
    }
    var request = URLRequest(url: url)
    request.httpMethod = (spec["method"] as? String) ?? "GET"
    // bootstrap.js sends every value as text; a value of another type is sent
    // as its description rather than dropping the other headers with it.
    if let headers = spec["headers"] as? [String: Any] {
      for (name, value) in headers where !(value is NSNull) {
        request.setValue((value as? String) ?? String(describing: value), forHTTPHeaderField: name)
      }
    }
    if let body = spec["body"] as? String {
      request.httpBody = body.data(using: .utf8)
    }
    // One session per request so its delegate can vet each redirect target and
    // bound the body. callGlobal hops to the JS queue itself; no main-thread detour.
    let delegate = WearFetchDelegate(origin: url) { [weak self] status, body, error in
      self?.callGlobal("__wearFetchDone", [id, status, body, error], generation: generation)
    }
    // A request fails after 30 seconds without an answer or data, as on Wear OS.
    let configuration = URLSessionConfiguration.default
    configuration.timeoutIntervalForRequest = wearFetchTimeoutSeconds
    request.timeoutInterval = wearFetchTimeoutSeconds
    let session = URLSession(configuration: configuration, delegate: delegate, delegateQueue: nil)
    session.dataTask(with: request).resume()
    session.finishTasksAndInvalidate()
  }

  // MARK: - plugin bridge (protocol shared with @wearjs/core)

  private func handleBridgeMessage(_ message: String) {
    guard
      let data = message.data(using: .utf8),
      let request = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
      let callbackId = request["callbackId"] as? String,
      let plugin = request["plugin"] as? String,
      let method = request["method"] as? String
    else {
      print("[wear] malformed bridge message")
      return
    }
    let argsJson = (request["args"] as Any?)
      .flatMap { try? JSONSerialization.data(withJSONObject: $0, options: [.fragmentsAllowed]) }
      .flatMap { String(data: $0, encoding: .utf8) } ?? "{}"
    let generation = self.generation

    guard let handler = plugins[plugin] else {
      let message: String
      if let capability = wearDisabledPlugins[plugin] {
        message = WearError.message(
          .disabled,
          "\\(plugin) is disabled: set \\"capabilities\\": { \\"\\(capability)\\": true } in wear.config.json and run wear sync")
      } else {
        message = WearError.message(.notImplemented, "\\(plugin).\\(method) is not implemented on watchos")
      }
      respond(callbackId: callbackId, dataJson: nil, errorMessage: message, classify: false, generation: generation)
      return
    }
    // The wording of the built-in plugins' messages gives an unmarked one its code.
    let classify = builtInPlugins.contains(plugin)
    handler(method, argsJson) { [weak self] dataJson, errorMessage in
      // respond → callGlobal is thread-safe (hops to the JS queue).
      self?.respond(
        callbackId: callbackId, dataJson: dataJson, errorMessage: errorMessage, classify: classify,
        generation: generation)
    }
  }

  /// Answers a bridge call. An error goes with its code as the fourth argument
  /// (WearError in WearPolicy.swift); a success has three.
  private func respond(
    callbackId: String, dataJson: String?, errorMessage: String?, classify: Bool, generation: Int
  ) {
    guard let errorMessage = errorMessage else {
      callGlobal("__wearNativeResponse", [callbackId, dataJson ?? "", ""], generation: generation)
      return
    }
    let error = WearError.resolve(errorMessage, classify: classify)
    callGlobal(
      "__wearNativeResponse", [callbackId, dataJson ?? "", error.message, error.code.rawValue],
      generation: generation)
  }

${
  capabilities.haptics
    ? `
  // MARK: - built-in Haptics plugin (@wearjs/plugin-haptics)

  private func registerHapticsPlugin() {
    registerPlugin("Haptics") { method, argsJson, complete in
      guard method == "play" else {
        complete(nil, "Haptics.\\(method) is not supported")
        return
      }
      let type = (try? JSONSerialization.jsonObject(with: Data(argsJson.utf8)) as? [String: Any])
        .flatMap { $0["type"] as? String } ?? "click"
      let haptic: WKHapticType
      switch type {
      case "success": haptic = .success
      case "warning": haptic = .retry
      case "failure": haptic = .failure
      case "start": haptic = .start
      case "stop": haptic = .stop
      default: haptic = .click
      }
      DispatchQueue.main.async {
        WKInterfaceDevice.current().play(haptic)
        complete(nil, nil)
      }
    }
  }

`
    : ''
}${
  capabilities.storage
    ? `
  // MARK: - built-in Storage plugin (@wearjs/plugin-storage)

  private func registerStoragePlugin() {
    let prefix = "wear."
    let defaults = UserDefaults.standard
    registerPlugin("Storage") { method, argsJson, complete in
      let args = (try? JSONSerialization.jsonObject(with: Data(argsJson.utf8)) as? [String: Any]) ?? [:]
      let key = (args["key"] as? String).map { prefix + $0 }
      switch method {
      case "get":
        guard let key = key else {
          complete(nil, "Storage.get needs a key")
          return
        }
        let value = defaults.string(forKey: key)
        let jsonValue: Any = value.map { $0 as Any } ?? (NSNull() as Any)
        let data = try? JSONSerialization.data(withJSONObject: ["value": jsonValue])
        complete(data.flatMap { String(data: $0, encoding: .utf8) } ?? "{}", nil)
      case "set":
        guard let key = key, let value = args["value"] as? String else {
          complete(nil, "Storage.set needs key and value")
          return
        }
        defaults.set(value, forKey: key)
        complete(nil, nil)
      case "remove":
        guard let key = key else {
          complete(nil, "Storage.remove needs a key")
          return
        }
        defaults.removeObject(forKey: key)
        complete(nil, nil)
      case "clear":
        for storedKey in defaults.dictionaryRepresentation().keys where storedKey.hasPrefix(prefix) {
          defaults.removeObject(forKey: storedKey)
        }
        complete(nil, nil)
      default:
        complete(nil, "Storage.\\(method) is not supported")
      }
    }
  }
`
    : ''
}${
  capabilities.secureStorage
    ? `
  // MARK: - built-in SecureStorage plugin (@wearjs/plugin-secure-storage), opt-in

  /// Keychain Services generic-password items, one per key, in the app's own
  /// access group: no keychain-sharing entitlement is involved
  /// (developer.apple.com/documentation/security/sharing-access-to-keychain-items-among-a-collection-of-apps).
  private func registerSecureStoragePlugin() {
    let service = (Bundle.main.bundleIdentifier ?? "wear") + ".wear.secure-storage"
    // The value is stored as a format byte followed by UTF-8, so an empty
    // string is still a non-empty item.
    let formatByte: UInt8 = 1
    let queue = DispatchQueue(label: "wear-secure-storage")

    func describe(_ operation: String, _ status: OSStatus) -> String {
      var text = "SecureStorage.\\(operation) failed: Keychain status \\(status)"
      if let detail = SecCopyErrorMessageString(status, nil) as String? {
        text += " (\\(detail))"
      }
      // The system's text is not matched against the wording rules.
      return WearError.message(.nativeError, text)
    }

    // Every query is limited to this service and to items that stay on this device.
    func query(_ account: String?) -> [String: Any] {
      var query: [String: Any] = [
        kSecClass as String: kSecClassGenericPassword,
        kSecAttrService as String: service,
        kSecAttrSynchronizable as String: false,
      ]
      if let account = account { query[kSecAttrAccount as String] = account }
      return query
    }

    func json(_ object: [String: Any]) -> String {
      let data = try? JSONSerialization.data(withJSONObject: object)
      return data.flatMap { String(data: $0, encoding: .utf8) } ?? "{}"
    }

    registerPlugin("SecureStorage") { method, argsJson, complete in
      let args = (try? JSONSerialization.jsonObject(with: Data(argsJson.utf8)) as? [String: Any]) ?? [:]
      let key = (args["key"] as? String).flatMap { $0.isEmpty ? nil : $0 }
      queue.async {
        switch method {
        case "get":
          guard let key = key else {
            complete(nil, "SecureStorage.get needs a key")
            return
          }
          var lookup = query(key)
          lookup[kSecReturnData as String] = true
          lookup[kSecMatchLimit as String] = kSecMatchLimitOne
          var item: CFTypeRef?
          let status = SecItemCopyMatching(lookup as CFDictionary, &item)
          if status == errSecItemNotFound {
            complete(json(["value": NSNull()]), nil)
          } else if status != errSecSuccess {
            complete(nil, describe("get", status))
          } else if let data = item as? Data, data.first == formatByte,
            let value = String(data: data.dropFirst(), encoding: .utf8)
          {
            complete(json(["value": value]), nil)
          } else {
            complete(nil, "SecureStorage.get: the stored value for key \\"\\(key)\\" is not in a known format")
          }
        case "set":
          guard let key = key, let value = args["value"] as? String else {
            complete(nil, "SecureStorage.set needs key and value")
            return
          }
          var data = Data([formatByte])
          data.append(Data(value.utf8))
          // Readable by the app after the first unlock and never leaves this
          // device (developer.apple.com/documentation/security/ksecattraccessibleafterfirstunlockthisdeviceonly).
          let accessible = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
          let updated = SecItemUpdate(
            query(key) as CFDictionary,
            [kSecValueData as String: data, kSecAttrAccessible as String: accessible] as CFDictionary)
          if updated == errSecSuccess {
            complete(nil, nil)
          } else if updated == errSecItemNotFound {
            var attributes = query(key)
            attributes[kSecValueData as String] = data
            attributes[kSecAttrAccessible as String] = accessible
            let added = SecItemAdd(attributes as CFDictionary, nil)
            complete(nil, added == errSecSuccess ? nil : describe("set", added))
          } else {
            complete(nil, describe("set", updated))
          }
        case "remove":
          guard let key = key else {
            complete(nil, "SecureStorage.remove needs a key")
            return
          }
          let status = SecItemDelete(query(key) as CFDictionary)
          complete(nil, status == errSecSuccess || status == errSecItemNotFound ? nil : describe("remove", status))
        case "clear":
          let status = SecItemDelete(query(nil) as CFDictionary)
          complete(nil, status == errSecSuccess || status == errSecItemNotFound ? nil : describe("clear", status))
        case "keys":
          var lookup = query(nil)
          lookup[kSecReturnAttributes as String] = true
          lookup[kSecMatchLimit as String] = kSecMatchLimitAll
          var items: CFTypeRef?
          let status = SecItemCopyMatching(lookup as CFDictionary, &items)
          if status == errSecItemNotFound {
            complete(json(["keys": [String]()]), nil)
          } else if status != errSecSuccess {
            complete(nil, describe("keys", status))
          } else {
            let rows = (items as? [[String: Any]]) ?? []
            complete(json(["keys": rows.compactMap { $0[kSecAttrAccount as String] as? String }.sorted()]), nil)
          }
        default:
          complete(nil, "SecureStorage.\\(method) is not supported")
        }
      }
    }
  }
`
    : ''
}${
  capabilities.health
    ? `
  // MARK: - built-in Health plugin (@wearjs/plugin-health), opt-in

  /// The calls go to WearHealthSource (WearHealth.swift), which owns HealthKit.
  /// Answers go through \`complete\`, so the runtime drops one whose script has
  /// been replaced; events leave through emitPluginEvent.
  private func registerHealthPlugin() {
    let source = WearHealthSource.shared
    source.attach { [weak self] event, data in
      self?.emitPluginEvent("Health", event, dataJson: WearHealthModel.json(data))
    }
    registerPlugin("Health") { method, argsJson, complete in
      source.handle(method: method, argsJson: argsJson, complete: complete)
    }
  }
`
    : ''
}${
  capabilities.phoneLink
    ? `
  // MARK: - built-in PhoneLink plugin (@wearjs/plugin-phone-link), opt-in

  /// The calls go to WearPhoneLinkSource (WearPhoneLink.swift), which owns the
  /// WatchConnectivity session. Answers go through \`complete\`; events leave
  /// through emitPluginEvent.
  private func registerPhoneLinkPlugin() {
    let source = WearPhoneLinkSource.shared
    source.attach { [weak self] event, data in
      self?.emitPluginEvent("PhoneLink", event, dataJson: WearPhoneLinkCodec.json(data))
    }
    registerPlugin("PhoneLink") { method, argsJson, complete in
      source.handle(method: method, argsJson: argsJson, complete: complete)
    }
  }
`
    : ''
}${
  capabilities.notifications
    ? `
  // MARK: - built-in Notifications plugin (@wearjs/plugin-notifications), opt-in

  /// The calls go to WearNotifications (WearNotifications.swift), which the app
  /// owns because it receives a tap before this runtime exists. Answers go
  /// through \`complete\`; the event \`actions\` tells the script to take them.
  private func registerNotificationsPlugin() {
    let source = WearNotifications.shared
    source.attach { [weak self] in
      self?.emitPluginEvent("Notifications", "actions", dataJson: "{}")
    }
    registerPlugin("Notifications") { method, argsJson, complete in
      source.handle(method: method, argsJson: argsJson, complete: complete)
    }
  }
`
    : ''
}${
  capabilities.sessions
    ? `
  // MARK: - built-in Sessions plugin (@wearjs/plugin-sessions), opt-in

  /// The calls go to WearSessions (WearSessions.swift), which the app owns
  /// because the extended runtime session outlives a replaced script. Answers
  /// go through \`complete\`; \`expiring\` and \`ended\` leave through emitPluginEvent.
  private func registerSessionsPlugin() {
    let source = WearSessions.shared
    source.attach { [weak self] event, data in
      self?.emitPluginEvent("Sessions", event, dataJson: WearSessions.json(data))
    }
    registerPlugin("Sessions") { method, argsJson, complete in
      source.handle(method: method, argsJson: argsJson, complete: complete)
    }
  }
`
    : ''
}${
  capabilities.motion
    ? `
  // MARK: - built-in Motion plugin (@wearjs/plugin-motion), opt-in

  /// The calls go to WearMotion (WearMotion.swift), which owns Core Motion.
  /// Answers go through \`complete\`; the readings leave through emitPluginEvent.
  private func registerMotionPlugin() {
    let source = WearMotion.shared
    source.attach { [weak self] event, data in
      self?.emitPluginEvent("Motion", event, dataJson: WearMotion.json(data))
    }
    registerPlugin("Motion") { method, argsJson, complete in
      source.handle(method: method, argsJson: argsJson, complete: complete)
    }
  }
`
    : ''
}${
  capabilities.location
    ? `
  // MARK: - built-in Location plugin (@wearjs/plugin-location), opt-in

  /// The calls go to WearLocation (WearLocation.swift), which owns Core
  /// Location. Answers go through \`complete\`; positions and availability
  /// leave through emitPluginEvent.
  private func registerLocationPlugin() {
    let source = WearLocation.shared
    source.attach { [weak self] event, data in
      self?.emitPluginEvent("Location", event, dataJson: WearLocation.json(data))
    }
    registerPlugin("Location") { method, argsJson, complete in
      source.handle(method: method, argsJson: argsJson, complete: complete)
    }
  }
`
    : ''
}${
  capabilities.buttons
    ? `
  // MARK: - built-in Buttons plugin (@wearjs/plugin-buttons), opt-in

  /// watchOS gives apps no hardware buttons: the list is empty and capture
  /// has nothing to capture. Double Tap reaches a button through its
  /// primaryAction prop instead.
  private func registerButtonsPlugin() {
    registerPlugin("Buttons") { method, _, complete in
      switch method {
      case "getButtons": complete("{\\"buttons\\":[]}", nil)
      case "setCapture": complete(nil, nil)
      default: complete(nil, "Buttons.\\(method) is not supported")
      }
    }
  }
`
    : ''
}${
  capabilities.speech
    ? `
  // MARK: - built-in Speech plugin (@wearjs/plugin-speech), opt-in

  /// The calls go to WearSpeech (WearSpeech.swift), which owns the speech
  /// synthesizer, the tone player and the audio session.
  private func registerSpeechPlugin() {
    let source = WearSpeech.shared
    // A reloaded script starts in silence: what the old one was saying stops.
    scriptResetHooks.append { source.reset() }
    registerPlugin("Speech") { method, argsJson, complete in
      source.handle(method: method, argsJson: argsJson, complete: complete)
    }
  }
`
    : ''
}${
  capabilities.signIn
    ? `
  // MARK: - built-in SignIn plugin (@wearjs/plugin-sign-in), opt-in

  /// The calls go to WearSignIn (WearSignIn.swift), which owns the Apple ID
  /// requests and the web session. Its results carry credentials and are
  /// never printed. \`revoked\` leaves through emitPluginEvent.
  private func registerSignInPlugin() {
    let source = WearSignIn.shared
    source.attach { [weak self] in
      self?.emitPluginEvent("SignIn", "revoked", dataJson: "{}")
    }
    // A sign-in the old script started is dropped when a reload replaces it.
    scriptResetHooks.append { source.reset() }
    registerPlugin("SignIn") { method, argsJson, complete in
      source.handle(method: method, argsJson: argsJson, complete: complete)
    }
  }
`
    : ''
}${
  capabilities.attestation
    ? `
  // MARK: - built-in Attestation plugin (@wearjs/plugin-attestation), opt-in

  /// The calls go to WearAttestation (WearAttestation.swift): App Attest and
  /// DeviceCheck. Its results carry key ids, attestations, assertions and
  /// tokens and are never printed.
  private func registerAttestationPlugin() {
    let source = WearAttestation.shared
    // Calls the old script waits for are dropped when a reload replaces it.
    scriptResetHooks.append { source.reset() }
    registerPlugin("Attestation") { method, argsJson, complete in
      source.handle(method: method, argsJson: argsJson, complete: complete)
    }
  }
`
    : ''
}
  // MARK: - built-in Ui plugin (render-tree sink)

  private func registerUiPlugin() {
    registerPlugin("Ui") { [weak self] method, argsJson, complete in
      switch method {
      case "saveSnapshot":
        self?.saveSnapshot(argsJson, complete)
        return
      case "seedLevels":
        self?.seedLevels(argsJson, complete)
        return
      default:
        break
      }
      guard method == "render", let data = argsJson.data(using: .utf8) else {
        complete(nil, "Ui.\\(method) is not supported")
        return
      }
      // The script that rendered; a render of a replaced script is not drawn.
      let generation = self?.generation
      do {
        // A payload from a newer schema that does not decode arrives as an
        // empty payload of its version: the view shows "update the shell".
        let payload = try RenderPayload.decode(from: data)
        DispatchQueue.main.async {
          if let self = self, self.generation == generation {
            self.model.apply(payload)
          }
          complete(nil, nil)
        }
      } catch {
        complete(nil, "invalid render payload: \\(error.localizedDescription)")
      }
    }
  }

  /// Ui.saveSnapshot: keep the app's snapshot for a relaunch. Runs on jsQueue.
  private func saveSnapshot(_ argsJson: String, _ complete: @escaping (String?, String?) -> Void) {
    let positions = model.scroll.resolved()
#if DEBUG
    // Development builds only: which row each level saves and where it came from.
    for (level, position) in positions.enumerated() {
      if let position = position {
        let line = position.line.map { String(format: "%.1f", $0) } ?? "none"
        print("[wear] scroll save level=\\(level) row=\\(position.row) source=\\(position.source.rawValue) line=\\(line)")
      }
    }
#endif
    guard
      let data = argsJson.data(using: .utf8),
      let args = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
      let snapshot = args["snapshot"] as? String,
      let maxAge = args["maxAgeSeconds"] as? Double,
      let envelope = WearSnapshot.encode(
        snapshot: snapshot, maxAgeSeconds: maxAge, now: Date(),
        version: WearSnapshot.appVersion(), build: WearSnapshot.appBuild(),
        scroll: positions.map { $0?.row })
    else {
      complete(nil, "invalid snapshot")
      return
    }
    if snapshots.write(envelope) {
      complete(nil, nil)
    } else {
      complete(nil, "the snapshot could not be written")
    }
  }

  /// Ui.seedLevels: the payloads of the screens below the top one.
  private func seedLevels(_ argsJson: String, _ complete: @escaping (String?, String?) -> Void) {
    struct Seed: Decodable { let levels: [RenderPayload] }
    guard
      let data = argsJson.data(using: .utf8),
      let seed = try? JSONDecoder().decode(Seed.self, from: data)
    else {
      complete(nil, "invalid levels")
      return
    }
    let generation = self.generation
    DispatchQueue.main.async { [weak self] in
      if let self = self, self.generation == generation {
        self.model.seed(seed.levels)
      }
      complete(nil, nil)
    }
  }
}
`

/// The decisions about a snapshot the JS app saved for a relaunch, and the
/// file it lives in. Foundation only, so the decisions can be compiled and run
/// without the engine or a UI.
export const wearSnapshotSwift = `import Foundation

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

  /// The script that defines __WEAR_RESTORE__ from the snapshot text. The text
  /// travels as a string literal and is parsed inside try, so malformed content
  /// defines nothing and is never run as code.
  static func restoreScript(_ text: String) -> String {
    let quoted = (try? JSONSerialization.data(withJSONObject: text, options: [.fragmentsAllowed]))
      .flatMap { String(data: $0, encoding: .utf8) } ?? "\\"\\""
    let safe = quoted
      .replacingOccurrences(of: "\\u{2028}", with: "\\\\u2028")
      .replacingOccurrences(of: "\\u{2029}", with: "\\\\u2029")
    return "try { globalThis.__WEAR_RESTORE__ = JSON.parse(\\(safe)) } catch (e) {}"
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
  /// losing the snapshot.
  init(from decoder: Decoder) throws {
    let c = try decoder.container(keyedBy: CodingKeys.self)
    v = try c.decode(Int.self, forKey: .v)
    savedAt = try c.decode(Double.self, forKey: .savedAt)
    maxAgeSeconds = try c.decode(Double.self, forKey: .maxAgeSeconds)
    version = try c.decode(String.self, forKey: .version)
    build = try c.decode(String.self, forKey: .build)
    snapshot = try c.decode(String.self, forKey: .snapshot)
    scroll = (try? c.decodeIfPresent([Int?].self, forKey: .scroll)) ?? nil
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
///    \`holdSeconds\`. Rows report their start while the list scrolls, but a value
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

  /// \`now\` is the clock for the hold time, in seconds; the system uptime by default.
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

  /// A scroll to \`row\` was issued for the level: that row is now the probe, and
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

  /// Levels above \`depth\` were popped: their rows and positions are gone. A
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
`

export const renderTreeViewSwift = `import ImageIO
import SwiftUI
import UIKit
import WatchKit

// The single green accent shared with the wear.js site and the Wear OS shell.
private let brandGreen = Color(red: 77 / 255, green: 240 / 255, blue: 140 / 255)

/// SF Symbol for a semantic icon name; nil for a name this shell does not know
/// (a newer app on an older shell), which the caller shows as unsupported.
/// Every symbol dates from SF Symbols 1 or 2, so it exists on watchOS 9
/// (developer.apple.com/design/human-interface-guidelines/sf-symbols).
private func symbolName(for icon: String) -> String? {
  switch icon {
${swiftSymbolCases}
  default: return nil
  }
}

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
    if decorative {
      Image(systemName: symbol)
        .font(.system(size: pointSize))
        .accessibilityHidden(true)
    } else {
      Image(systemName: symbol)
        .font(.system(size: pointSize))
        .accessibilityLabel(name.replacingOccurrences(of: "-", with: " "))
    }
  }
}

/// Size of the glyph before the label of a button or a list row.
private let inlineIconSize: CGFloat = 18

/// Decodes the images bundled in the app's \`app/\` folder (copied there by
/// \`wear sync\`), downsampled with ImageIO so that the decoded picture is no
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
    print("[wear] image \\(src): \\(reason ?? "failed")")
#endif
    if failures.count < BundledImages.failureLimit { failures.insert(src) }
    return nil
  }

  /// The picture of \`file\` with its orientation applied, decoded at most as many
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
/// image's own aspect ratio or, with a height, that height (\`contain\` shows the
/// whole picture, \`cover\` fills the box and crops). Without \`alt\` the image is
/// decorative and hidden from VoiceOver. Values outside the schema's ranges are
/// clamped so a malformed payload cannot size a view beyond them.
private struct BundledImageView: View {
  let src: String
  let alt: String?
  let height: Double?
  let fit: String?
  let radius: Double?

  var body: some View {
    if let image = BundledImages.shared.image(for: src) {
      framed(image)
        .clipShape(RoundedRectangle(cornerRadius: min(max(radius ?? 0, 0), 32), style: .continuous))
        .modifier(ImageAccessibility(alt: alt))
    } else {
      // Same treatment as a node this shell cannot draw, with the file name.
      Text("unsupported: image \\((src as NSString).lastPathComponent)")
        .font(.caption2)
        .foregroundStyle(.secondary)
    }
  }

  @ViewBuilder
  private func framed(_ image: UIImage) -> some View {
    if let height = height {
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

/// Renders the @wearjs/ui render tree with native watch idioms.
struct RenderTreeView: View {
  @ObservedObject var model: RenderModel

  var body: some View {
    if let payload = model.payload, payload.version > supportedSchemaVersion {
      Text(
        "This app was built for a newer wear.js than this shell supports. Run wear sync to update the shell."
      )
      .font(.caption2)
      .multilineTextAlignment(.center)
      .padding()
    } else if let payload = model.payload {
      if payload.depth != nil {
        // Mirrors the JS stack so the system back button and edge swipe pop it.
        NavigationStack(
          path: Binding(get: { model.path }, set: { model.userSetPath($0) })
        ) {
          LevelView(model: model, level: 0)
            .navigationDestination(for: Int.self) { level in
              LevelView(model: model, level: level)
            }
        }
      } else {
        singleScreen(payload)
      }
    } else {
      ProgressView()
    }
  }

  /// Fallback for apps that send no stack depth: one screen with a custom
  /// back chevron.
  private func singleScreen(_ payload: RenderPayload) -> some View {
      NavigationStack {
        ScreenScroll(payload: payload, model: model, level: 0)
          .toolbar {
            if payload.canGoBack {
              // A native chevron in the leading nav slot — reliable and it
              // reads as back, unlike a text pill. (True edge-swipe-back
              // needs real push navigation, which the JS-owned stack drives
              // from one payload at a time.)
              ToolbarItem(placement: .cancellationAction) {
                Button {
                  model.send(handlerId: "__back")
                } label: {
                  Image(systemName: "chevron.backward")
                }
              }
            }
          }
      }
  }
}

/// One stack level. It keeps the latest payload cached for its level and
/// updates in place when that level re-renders, so a covered screen keeps its
/// scroll position and a popping one does not blank during its transition.
private struct LevelView: View {
  @ObservedObject var model: RenderModel
  let level: Int
  @State private var shown: RenderPayload?

  var body: some View {
    Group {
      if let payload = shown ?? (level < model.levels.count ? model.levels[level] : nil) {
        ScreenScroll(payload: payload, model: model, level: level)
      } else {
        ProgressView()
      }
    }
    .onReceive(model.$levels) { levels in
      if level < levels.count { shown = levels[level] }
    }
  }
}

/// One row of a screen. The items of a top-level list are rows of their own,
/// so the Digital Crown ticks once per item, as it does in a system list.
private enum ScreenRow {
  case node(BodyNode)
  case item(ListItem, onSelect: String?)
  /// Consecutive chips: one row that scrolls sideways.
  case chips([BodyNode])
}

private func isChip(_ node: BodyNode) -> Bool {
  if case .chip = node { return true }
  return false
}

/// Groups consecutive chip nodes into runs; every other node is a run of its own.
private func nodeRuns(_ body: [BodyNode]) -> [[BodyNode]] {
  var runs: [[BodyNode]] = []
  for node in body {
    if isChip(node), let last = runs.last, let first = last.first, isChip(first) {
      runs[runs.count - 1].append(node)
    } else {
      runs.append([node])
    }
  }
  return runs
}

private func screenRows(_ body: [BodyNode]) -> [ScreenRow] {
  var rows: [ScreenRow] = []
  for run in nodeRuns(body) {
    if let first = run.first, isChip(first) {
      rows.append(.chips(run))
    } else if let node = run.first, case let .list(items, onSelect) = node {
      rows.append(contentsOf: items.map { ScreenRow.item($0, onSelect: onSelect) })
    } else if let node = run.first {
      rows.append(.node(node))
    }
  }
  return rows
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
  /// A restored launch draws the top screen hidden until it has been scrolled to
  /// its saved row, so the list does not show its first rows for a frame.
  @State private var held: Bool
  /// A scroll to the saved row has been scheduled.
  @State private var scrolling = false

  init(payload: RenderPayload, model: RenderModel, level: Int) {
    self.payload = payload
    self.model = model
    self.level = level
    _held = State(initialValue: model.isTopLevel(level) && model.scroll.hasRestored(level: level))
  }

  var body: some View {
    let rows = screenRows(payload.screen.body)
    // ScrollViewReader and scrollTo(_:anchor:) are available from watchOS 7;
    // the modifiers that read or set a scroll position by id need watchOS 10 or later, and the deployment target is 9.
    ScrollViewReader { proxy in
      // A List rather than a ScrollView: the system plays Digital Crown detents
      // as list rows scroll by, and plays none for a plain scroll view
      // (developer.apple.com/design/human-interface-guidelines/digital-crown).
      List {
        // Stable positional identity keeps SwiftUI diffing effective across
        // re-renders of the (small) glance tree; the index is also the id
        // that scrollTo addresses.
        ForEach(Array(rows.enumerated()), id: \\.offset) { index, row in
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
      .environment(\\.defaultMinListRowHeight, 1)
      .opacity(held ? 0 : 1)
      .onAppear { restoreScroll(proxy, rowCount: rows.count) }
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
  /// screen. A saved row the screen no longer has leaves the list at the top.
  private func restoreScroll(_ proxy: ScrollViewProxy, rowCount: Int) {
    guard model.isTopLevel(level), let saved = model.scroll.takeRestored(level: level) else {
      if !scrolling { held = false }
      return
    }
    guard let row = WearScrollTracker.target(row: saved, rowCount: rowCount) else {
      held = false
      return
    }
    // The list has its rows after this turn of the run loop.
    scrolling = true
    // The row the list puts at its resting place is now the probe for the line.
    model.scroll.scrollIssued(level: level, row: row)
    DispatchQueue.main.async {
      var transaction = Transaction(animation: nil)
      transaction.disablesAnimations = true
      withTransaction(transaction) { proxy.scrollTo(row, anchor: .top) }
      held = false
    }
  }

  @ViewBuilder
  private func rowContent(_ row: ScreenRow) -> some View {
    switch row {
    case let .node(node):
      NodeView(node: node, model: model, renderId: payload.renderId)
    case let .item(item, onSelect):
      ListItemButton(item: item, onSelect: onSelect, model: model, renderId: payload.renderId)
    case let .chips(chips):
      ChipRow(chips: chips, model: model, renderId: payload.renderId)
    }
  }

  private func insets(for row: ScreenRow) -> EdgeInsets {
    switch row {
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
  let renderId: Int?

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
      .background(Color.white.opacity(0.12), in: Capsule())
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
  let chips: [BodyNode]
  let model: RenderModel
  let renderId: Int?

  /// The app theme's accent when it sets one, else the brand default.
  private var accent: Color {
    if let hex = model.payload?.theme?["accent"], let themed = Color(wearHex: hex) { return themed }
    return brandGreen
  }

  var body: some View {
    ScrollView(.horizontal, showsIndicators: false) {
      HStack(spacing: 6) {
        ForEach(Array(chips.enumerated()), id: \\.offset) { _, chip in
          if case let .chip(label, selected, icon, onTap) = chip {
            Button {
              model.send(handlerId: onTap, renderId: renderId)
            } label: {
              HStack(spacing: 4) {
                if let name = icon, let symbol = symbolName(for: name) {
                  IconGlyph(symbol: symbol, name: name, pointSize: inlineIconSize, decorative: true)
                }
                Text(label).font(.footnote).fontWeight(.medium).lineLimit(1)
              }
              .padding(.vertical, 6)
              .padding(.horizontal, 12)
              .foregroundStyle(selected == true ? Color.black : Color.primary)
              .background(
                selected == true ? accent : Color.white.opacity(0.12), in: Capsule())
            }
            .buttonStyle(.plain)
            .accessibilityAddTraits(selected == true ? .isSelected : [])
            .accessibilityIdentifier("wear-chip:" + label)
          }
        }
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
  let renderId: Int?

  @ViewBuilder
  var body: some View {
    switch node {
    case let .text(value, role, color):
      Text(value)
        .font(font(for: role))
        .foregroundStyle(style(for: color))
    case let .metric(label, value, unit, color):
      VStack(alignment: .center, spacing: 2) {
        Text(label.uppercased())
          .font(.caption2)
          .foregroundStyle(.secondary)
        HStack(alignment: .lastTextBaseline, spacing: 2) {
          Text(value)
            .font(.system(.largeTitle, design: .rounded).weight(.semibold))
            .foregroundStyle(style(for: color))
          if let unit = unit {
            Text(unit).font(.caption).foregroundStyle(.secondary)
          }
        }
      }
      .frame(maxWidth: .infinity)
      .padding(.vertical, 2)
      // Label, value and unit are read as one item.
      .accessibilityElement(children: .combine)
    case let .list(items, onSelect):
      // A list inside a container (a card) stays one block of rows.
      VStack(spacing: 6) {
        ForEach(items) { item in
          ListItemButton(item: item, onSelect: onSelect, model: model, renderId: renderId)
        }
      }
    case let .button(label, onTap, role, icon, primaryAction):
      Button(role: role == "destructive" ? .destructive : nil) {
        model.send(handlerId: onTap, renderId: renderId)
      } label: {
        HStack(spacing: 6) {
          if let name = icon, let symbol = symbolName(for: name) {
            IconGlyph(symbol: symbol, name: name, pointSize: inlineIconSize, decorative: true)
          }
          Text(label).fontWeight(.medium)
        }
        .frame(maxWidth: .infinity)
      }
      // Explicit, because a button in a list row would otherwise take the
      // row's style and lose its own background.
      .buttonStyle(.bordered)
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
    case .spacer:
      Spacer(minLength: 12)
    case let .card(children):
      VStack(alignment: .center, spacing: 8) {
        ForEach(Array(nodeRuns(children).enumerated()), id: \\.offset) { _, run in
          if let first = run.first, isChip(first) {
            ChipRow(chips: run, model: model, renderId: renderId)
          } else if let child = run.first {
            NodeView(node: child, model: model, renderId: renderId)
          }
        }
      }
      .frame(maxWidth: .infinity)
      .padding(12)
      .background(Color.white.opacity(0.08), in: RoundedRectangle(cornerRadius: 18))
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
          .frame(maxWidth: .infinity)
      } else {
        Text("unsupported: icon \\(name)").font(.caption2).foregroundStyle(.secondary)
      }
    case let .image(src, alt, height, fit, radius):
      BundledImageView(src: src, alt: alt, height: height, fit: fit, radius: radius)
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
      ChipRow(chips: [.chip(label: label, selected: selected, icon: icon, onTap: onTap)], model: model, renderId: renderId)
    case let .unknown(type):
      Text("unsupported: \\(type)").font(.caption2).foregroundStyle(.secondary)
    }
  }

  private func font(for role: String?) -> Font {
    switch role {
    case "title": return .headline
    case "caption": return .caption2
    default: return .body
    }
  }

  private func style(for color: String?) -> Color {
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
`
