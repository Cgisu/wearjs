import { IMAGE_SRC_CASES } from '../assets'
import { RENDER_TREE_CASES, type RenderTreeCaseId } from './render-tree-cases'
import { readNativeFile, renderNativeFile } from './native-files'

/**
 * On-device UI test for the watchOS shell — the counterpart to the Wear OS
 * Compose interaction test. It launches the real app (QuickJS evaluating the
 * bundled JS, rendered by SwiftUI) and taps a list row, asserting the tap
 * round-trips through the bridge to JS (`onSelect -> navigate('detail')`) and
 * back again. This is the interaction coverage a `swiftc -typecheck` lane and
 * decoder unit tests can't give: it catches a tap that never reaches JS.
 *
 * XCTest UI testing is supported for watchOS apps (since Xcode 12.5 /
 * watchOS 7.4), so this runs on the watch simulator via `xcodebuild test`.
 * It was written and verified against the Xcode 26 toolchain.
 *
 * A second test covers native back: the system back button and the edge swipe
 * both pop the native stack, and the shell forwards each pop to JS.
 *
 * Like the Wear OS test it targets the starter app's navigation
 * (Outdoor Run -> Workout detail); adapt it when you change the app's screens.
 */
export const renderInteractionUITestsSwift = readNativeFile(
  'watchos/UITests/RenderInteractionUITests.swift',
)

/** A Swift string literal for a path of the image rule table (non-printable and non-ASCII characters escaped). */
const swiftLiteral = (text: string): string =>
  `"${Array.from(text)
    .map(char => {
      const code = char.codePointAt(0) ?? 0
      if (char === '\\') return '\\\\'
      if (char === '"') return '\\"'
      if (code < 0x20 || code > 0x7e) return `\\u{${code.toString(16)}}`
      return char
    })
    .join('')}"`

/**
 * A shared render-tree case as a Swift raw string literal. A multi-line case
 * starts on the line after the opening delimiter, every line indented as far
 * as the closing delimiter, so the JSON keeps its own indentation.
 */
const swiftJson = (id: RenderTreeCaseId, indent: number): string => {
  const text = RENDER_TREE_CASES[id]
  if (!text.includes('\n')) return `#"${text}"#`
  const pad = ' '.repeat(indent)
  return `#"""\n${text
    .split('\n')
    .map(line => `${pad}${line}`)
    .join('\n')}\n${pad}"""#`
}

/**
 * Unit tests for the watchOS render-tree decoder, the counterpart of the Wear
 * OS parser tests (RenderTreeParseTest): the same payloads from
 * render-tree-cases.ts and the same expected results. They need only
 * Sources/RenderTree.swift, which the test target compiles in, so they run
 * for the watch simulator with `xcodebuild test` and for macOS with a plain
 * `swiftc` build. Two differences from Kotlin follow the Swift types: a
 * payload that does not decode throws instead of returning null, and an
 * absent chip `selected` stays nil instead of reading as false.
 */
export const renderTreeDecodeTestsSwift = renderNativeFile(
  'watchos/UnitTests/RenderTreeDecodeTests.swift',
  {
    tokens: {
      CASE_EVERY_NODE_TYPE: swiftJson('everyNodeType', 6),
      CASE_CONTROL_DEFAULTS: swiftJson('controlDefaults', 6),
      CASE_PRIMARY_ACTION_IN_CARD: swiftJson('primaryActionInCard', 6),
      CASE_NO_PRIMARY_ACTION: swiftJson('noPrimaryAction', 6),
      CASE_ICON_DEFAULTS: swiftJson('iconDefaults', 6),
      CASE_IMAGE_DEFAULTS: swiftJson('imageDefaults', 6),
      CASE_NESTED_CARD: swiftJson('nestedCard', 6),
      CASE_THEME_OVERRIDES: swiftJson('themeOverrides', 6),
      CASE_UNKNOWN_NODE_TYPE: swiftJson('unknownNodeType', 6),
      CASE_KEYED_NODES: swiftJson('keyedNodes', 6),
      CASE_MINIMAL: swiftJson('minimal', 6),
      CASE_WITH_RENDER_ID_AND_DEPTH: swiftJson('withRenderIdAndDepth', 6),
      CASE_WITHOUT_DEPTH: swiftJson('withoutDepth', 6),
      CASE_WITHOUT_RENDER_ID: swiftJson('withoutRenderId', 6),
      CASE_WITHOUT_RENDER_ID_OR_DEPTH: swiftJson('withoutRenderIdOrDepth', 6),
      CASE_NEWER_VERSION_RESHAPED: swiftJson('newerVersionReshaped', 6),
      CASE_NOT_JSON: swiftJson('notJson', 6),
      CASE_EMPTY_OBJECT: swiftJson('emptyObject', 6),
      IMAGE_SRC_ACCEPTED: IMAGE_SRC_CASES.accepted
        .map(src => `      ${swiftLiteral(src)},`)
        .join('\n'),
      IMAGE_SRC_REJECTED: IMAGE_SRC_CASES.rejected
        .map(src => `      ${swiftLiteral(src)},`)
        .join('\n'),
    },
  },
)
