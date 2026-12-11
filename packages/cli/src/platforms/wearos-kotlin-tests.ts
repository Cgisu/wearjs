/**
 * Local JVM unit tests for the Wear OS render-tree parser, generated into
 * the shell so `gradle testDebugUnitTest` verifies the JSON → BodyNode
 * contract without an emulator. This is the native counterpart to the
 * @wearjs/ui serializer tests: the two ends of the render-tree schema.
 */
import { IMAGE_SRC_CASES } from '../assets'
import { pathIcons } from './icon-table'
import { continuedLines, RENDER_TREE_CASES, type RenderTreeCaseId } from './render-tree-cases'
import { SHELL_PACKAGE } from './wearos-kotlin'
import {
  readNativeFile,
  readRepoPluginFile,
  renderNativeFile,
  withKotlinPackage,
} from './native-files'

/** A Kotlin string literal for a path of the image rule table ($ and non-ASCII characters escaped). */
const kotlinLiteral = (text: string): string =>
  JSON.stringify(text)
    .replace(/\$/g, '\\$')
    .replace(/[\u0080-\uffff]/g, char => `\\u${char.charCodeAt(0).toString(16).padStart(4, '0')}`)

/** A case as a Kotlin raw string; a multi-line case keeps its lines, each after the first indented. */
const kotlinRaw = (id: RenderTreeCaseId): string => `"""${continuedLines(id, 4)}"""`

/**
 * Builds every custom icon vector on the JVM, so a path that Compose's parser
 * rejects fails `gradle testDebugUnitTest` instead of crashing on a watch.
 */
export const wearIconsTestKt = (packageName: string = SHELL_PACKAGE): string =>
  withKotlinPackage(
    renderNativeFile('wearos/test/WearIconsTest.kt', {
      tokens: { PATH_ICON_NAMES: pathIcons.map(({ name }) => `"${name}"`).join(', ') },
    }),
    packageName,
  )

export const renderTreeParseTestKt = (packageName: string = SHELL_PACKAGE): string =>
  withKotlinPackage(readNativeFile('wearos/test/RenderTreeParseTest.kt'), packageName)

/** The fit of a row's children into the width a round screen leaves at their place. */
export const wearRoundEdgeTestKt = (packageName: string = SHELL_PACKAGE): string =>
  withKotlinPackage(readNativeFile('wearos/test/WearRoundEdgeTest.kt'), packageName)

/** The thumb and the parts of the straight scroll indicator of a square screen. */
export const wearScrollIndicatorTestKt = (packageName: string = SHELL_PACKAGE): string =>
  withKotlinPackage(readNativeFile('wearos/test/WearScrollIndicatorTest.kt'), packageName)

/**
 * The payloads the parser tests read, `RenderTreeCases.kt` in the unit-test
 * source set: every case of render-tree-cases.ts as a constant, and the image
 * sources the rule accepts and rejects. The watchOS decoder tests read the
 * same values from `RenderTreeCases.swift`.
 */
export const renderTreeCasesKt = (packageName: string = SHELL_PACKAGE): string =>
  `package ${packageName}

/** The render-tree payloads the parser tests read; the watchOS decoder tests read the same ones. */
internal object RenderTreeCases {
${(Object.keys(RENDER_TREE_CASES) as RenderTreeCaseId[])
  .map(id => `  const val ${id} = ${kotlinRaw(id)}\n`)
  .join('')}
  /** Image sources the bundled-image rule accepts. */
  val imageSrcAccepted = listOf(
${IMAGE_SRC_CASES.accepted.map(src => `    ${kotlinLiteral(src)},\n`).join('')}  )

  /** Image sources the bundled-image rule rejects. */
  val imageSrcRejected = listOf(
${IMAGE_SRC_CASES.rejected.map(src => `    ${kotlinLiteral(src)},\n`).join('')}  )
}
`

/**
 * On-device interaction test of the starter app, the one that catches taps
 * that never reach the script. It launches the real app and taps a list row,
 * asserting that the tap reaches the script and comes back as a new screen.
 * Runs on an emulator or a watch via `gradle connectedDebugAndroidTest`.
 *
 * It drives the starter app's screens (Outdoor Run -> Workout detail), so the
 * file is app-owned: written once by `wear add`, never by `wear sync`.
 */
export const renderInteractionTestKt = (packageName: string = SHELL_PACKAGE): string =>
  withKotlinPackage(readNativeFile('wearos/androidTest/RenderInteractionTest.kt'), packageName)

/**
 * The renderer's own on-device tests (the picker surface, the input field),
 * each drawing a payload of its own without the app's script: a managed file
 * that `wear sync` keeps in step with the renderer.
 */
export const renderShellTestKt = (packageName: string = SHELL_PACKAGE): string =>
  withKotlinPackage(readNativeFile('wearos/androidTest/RenderShellTest.kt'), packageName)

/** Relative path of the channel's JVM tests: the debug unit-test source set, where the channel exists. */
export const devChannelTestPath = (packagePath: string): string =>
  `app/src/testDebug/java/${packagePath}/WearDevChannelTest.kt`

/**
 * JVM tests for the development channel of debug builds. The pure parts
 * (URLs, hello body, back-off, outbox, command parsing) run directly; the
 * threaded flow runs against a scripted DevHttp, so no device or server is
 * needed (`gradle testDebugUnitTest`). The tests of a reload in the engine
 * itself run in a Rhino project only (`rhino`), where the engine runs on the
 * JVM.
 */
export const devChannelTestKt = (packageName: string = SHELL_PACKAGE, rhino = true): string =>
  withKotlinPackage(
    renderNativeFile('wearos/test/WearDevChannelTest.kt', { flags: { rhino } }),
    packageName,
  )

/**
 * JVM tests for the SecureStorage envelope, run against a software AES-GCM
 * key (`gradle testDebugUnitTest`). The Android Keystore itself needs a device.
 */
export const secureEnvelopeTestKt = (packageName: string = SHELL_PACKAGE): string =>
  withKotlinPackage(
    readRepoPluginFile('secure-storage', 'wearos/tests/SecureEnvelopeTest.kt'),
    packageName,
  )

/** JVM tests for the always-on display: the renders held while dimmed, and a resume (\`gradle testDebugUnitTest\`). */
export const wearDisplayTestKt = (packageName: string = SHELL_PACKAGE): string =>
  withKotlinPackage(readNativeFile('wearos/test/WearDisplayTest.kt'), packageName)

/** JVM tests for the snapshot decisions and file handling (\`gradle testDebugUnitTest\`). */
export const wearSnapshotTestKt = (packageName: string = SHELL_PACKAGE): string =>
  withKotlinPackage(readNativeFile('wearos/test/WearSnapshotTest.kt'), packageName)

/** JVM tests for the open-request holder, its JSON and the install's secret (\`gradle testDebugUnitTest\`). */
export const wearOpenTestKt = (packageName: string = SHELL_PACKAGE): string =>
  withKotlinPackage(readNativeFile('wearos/test/WearOpenTest.kt'), packageName)

/** JVM tests for the links of the app's schemes, in a project with `links.schemes` (\`gradle testDebugUnitTest\`). */
export const wearLinksTestKt = (packageName: string = SHELL_PACKAGE): string =>
  withKotlinPackage(readNativeFile('wearos/test/WearLinksTest.kt'), packageName)
