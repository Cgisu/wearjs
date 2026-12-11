/**
 * Kotlin sources for the Wear OS host shell: the JS runtime (Rhino, or QuickJS
 * when the project chooses it; see wearos-quickjs.ts) and a
 * Compose for Wear OS renderer for @wearjs/ui render-tree schema v1.
 * Rhino runs interpreted (optimizationLevel -1) — Android has no JVM
 * bytecode generation, and glance-sized apps do not need a JIT.
 */

import { IMAGE_SRC_PATTERN } from '../assets'
import { pathIconProperty, pathIcons } from './icon-table'
import {
  readNativeFile,
  readRepoPluginFile,
  renderNativeFile,
  withKotlinPackage,
} from './native-files'

/** Package of every generated Wear OS source; independent of the application id. */
export const SHELL_PACKAGE = 'wearjs.shell'

/**
 * Interpreted call frames a script may nest before the engine fails it. Rhino's
 * interpreter keeps script-to-script calls on the heap, so without a bound
 * runaway recursion fills the heap instead of failing.
 */
export const MAX_INTERPRETER_DEPTH = 10_000

/** The error of an evaluation that ran out of Java stack (native recursion such as JSON.parse). */
export const STACK_OVERFLOW_MESSAGE = 'script exceeded the stack: recursion or nesting is too deep'

/** \`IMAGE_SRC_PATTERN\` as a Kotlin string literal (\`$\` would start a template). */
const kotlinImageRule = JSON.stringify(IMAGE_SRC_PATTERN).replace(/\$/g, '\\$')

/** Package of the app-owned sources `wear sync` never overwrites. */
export const APP_PACKAGE = 'wearjs.app'

export const appPluginsKt = readNativeFile('wearos/app/AppPlugins.kt')

export const mainActivityKt = (packageName: string = SHELL_PACKAGE): string =>
  withKotlinPackage(renderNativeFile('wearos/main/MainActivity.kt'), packageName)

/**
 * The runtime, the same in every project: the project's values it reads (the
 * network allow list, the plugins that are off) are in the generated
 * constants file (`shell-constants.ts`), and the plugins register through the
 * generated registry (`shell-registry.ts`).
 */
export const wearRuntimeKt = (packageName: string = SHELL_PACKAGE): string =>
  withKotlinPackage(renderNativeFile('wearos/main/WearRuntime.kt'), packageName)

/**
 * The Rhino engine entry points: the context factory with the sandbox and
 * the limits, the evaluation of a script file, the call of a global function
 * by reference, and the drain of promise jobs. No Android class is used, so
 * the JVM tests run the code the app runs.
 */
export const wearEngineKt = (packageName: string = SHELL_PACKAGE): string =>
  withKotlinPackage(
    renderNativeFile('wearos/main/WearEngine.kt', {
      tokens: {
        MAX_INTERPRETER_DEPTH: String(MAX_INTERPRETER_DEPTH),
        STACK_OVERFLOW_MESSAGE,
      },
    }),
    packageName,
  )

/** The result type of plugin handlers and the code of an exception; plain JVM. */
export const wearBridgeTypesKt = (packageName: string = SHELL_PACKAGE): string =>
  withKotlinPackage(readNativeFile('wearos/main/WearBridgeTypes.kt'), packageName)

export const renderModelKt = (packageName: string = SHELL_PACKAGE): string =>
  withKotlinPackage(
    renderNativeFile('wearos/main/RenderModel.kt', {
      tokens: { IMAGE_SRC_RULE: kotlinImageRule },
    }),
    packageName,
  )

/**
 * The icons Wear OS draws from path data of their own: the core Material
 * artifact has no counterpart for them. Each vector is built once, on first
 * use, from the same SVG path string the preview draws, with a solid fill that
 * `Icon` tints. `addPathNodes` has been part of androidx.compose.ui since 1.0.0
 * (developer.android.com/reference/kotlin/androidx/compose/ui/graphics/vector/package-summary#addPathNodes(kotlin.String));
 * compose-material3 1.7.2 resolves androidx.compose.ui 1.10.0. A path the parser
 * rejects throws, which `WearIconsTest` turns into a failing unit test.
 */
