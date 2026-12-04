/**
 * Local JVM unit tests for the Wear OS render-tree parser, generated into
 * the shell so `gradle testDebugUnitTest` verifies the JSON → BodyNode
 * contract without an emulator. This is the native counterpart to the
 * @wearjs/ui serializer tests: the two ends of the render-tree schema.
 */
import { IMAGE_SRC_CASES } from '../assets'
import { pathIcons } from './icon-table'
import { continuedLines, RENDER_TREE_CASES } from './render-tree-cases'
import { SHELL_PACKAGE } from './wearos-kotlin'
import { readNativeFile, renderNativeFile, withKotlinPackage } from './native-files'

/** A Kotlin string literal for a path of the image rule table ($ and non-ASCII characters escaped). */
const kotlinLiteral = (text: string): string =>
  JSON.stringify(text)
    .replace(/\$/g, '\\$')
    .replace(/[\u0080-\uffff]/g, char => `\\u${char.charCodeAt(0).toString(16).padStart(4, '0')}`)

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
  withKotlinPackage(
    renderNativeFile('wearos/test/RenderTreeParseTest.kt', {
      tokens: {
        CASE_EVERY_NODE_TYPE: continuedLines('everyNodeType', 4),
        CASE_CONTROL_DEFAULTS: continuedLines('controlDefaults', 4),
        CASE_PRIMARY_ACTION_IN_CARD: continuedLines('primaryActionInCard', 4),
        CASE_NO_PRIMARY_ACTION: continuedLines('noPrimaryAction', 4),
        CASE_ICON_DEFAULTS: continuedLines('iconDefaults', 4),
        CASE_IMAGE_DEFAULTS: continuedLines('imageDefaults', 4),
        CASE_NESTED_CARD: continuedLines('nestedCard', 4),
        CASE_THEME_OVERRIDES: continuedLines('themeOverrides', 4),
        CASE_UNKNOWN_NODE_TYPE: continuedLines('unknownNodeType', 4),
        CASE_KEYED_NODES: continuedLines('keyedNodes', 4),
        RAW_CASE_MINIMAL: RENDER_TREE_CASES.minimal,
        RAW_CASE_WITH_RENDER_ID_AND_DEPTH: RENDER_TREE_CASES.withRenderIdAndDepth,
        RAW_CASE_WITHOUT_DEPTH: RENDER_TREE_CASES.withoutDepth,
        RAW_CASE_WITHOUT_RENDER_ID: RENDER_TREE_CASES.withoutRenderId,
        RAW_CASE_WITHOUT_RENDER_ID_OR_DEPTH: RENDER_TREE_CASES.withoutRenderIdOrDepth,
        RAW_CASE_NEWER_VERSION_RESHAPED: RENDER_TREE_CASES.newerVersionReshaped,
        RAW_CASE_NOT_JSON: RENDER_TREE_CASES.notJson,
        RAW_CASE_EMPTY_OBJECT: RENDER_TREE_CASES.emptyObject,
        IMAGE_SRC_ACCEPTED: IMAGE_SRC_CASES.accepted
          .map(src => `      ${kotlinLiteral(src)},`)
          .join('\n'),
        IMAGE_SRC_REJECTED: IMAGE_SRC_CASES.rejected
          .map(src => `      ${kotlinLiteral(src)},`)
          .join('\n'),
      },
    }),
    packageName,
  )

/**
 * On-device interaction test — the one that catches "taps never reach JS."
 * It launches the real app (Rhino evaluating the bundled JS, rendered by
 * Compose) and taps a control, asserting the tap round-trips through the
 * bridge to JS and back to a new screen. Runs on an emulator/device via
 * `gradle connectedDebugAndroidTest`, not the JVM unit lane.
 *
 * Like create-react-app's App.test.js, it targets the starter app's
 * navigation (Outdoor Run → Workout detail); adapt it when you change the
 * app's screens.
 */
export const renderInteractionTestKt = (packageName: string = SHELL_PACKAGE): string =>
  withKotlinPackage(readNativeFile('wearos/androidTest/RenderInteractionTest.kt'), packageName)

/** Relative path of the channel's JVM tests: the debug unit-test source set, where the channel exists. */
export const devChannelTestPath = (packagePath: string): string =>
  `app/src/testDebug/java/${packagePath}/WearDevChannelTest.kt`

/**
 * JVM tests for the development channel of debug builds. The pure parts
 * (URLs, hello body, back-off, outbox, command parsing) run directly; the
 * threaded flow runs against a scripted DevHttp, so no device or server is
 * needed (`gradle testDebugUnitTest`).
 */
export const devChannelTestKt = (packageName: string = SHELL_PACKAGE): string =>
  withKotlinPackage(readNativeFile('wearos/test/WearDevChannelTest.kt'), packageName)

/**
 * JVM tests for the SecureStorage envelope, run against a software AES-GCM
 * key (`gradle testDebugUnitTest`). The Android Keystore itself needs a device.
 */
export const secureEnvelopeTestKt = (packageName: string = SHELL_PACKAGE): string =>
  withKotlinPackage(
    readNativeFile('plugins/secure-storage/wearos/tests/SecureEnvelopeTest.kt'),
    packageName,
  )

/** JVM tests for the snapshot decisions and file handling (\`gradle testDebugUnitTest\`). */
export const wearSnapshotTestKt = (packageName: string = SHELL_PACKAGE): string =>
  withKotlinPackage(readNativeFile('wearos/test/WearSnapshotTest.kt'), packageName)
