/**
 * The codes a rejected bridge call carries from a shell to the script: the
 * optional fourth argument of `__wearNativeResponse(callbackId, dataJson,
 * errorMessage, errorCode)`, read by `@wearjs/core`. Absent means
 * `NATIVE_ERROR`.
 *
 * A plugin handler completes with an error message, as before. The shells
 * give the message its code in one place, the bridge's answer:
 *
 * - A handler that knows the cause marks the message with a code
 *   (`WearError.message(code, text)` in each shell): an error that comes from
 *   the operating system, a refusal the bridge itself makes. The marker is
 *   removed before the message reaches the script.
 * - An unmarked message of a built-in plugin is classified by the rules
 *   below, which match the fixed wording the shells use. The messages stay
 *   exactly as they were.
 * - An unmarked message of an app plugin (`AppPlugins.swift`, `AppPlugins.kt`)
 *   is `NATIVE_ERROR`.
 *
 * The rules are generated into every shell from this table, so the shells
 * cannot differ; `error-codes.spec.ts` checks every message the templates
 * contain against a reviewed table.
 */

export const BRIDGE_ERROR_CODES = [
  'CANCELLED',
  'PERMISSION_DENIED',
  'UNAVAILABLE',
  'DISABLED',
  'NOT_IMPLEMENTED',
  'INVALID_ARGUMENT',
  'TIMEOUT',
  'NATIVE_ERROR',
] as const

export type BridgeErrorCode = (typeof BRIDGE_ERROR_CODES)[number]

/** The version of the bridge protocol the shells speak, set as `globalThis.__wearBridgeVersion`. */
export const BRIDGE_VERSION = 1

/** Separates a code from the message it marks: `<marker>CODE<marker>message`. */
export const ERROR_CODE_MARKER = '\u001e'

export interface ErrorCodeRule {
  readonly code: BridgeErrorCode
  /** Case-sensitive fragments; the rule applies when the message contains one. */
  readonly phrases: readonly string[]
}

/** In order: the first rule with a phrase the message contains decides. */
export const ERROR_CODE_RULES: readonly ErrorCodeRule[] = [
  { code: 'DISABLED', phrases: [' is disabled: set ', 'is not set up for this app'] },
  { code: 'NOT_IMPLEMENTED', phrases: [' is not supported', ' is not implemented on '] },
  { code: 'CANCELLED', phrases: ['failed: cancelled'] },
  { code: 'TIMEOUT', phrases: ['no answer from the push service within', 'no position within'] },
  {
    code: 'PERMISSION_DENIED',
    phrases: ['call requestPermissions', 'is not granted', 'is not authorized'],
  },
  {
    code: 'UNAVAILABLE',
    phrases: [
      'not available on',
      'is not available',
      'not supported on this watch',
      'this watch has no ',
      'this watch cannot ',
      'this watch does not support',
      'no audio output',
      'no voice for ',
      'location is off',
      'is not reachable',
      'cannot open the sign-in page',
      'engine is not ready',
      'is missing or out of date',
      'too many requests',
      'no saved credential',
    ],
  },
  {
    code: 'INVALID_ARGUMENT',
    phrases: [
      ' needs ',
      'invalid ',
      'unknown sensor',
      ' must be from ',
      ' takes ',
      'project number is not valid',
      'the title or endsAt is not valid',
      'that is a JSON object',
      '; the limit is ',
      'notifications can be pending',
      'is not in network.allow',
      'URL has no host',
      'only https URLs are allowed',
    ],
  },
]

/** The code of an unmarked message of a built-in plugin. */
export function classifyErrorMessage(message: string): BridgeErrorCode {
  for (const rule of ERROR_CODE_RULES) {
    if (rule.phrases.some(phrase => message.includes(phrase))) {
      return rule.code
    }
  }
  return 'NATIVE_ERROR'
}

