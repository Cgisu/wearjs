import { IMAGE_SRC_CASES } from '../assets'
import { RENDER_TREE_CASES, type RenderTreeCaseId } from './render-tree-cases'
import { readNativeFile } from './native-files'

/**
 * On-device UI tests of the starter app for the watchOS shell, the
 * counterpart of the Wear OS interaction test. They launch the real app
 * (QuickJS evaluating the bundled script, rendered by SwiftUI), tap a list row
 * and assert that the tap reaches the script (`onSelect -> navigate('detail')`)
 * and comes back; a second test covers the system back button and the edge
 * swipe. XCTest UI testing runs on the watch simulator via `xcodebuild test`.
 *
 * They drive the starter app's screens (Outdoor Run -> Workout detail), so the
 * file is app-owned: written once by `wear add`, never by `wear sync`.
 */
export const renderInteractionUITestsSwift = readNativeFile(
  'watchos/UITests/RenderInteractionUITests.swift',
)

/**
 * The renderer's own UI tests (the picker surfaces and the Digital Crown),
 * which need no screen of the starter app: a managed file that `wear sync`
 * keeps in step with the renderer.
 */
export const renderShellUITestsSwift = readNativeFile('watchos/UITests/RenderShellUITests.swift')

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
export const renderTreeDecodeTestsSwift = readNativeFile(
  'watchos/UnitTests/RenderTreeDecodeTests.swift',
)

/**
 * The payloads the decoder tests read, `UnitTests/RenderTreeCases.swift`:
 * every case of render-tree-cases.ts as a constant, and the image sources the
 * rule accepts and rejects. The Wear OS parser tests read the same values
 * from `RenderTreeCases.kt`.
 */
export const renderTreeCasesSwift = (): string =>
  `import Foundation

/// The render-tree payloads the decoder tests read; the Wear OS parser tests
/// read the same ones.
enum RenderTreeCases {
${(Object.keys(RENDER_TREE_CASES) as RenderTreeCaseId[])
  .map(id => `  static let ${id} = ${swiftJson(id, 4)}\n`)
  .join('')}
  /// Image sources the bundled-image rule accepts.
  static let imageSrcAccepted: [String] = [
${IMAGE_SRC_CASES.accepted.map(src => `    ${swiftLiteral(src)},\n`).join('')}  ]

  /// Image sources the bundled-image rule rejects.
  static let imageSrcRejected: [String] = [
${IMAGE_SRC_CASES.rejected.map(src => `    ${swiftLiteral(src)},\n`).join('')}  ]
}
`

/** Unit tests for the intervals of `WearPerf`; the test target compiles Sources/WearPerf.swift in. */
export const wearPerfTestsSwift = readNativeFile('watchos/UnitTests/WearPerfTests.swift')