export const renderWearIconsKt = (packageName: string = SHELL_PACKAGE): string =>
  withKotlinPackage(
    renderNativeFile('wearos/main/WearIcons.kt', {
      tokens: {
        PATH_ICON_PROPERTIES: pathIcons
          .map(
            ({ name, path, fillRule }) =>
              `  val ${pathIconProperty(name)}: ImageVector by lazy {\n    build("${name}", "${path}", ${fillRule === 'evenodd'})\n  }`,
          )
          .join('\n\n'),
        PATH_ICON_ENTRIES: pathIcons
          .map(({ name }) => `    "${name}" to { ${pathIconProperty(name)} },`)
          .join('\n'),
      },
    }),
    packageName,
  )

/** The renderer; the vector of each icon name is in the generated WearIconTable.kt. */
export const renderTreeScreenKt = (packageName: string = SHELL_PACKAGE): string =>
  withKotlinPackage(readNativeFile('wearos/main/RenderTreeScreen.kt'), packageName)

/**
 * Envelope format and the cipher interface behind it, with no Android
 * imports so the generated JVM tests run it against a software AES-GCM key.
 *
 * A stored value is Base64 (standard alphabet, no line breaks) of
 * version byte | 12-byte IV | ciphertext followed by the 16-byte GCM tag.
 * The associated data is the version byte followed by the UTF-8 preference
 * key, so a value cannot be moved under another key or relabelled with
 * another version.
 */
export const secureEnvelopeKt = (packageName: string = SHELL_PACKAGE): string =>
  withKotlinPackage(readRepoPluginFile('secure-storage', 'wearos/SecureEnvelope.kt'), packageName)

/**
 * The Android Keystore side of the SecureStorage plugin: one AES-256-GCM key
 * under a fixed alias, generated on first use and never exportable
 * (developer.android.com/privacy-and-security/keystore). Needs a device.
 */
export const keystoreCipherKt = (packageName: string = SHELL_PACKAGE): string =>
  withKotlinPackage(readRepoPluginFile('secure-storage', 'wearos/KeystoreCipher.kt'), packageName)

/**
 * The snapshot a JS app saved for a relaunch: the decisions (age, version and
 * build, malformed content) and the file handling. No Android class is used,
 * so \`WearSnapshotTest\` runs them on the JVM.
 */
export const wearSnapshotKt = (packageName: string = SHELL_PACKAGE): string =>
  withKotlinPackage(readNativeFile('wearos/main/WearSnapshot.kt'), packageName)

/**
 * The holder of open requests (a request to open the app at a screen), which
 * the shell and the plugins submit to and the runtime offers to the script,
 * with the reading of an intent's request and the install's secret. The
 * holder and its JSON use org.json only, so \`WearOpenTest\` runs them on the JVM.
 */
export const wearOpenKt = (packageName: string = SHELL_PACKAGE, links = false): string =>
  withKotlinPackage(renderNativeFile('wearos/main/WearOpen.kt', { flags: { links } }), packageName)

/**
 * Links of the app's schemes (`links.schemes`), read from a VIEW intent into
 * an open request of the source `url`; only in a project with schemes. Plain
 * JVM apart from the intent, so \`WearLinksTest\` runs the parsing on the JVM.
 */
export const wearLinksKt = (
  schemes: readonly string[],
  packageName: string = SHELL_PACKAGE,
): string =>
  withKotlinPackage(
    renderNativeFile('wearos/main/WearLinks.kt', {
      tokens: { LINK_SCHEMES: schemes.map(scheme => JSON.stringify(scheme)).join(', ') },
    }),
    packageName,
  )