/** The code and the text the script sees, as each shell computes them. */
export function resolveError(
  error: string,
  classify: boolean,
): { code: BridgeErrorCode; message: string } {
  if (error.startsWith(ERROR_CODE_MARKER)) {
    const end = error.indexOf(ERROR_CODE_MARKER, 1)
    if (end > 0) {
      const code = error.slice(1, end)
      const message = error.slice(end + 1)
      return {
        code: (BRIDGE_ERROR_CODES as readonly string[]).includes(code)
          ? (code as BridgeErrorCode)
          : 'NATIVE_ERROR',
        message,
      }
    }
  }
  return { code: classify ? classifyErrorMessage(error) : 'NATIVE_ERROR', message: error }
}

/** Messages and their codes that the generated native tests check against the shells' rules. */
export const ERROR_CODE_SAMPLES: readonly (readonly [string, BridgeErrorCode])[] = [
  [
    'Notifications is disabled: set "capabilities": { "notifications": true } in wear.config.json and run wear sync',
    'DISABLED',
  ],
  ['Storage.rename is not supported', 'NOT_IMPLEMENTED'],
  ['Greeter.greet is not implemented on wearos', 'NOT_IMPLEMENTED'],
  ['SignIn.signInWithWeb failed: cancelled', 'CANCELLED'],
  ['Location.getCurrentPosition failed: no position within 5000 ms', 'TIMEOUT'],
  ['Motion.startUpdates failed: call requestPermissions first', 'PERMISSION_DENIED'],
  ['Speech.speak failed: this watch has no text-to-speech engine', 'UNAVAILABLE'],
  ['Health.startUpdates needs a metric: heartRate, steps or activeEnergy', 'INVALID_ARGUMENT'],
  ['Sessions.start failed: a session is already running', 'NATIVE_ERROR'],
]

// Swift and Kotlin string literals of the same text: no character in the
// phrases needs more than a backslash before a quote or a backslash.
const quote = (text: string): string => JSON.stringify(text)

const swiftCase = (code: BridgeErrorCode): string =>
  code.toLowerCase().replace(/_([a-z])/g, (_, letter: string) => letter.toUpperCase())

/** Foundation-only Swift, part of WearPolicy.swift. */
export const wearErrorsSwift =
  (): string => `/// The code a rejected bridge call carries to the script: the fourth argument
/// of __wearNativeResponse, \`error.code\` in @wearjs/core.
enum WearErrorCode: String, CaseIterable {
${BRIDGE_ERROR_CODES.map(code => `  case ${swiftCase(code)} = "${code}"`).join('\n')}
}

/// Gives a plugin's error message its code. A handler that knows the cause
/// completes with \`WearError.message(code, text)\`; an unmarked message of a
/// built-in plugin is classified by its wording, and one of an app plugin is
/// .nativeError.
enum WearError {
  static let marker = "\\u{1E}"

  /// \`message\`, marked with \`code\`; pass it to \`complete\` as the error.
  static func message(_ code: WearErrorCode, _ message: String) -> String {
    marker + code.rawValue + marker + message
  }

  /// The code and the text the script sees for an error a handler completed with.
  static func resolve(_ error: String, classify: Bool) -> (code: WearErrorCode, message: String) {
    if error.hasPrefix(marker) {
      let rest = error.dropFirst(marker.count)
      if let end = rest.range(of: marker) {
        let code = WearErrorCode(rawValue: String(rest[rest.startIndex..<end.lowerBound])) ?? .nativeError
        return (code, String(rest[end.upperBound...]))
      }
    }
    return (classify ? self.classify(error) : .nativeError, error)
  }

  /// The code of a Foundation error: a cancelled, timed-out or unconnected
  /// request, or a cancel by the user. Sources map their framework's own errors
  /// first and fall back to this.
  static func code(for error: Error) -> WearErrorCode {
    let error = error as NSError
    if error.domain == NSURLErrorDomain {
      switch error.code {
      case NSURLErrorCancelled: return .cancelled
      case NSURLErrorTimedOut: return .timeout
      case NSURLErrorNotConnectedToInternet, NSURLErrorNetworkConnectionLost, NSURLErrorCannotFindHost,
        NSURLErrorCannotConnectToHost:
        return .unavailable
      default: return .nativeError
      }
    }
    if error.domain == NSCocoaErrorDomain && error.code == NSUserCancelledError { return .cancelled }
    return .nativeError
  }

  /// The code of an unmarked message of a built-in plugin: the first rule with
  /// a phrase the message contains (generated from error-codes.ts).
  static func classify(_ message: String) -> WearErrorCode {
    for (code, phrases) in rules where phrases.contains(where: { message.contains($0) }) {
      return code
    }
    return .nativeError
  }

  private static let rules: [(WearErrorCode, [String])] = [
${ERROR_CODE_RULES.map(
  rule => `    (.${swiftCase(rule.code)}, [${rule.phrases.map(quote).join(', ')}]),`,
).join('\n')}
  ]
}
`

/** XCTest methods for WearPolicyTests.swift. */
export const wearErrorsTestsSwift = (): string => `
  func testErrorMessagesOfBuiltInPluginsAreClassifiedByTheirWording() {
${ERROR_CODE_SAMPLES.map(
  ([message, code]) =>
    `    XCTAssertEqual(WearError.classify(${quote(message)}), .${swiftCase(code)})`,
).join('\n')}
  }

  func testAMarkedMessageCarriesItsCodeAndLosesTheMarker() {
    let marked = WearError.message(.permissionDenied, "Health.readHeartRate failed: denied")
    let resolved = WearError.resolve(marked, classify: true)
    XCTAssertEqual(resolved.code, .permissionDenied)
    XCTAssertEqual(resolved.message, "Health.readHeartRate failed: denied")
  }

  func testAnUnmarkedMessageOfAnAppPluginIsANativeError() {
    let resolved = WearError.resolve("Greeter.greet needs a name", classify: false)
    XCTAssertEqual(resolved.code, .nativeError)
    XCTAssertEqual(resolved.message, "Greeter.greet needs a name")
    XCTAssertEqual(WearError.resolve("Greeter.greet needs a name", classify: true).code, .invalidArgument)
  }

  func testFoundationErrorsHaveTheirCodes() {
    XCTAssertEqual(WearError.code(for: URLError(.cancelled)), .cancelled)
    XCTAssertEqual(WearError.code(for: URLError(.timedOut)), .timeout)
    XCTAssertEqual(WearError.code(for: URLError(.notConnectedToInternet)), .unavailable)
    XCTAssertEqual(WearError.code(for: CocoaError(.userCancelled)), .cancelled)
    XCTAssertEqual(WearError.code(for: NSError(domain: "other", code: 1)), .nativeError)
  }

  func testAnUnknownCodeIsANativeErrorAndEveryCodeHasItsWireName() {
    let resolved = WearError.resolve(WearError.marker + "BOGUS" + WearError.marker + "text", classify: true)
    XCTAssertEqual(resolved.code, .nativeError)
    XCTAssertEqual(resolved.message, "text")
    XCTAssertEqual(WearErrorCode.allCases.map { $0.rawValue }, [${BRIDGE_ERROR_CODES.map(quote).join(', ')}])
  }
`

/** Plain-JVM Kotlin, part of WearPolicy.kt. */
export const wearErrorsKt = (): string => `/**
 * The code a rejected bridge call carries to the script: the fourth argument
 * of __wearNativeResponse, \`error.code\` in @wearjs/core.
 */
enum class WearErrorCode { ${BRIDGE_ERROR_CODES.join(', ')} }

/**
 * Gives a plugin's error message its code. A handler that knows the cause
 * completes with \`WearError.message(code, text)\`; an unmarked message of a
 * built-in plugin is classified by its wording, and one of an app plugin is
 * NATIVE_ERROR.
 */
object WearError {
  const val MARKER = "\\u001E"

  /** [message], marked with [code]; pass it to \`complete\` as the error. */
  fun message(code: WearErrorCode, message: String): String = MARKER + code.name + MARKER + message

  /** The code and the text the script sees for an error a handler completed with. */
  fun resolve(error: String, classify: Boolean): Pair<WearErrorCode, String> {
    if (error.startsWith(MARKER)) {
      val end = error.indexOf(MARKER, MARKER.length)
      if (end > 0) {
        val name = error.substring(MARKER.length, end)
        val code = WearErrorCode.values().firstOrNull { it.name == name } ?: WearErrorCode.NATIVE_ERROR
        return Pair(code, error.substring(end + MARKER.length))
      }
    }
    return Pair(if (classify) classify(error) else WearErrorCode.NATIVE_ERROR, error)
  }

  /**
   * The code of an exception: a missing permission, a cancel, a timeout or a
   * refused argument. Sources map their library's own errors first and fall
   * back to this.
   */
  fun code(error: Throwable): WearErrorCode = when (error) {
    is SecurityException -> WearErrorCode.PERMISSION_DENIED
    is java.util.concurrent.CancellationException -> WearErrorCode.CANCELLED
    is java.net.SocketTimeoutException, is java.util.concurrent.TimeoutException -> WearErrorCode.TIMEOUT
    is IllegalArgumentException -> WearErrorCode.INVALID_ARGUMENT
    else -> WearErrorCode.NATIVE_ERROR
  }

  /**
   * The code of an unmarked message of a built-in plugin: the first rule with
   * a phrase the message contains (generated from error-codes.ts).
   */
  fun classify(message: String): WearErrorCode =
    RULES.firstOrNull { (_, phrases) -> phrases.any { message.contains(it) } }?.first
      ?: WearErrorCode.NATIVE_ERROR

  private val RULES: List<Pair<WearErrorCode, List<String>>> = listOf(
${ERROR_CODE_RULES.map(
  rule =>
    `    Pair(WearErrorCode.${rule.code}, listOf(${rule.phrases.map(p => quote(p).replace(/\$/g, '\\$')).join(', ')})),`,
).join('\n')}
  )
}
`

/** JUnit methods for WearPolicyTest.kt. */
export const wearErrorsTestKt = (): string => `
  @Test
  fun errorMessagesOfBuiltInPluginsAreClassifiedByTheirWording() {
${ERROR_CODE_SAMPLES.map(
  ([message, code]) =>
    `    assertEquals(WearErrorCode.${code}, WearError.classify(${quote(message).replace(/\$/g, '\\$')}))`,
).join('\n')}
  }

  @Test
  fun aMarkedMessageCarriesItsCodeAndLosesTheMarker() {
    val marked = WearError.message(WearErrorCode.PERMISSION_DENIED, "Health.readHeartRate failed: denied")
    assertEquals(
      Pair(WearErrorCode.PERMISSION_DENIED, "Health.readHeartRate failed: denied"),
      WearError.resolve(marked, true),
    )
  }

  @Test
  fun anUnmarkedMessageOfAnAppPluginIsANativeError() {
    assertEquals(
      Pair(WearErrorCode.NATIVE_ERROR, "Greeter.greet needs a name"),
      WearError.resolve("Greeter.greet needs a name", false),
    )
    assertEquals(WearErrorCode.INVALID_ARGUMENT, WearError.resolve("Greeter.greet needs a name", true).first)
  }

  @Test
  fun exceptionsHaveTheirCodes() {
    assertEquals(WearErrorCode.PERMISSION_DENIED, WearError.code(SecurityException("no")))
    assertEquals(WearErrorCode.CANCELLED, WearError.code(java.util.concurrent.CancellationException()))
    assertEquals(WearErrorCode.TIMEOUT, WearError.code(java.net.SocketTimeoutException()))
    assertEquals(WearErrorCode.INVALID_ARGUMENT, WearError.code(IllegalArgumentException()))
    assertEquals(WearErrorCode.NATIVE_ERROR, WearError.code(IllegalStateException()))
  }

  @Test
  fun anUnknownCodeIsANativeErrorAndEveryCodeHasItsWireName() {
    assertEquals(
      Pair(WearErrorCode.NATIVE_ERROR, "text"),
      WearError.resolve(WearError.MARKER + "BOGUS" + WearError.MARKER + "text", true),
    )
    assertEquals(listOf(${BRIDGE_ERROR_CODES.map(quote).join(', ')}), WearErrorCode.values().map { it.name })
  }
`
