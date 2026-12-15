import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'
import {
  alwaysOnFor,
  ConfigError,
  isValidAndroidId,
  suggestAndroidId,
  type WearConfig,
} from '../config'
import { CONFIG_SPEC } from '../config-spec'
import { assetFiles } from '../assets'
import { DEV_BUNDLE_MARKER, devBundleMessage, withGeneratedMarkers } from './marker'
import type {
  CommandSpec,
  DeviceListing,
  GeneratedFile,
  PlatformContext,
  PlatformDefinition,
  RunQueryDeps,
  TargetOptions,
} from './types'
import { makeBootstrapJs } from './shell-bootstrap'
import { bitmapForegroundInset, defaultForegroundVector, resolveIcon } from './icon'
import {
  DEFAULT_CAPABILITIES,
  pluginFlags,
  requirePluginPackages,
  resolveCapabilities,
} from './capabilities'
import {
  APP_PACKAGE,
  appPluginsKt,
  mainActivityKt,
  renderModelKt,
  renderTreeScreenKt,
  renderWearIconsKt,
  SHELL_PACKAGE,
  wearBridgeTypesKt,
  wearEngineKt,
  wearRuntimeKt,
  wearSnapshotKt,
  wearLinksKt,
  wearOpenKt,
} from './wearos-kotlin'
import { shellConstants, wearGeneratedKt } from './shell-constants'
import { withShellFingerprint } from './shell-fingerprint'
import { wearPluginsKt } from './shell-registry'
import {
  devChannelTestKt,
  devChannelTestPath,
  renderInteractionTestKt,
  renderShellTestKt,
  renderTreeCasesKt,
  renderTreeParseTestKt,
  wearSnapshotTestKt,
  wearLinksTestKt,
  wearOpenTestKt,
  wearDisplayTestKt,
  wearIconsTestKt,
  wearRoundEdgeTestKt,
  wearScrollIndicatorTestKt,
} from './wearos-kotlin-tests'
import { wearIconTableKt } from './icon-table'
import {
  MEASURE_APK,
  wearMeasureKt,
  wearMeasurePath,
  wearMeasureStandInKt,
  wearMeasureTestKt,
  wearMeasureTestPath,
} from './wearos-measure'
import { SHRINK_RULES_PATH, shrinkRules } from './wearos-shrink'
import { GOOGLE_SERVICES_PLUGIN_VERSION, GOOGLE_SERVICES_TARGET } from './wearos-push'
import {
  devChannelPath,
  devConfigInput,
  devConfigShellCommand,
  wearDevChannelDebugKt,
  wearDevChannelReleaseKt,
} from './wearos-devchannel'
import {
  wearEngineCallTestKt,
  wearBundleSmokeTestKt,
  wearQuickJsBundleSmokeTestKt,
  wearQuickJsEngineLimitsTestKt,
  wearEngineTestKt,
  wearPolicyKt,
  wearPolicyTestKt,
} from './wearos-policy'
import {
  keepXml,
  PHONE_COMPOSE_BOM,
  PHONE_PACKAGE,
  PHONE_VERSION_CODE_BASE,
  phoneManifestXml,
  phoneMainActivityKt,
  phoneThemesXml,
  phoneRulesKt,
  phoneRulesTestKt,
  phoneWearPhoneLinkKt,
  phoneWearXml,
  wearableVersion,
  wearPhoneLinkCodecKt,
  wearPhoneLinkCodecTestKt,
} from './wearos-phonelink'
import { readNativeFile } from './native-files'
import { LINK_HOST, linkSchemes } from '../links'
import { wearosEngine } from '../engine-facts'
import {
  engineLibraryProblems,
  quickjsGradleAndroid,
  quickjsGradleDefaultConfig,
  quickjsGradleVerify,
  quickjsNativeFiles,
  wearQuickJsEngineKt,
} from './wearos-quickjs'
import { readPluginFile, renderPluginFile, type ResolvedPlugin } from '../plugins/resolved'
import { kotlinPackageOf } from '../plugins/third-party'
import { cliVersion } from '../version'
import type {
  ComponentSpec,
  GradleDependency,
  NativeFile,
  WearosContribution,
} from '../plugins/descriptor'
import { FRAGMENT_VERSION, SHELL_DESCRIPTOR } from '../plugins/builtin/shell'
import {
  configText,
  contributions,
  enabledPlugins,
  entries,
  hasWearosFeature,
  holds,
  inListOrder,
  requireConfigKeys,
  wearosHostFeatures,
  type Contribution,
  type WhenContext,
} from '../plugins/contributions'

/** Connected adb targets from `adb devices -l`: a header line, then "<serial> <state> …" rows. */
export const parseAdbDevices = (
  stdout: string,
): { serial: string; state: string; model: string }[] =>
  stdout
    .split('\n')
    .slice(1)
    .map(line => line.trim().split(/\s+/))
    .filter(([serial]) => serial !== undefined && serial !== '')
    .map(([serial, state, ...rest]) => ({
      serial,
      state: state ?? '',
      model: (rest.find(field => field.startsWith('model:')) ?? '').replace('model:', ''),
    }))

export type AdbDevice = ReturnType<typeof parseAdbDevices>[number]

const isEmulator = (serial: string): boolean => serial.startsWith('emulator-')

/** The first physical watch (never an emulator), optionally matched against its serial or model. */
const matchWatch = (
  attached: AdbDevice[],
  device: boolean | string | undefined,
): AdbDevice | undefined => {
  const wanted = typeof device === 'string' ? device.toLowerCase() : undefined
  return attached
    .filter(d => !isEmulator(d.serial))
    .find(d => !wanted || `${d.serial} ${d.model}`.toLowerCase().includes(wanted))
}

const noWatchError = (device: boolean | string | undefined): Error =>
  new Error(
    `No physical Wear OS watch${typeof device === 'string' && device !== '' ? ` matching "${device}"` : ''} is connected. ` +
      'Turn on Wireless debugging on the watch (Settings › Developer options) and pair it with ' +
      '"adb pair", then rerun (https://developer.android.com/training/wearables/get-started/debugging).',
  )

/** A device a development build is installed on and launched from. */
export interface WearTarget {
  serial: string
  model: string
  physical: boolean
}

/**
 * The one device `wear dev --target wearos` uses: the attached emulator
 * without `device`, a physical watch (never an emulator) with it, or exactly
 * `serial` when the caller already chose. Installing and launching name the
 * serial, because a bare `adb` command fails when two devices are attached.
 */
export function pickWearTarget(
  devices: AdbDevice[],
  device: boolean | string | undefined,
  serial?: string,
): WearTarget {
  const attached = devices.filter(d => d.state === 'device')
  const chosen =
    serial !== undefined
      ? attached.find(d => d.serial === serial)
      : device
        ? matchWatch(attached, device)
        : attached.find(d => isEmulator(d.serial))
  if (!chosen) {
    if (serial !== undefined) {
      throw new Error(
        `The device "${serial}" is no longer connected ("adb devices" does not list it).`,
      )
    }
    if (device) {
      throw noWatchError(device)
    }
    throw new Error(
      'No Wear OS emulator is running ("adb devices" lists none). Start one from Android Studio > ' +
        'Device Manager, or use --device for a connected watch.',
    )
  }
  return { serial: chosen.serial, model: chosen.model, physical: !isEmulator(chosen.serial) }
}

/** The application id of the generated app, as `adb shell am start` and `pidof` need it. */
export const wearosApplicationId = (ctx: PlatformContext): string => applicationIdFor(ctx)

/** Escape text for use inside a double-quoted XML attribute value. */
export const xmlAttr = (value: string): string =>
  value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')
    .replace(/\r?\n/g, '&#10;')

/**
 * Gradle rejects these characters in a project name; the remaining text is
 * escaped for a single-quoted Groovy string.
 */
export const gradleProjectName = (name: string): string =>
  name.replace(/[\\/:<>"?*|\r\n]/g, '-').replace(/'/g, "\\'")

const applicationIdFor = (ctx: PlatformContext): string => {
  const configured = ctx.config.wearos?.applicationId
  if (configured !== undefined) {
    return configured
  }
  const derived = ctx.config.appId.toLowerCase()
  if (!isValidAndroidId(derived)) {
    throw new ConfigError(
      `appId "${ctx.config.appId}" is not a valid Android application id (hyphens are not allowed). ` +
        `Set "wearos": { "applicationId": "${suggestAndroidId(derived)}" } in wear.config.json.`,
    )
  }
  return derived
}

/** Fully qualified so the manifest does not depend on the application id. */
const ACTIVITY_CLASS = `${SHELL_PACKAGE}.MainActivity`

/**
 * The configuration changes MainActivity handles itself instead of being
 * recreated: size and orientation, density, font scale, night mode, locale
 * and keyboard. Compose recomposes with the new values. The runtime, and the
 * running script, then end only when the activity finishes or the system
 * reclaims it, which is when WearRuntime.shutdown clears its hooks.
 */
export const ACTIVITY_CONFIG_CHANGES = [
  'orientation',
  'screenSize',
  'smallestScreenSize',
  'screenLayout',
  'density',
  'fontScale',
  'uiMode',
  'locale',
  'layoutDirection',
  'keyboard',
  'keyboardHidden',
  'navigation',
].join('|')

/**
 * Backup rules of the SecureStorage values file (wear_secure_storage.xml), set
 * by the manifest with the backupExclusion host feature; the rule files are
 * the plugin's resources.
 */
const BACKUP_RULES = 'wear_backup_rules'
const EXTRACTION_RULES = 'wear_data_extraction_rules'

/**
 * Android Gradle Plugin version. AGP 9.5 needs Gradle 9.6.0 or later and JDK
 * 17, and supports compileSdk up to API 37
 * (developer.android.com/build/releases/agp-9-5-0-release-notes). Since AGP 9.0
 * it compiles Kotlin itself, so the modules apply no Kotlin Android plugin
 * (developer.android.com/build/migrate-to-built-in-kotlin).
 */
export const ANDROID_GRADLE_PLUGIN_VERSION = '9.5.3'

/**
 * Version of the Compose compiler Gradle plugin, which is the Kotlin version
 * (kotlinlang.org/docs/compose-compiler-migration-guide.html). The Kotlin that
 * AGP compiles with follows the version declared here. Kotlin 2.5.0 supports
 * Gradle 8.14 to 9.8.1 (kotlinlang.org/docs/gradle-configure-project.html#apply-the-plugin).
 */
export const KOTLIN_VERSION = '2.5.0'

/**
 * Compose for Wear OS (compose-material3 and compose-foundation), whose
 * libraries share one version: 1.7.2, the stable release
 * (developer.android.com/jetpack/androidx/releases/wear-compose). Material 3
 * replaces compose-material, which the app does not declare beside it
 * (developer.android.com/training/wearables/compose/migrate-to-material3).
 * 1.7.2 resolves androidx.compose.ui 1.10.0, and its AAR metadata asks for
 * compileSdk 37 and the Android Gradle Plugin 9.1 or later.
 */
export const WEAR_COMPOSE_VERSION = '1.7.2'

/** The androidx.compose.ui version Compose for Wear OS 1.7.2 resolves; the UI test libraries follow it. */
export const COMPOSE_UI_VERSION = '1.10.0'

/**
 * The lowest API level the modules compile against: the one the Compose for
 * Wear OS libraries ask for. The compile level is only what the code is
 * compiled with; the target level (wearos.targetSdkVersion) stays the app's
 * runtime behaviour, and a higher target raises the compile level with it.
 */
export const MIN_COMPILE_SDK = 37

/** The API level a project compiles against for a target level. */
export const compileSdkFor = (targetSdk: number): number => Math.max(MIN_COMPILE_SDK, targetSdk)

/**
 * The target API level of the watch app when wear.config.json sets none.
 * Google Play requires API 35 or higher for Wear OS apps
 * (developer.android.com/google/play/requirements/target-sdk); the default is
 * the current level, Android 16 (Wear OS 6), whose behaviour the shell
 * handles: the heart rate permission READ_HEART_RATE and an app kept visible
 * while the screen is dimmed.
 */
export const DEFAULT_TARGET_SDK: number = CONFIG_SPEC.wearos.fields.targetSdkVersion.default

/** The target API level of the watch app: wearos.targetSdkVersion, or the default. */
export const targetSdkFor = (config: WearConfig): number =>
  config.wearos?.targetSdkVersion ?? DEFAULT_TARGET_SDK

/**
 * The lowest target API level of the phone module: the one Google Play
 * requires for phone apps (developer.android.com/google/play/requirements/target-sdk),
 * which is above the Wear OS floor. A watch app that targets a lower level
 * does not lower the phone app's.
 */
export const PHONE_MIN_TARGET_SDK = 36

/**
 * From this target API level, on a device of this API level or higher, Wear
 * OS keeps an app visible and resumed while the screen is dimmed, whether it
 * observes ambient mode or not (developer.android.com/training/wearables/always-on).
 * MainActivity then observes ambient mode with display.alwaysOn off as well
 * (wearObservesAmbient in WearPolicy.kt), and the manifest declares the
 * permission the observer needs.
 */
export const AMBIENT_VISIBLE_SDK = 36

/** What the descriptors' conditions read for this project. */
const whenContext = (ctx: PlatformContext): WhenContext => ({
  capabilities: resolveCapabilities(ctx.config, ctx.plugins),
  config: ctx.config,
  plugins: ctx.plugins,
  targetSdk: targetSdkFor(ctx.config),
})

type PermissionSpec = NonNullable<WearosContribution['permissions']>[number]

/**
 * The manifest entries of the health plugin for a target API level, from its
 * descriptor: BODY_SENSORS up to API 35 and READ_HEART_RATE from API 36,
 * ACTIVITY_RECOGNITION for steps and energy, and the foreground service
 * permissions a workout needs.
 */
export const healthManifestPermissions = (
  health: Pick<ResolvedPlugin, 'descriptor'>,
  targetSdk: number,
): { name: string; maxSdkVersion?: number }[] =>
  (health.descriptor.wearos?.permissions ?? [])
    .filter(permission =>
      holds(permission.when, {
        capabilities: { ...DEFAULT_CAPABILITIES, health: true },
        config: { appId: '', appName: '', appDir: '' },
        plugins: [],
        targetSdk,
      }),
    )
    .map(({ name, maxSdkVersion }) => ({
      name,
      ...(maxSdkVersion === undefined ? {} : { maxSdkVersion }),
    }))

/** An XML comment of one or more lines, the later ones aligned under the first. */
const xmlComment = (indent: string, text: string): string =>
  `${indent}<!-- ${text.split('\n').join(`\n${indent}     `)} -->\n`

/**
 * The permission an activity that observes ambient mode declares
 * (developer.android.com/reference/kotlin/androidx/wear/ambient/package-summary).
 */
const ALWAYS_ON_PERMISSION: PermissionSpec = {
  name: 'android.permission.WAKE_LOCK',
  comment: 'Always-on display (display.alwaysOn): the activity observes ambient mode.',
}

/** The same permission for an app that Wear OS 6 keeps visible while dimmed (target API 36 or higher). */
const AMBIENT_VISIBLE_PERMISSION: PermissionSpec = {
  name: 'android.permission.WAKE_LOCK',
  comment:
    'The activity observes ambient mode: from Wear OS 6, an app that targets API 36\nor higher stays visible while the screen is dimmed.',
}

/** The permission of ambient mode, when the activity may observe it: with display.alwaysOn, or from target API 36. */
const ambientPermissions = (context: WhenContext): PermissionSpec[] => {
  if (alwaysOnFor(context.config, 'wearos')) return [ALWAYS_ON_PERMISSION]
  if (context.targetSdk !== undefined && context.targetSdk >= AMBIENT_VISIBLE_SDK) {
    return [AMBIENT_VISIBLE_PERMISSION]
  }
  return []
}

/** The shell's permissions, then ambient mode's, then the enabled plugins', each name once. */
const permissionLines = (context: WhenContext): string => {
  const written = new Set<string>()
  return [
    ...(SHELL_DESCRIPTOR.wearos.permissions as readonly PermissionSpec[]),
    ...ambientPermissions(context),
    ...entries('wearosPermissions', context, descriptor => descriptor.wearos?.permissions),
  ]
    .filter(permission => {
      if (written.has(permission.name)) return false
      written.add(permission.name)
      return true
    })
    .map(
      ({ name, maxSdkVersion, comment }) =>
        `${comment === undefined ? '' : xmlComment('  ', comment)}  <uses-permission android:name="${name}"${maxSdkVersion === undefined ? '' : ` android:maxSdkVersion="${maxSdkVersion}"`} />\n`,
    )
    .join('')
}

type FeatureSpec = NonNullable<WearosContribution['features']>[number]

/** The shell's features, then the enabled plugins'; `required` is written only when false. */
const featureLines = (context: WhenContext): string =>
  [
    ...(SHELL_DESCRIPTOR.wearos.features as readonly FeatureSpec[]),
    ...entries('wearosFeatures', context, descriptor => descriptor.wearos?.features),
  ]
    .map(
      ({ name, required }) =>
        `  <uses-feature android:name="${name}"${required ? '' : ' android:required="false"'} />\n`,
    )
    .join('')

/** Package visibility: one `<queries>` element per intent an enabled plugin looks for. */
const queriesXml = (context: WhenContext): string => {
  const queries = entries('wearosQueries', context, descriptor => descriptor.wearos?.queries)
  return queries.length === 0
    ? ''
    : `\n${queries
        .map(
          ({ intentAction, comment }) =>
            `${comment === undefined ? '' : xmlComment('  ', comment)}  <queries>\n    <intent>\n      <action android:name="${intentAction}" />\n    </intent>\n  </queries>\n`,
        )
        .join('')}`
}

/** A service or receiver of a plugin, preceded by an empty line and its comment. */
const componentXml = (
  component: ComponentSpec,
  config: WearConfig,
  plugin: ResolvedPlugin,
): string => {
  const children = [
    ...(component.intentFilters ?? []).map(
      filter =>
        `      <intent-filter>\n${filter.actions
          .map(action => `        <action android:name="${action}" />\n`)
          .join('')}${
          filter.data === undefined
            ? ''
            : `        <data android:scheme="${filter.data.scheme}"${filter.data.host === undefined ? '' : ` android:host="${filter.data.host}"`}${filter.data.pathPrefix === undefined ? '' : ` android:pathPrefix="${filter.data.pathPrefix}"`} />\n`
        }      </intent-filter>\n`,
    ),
    ...(component.properties ?? []).map(
      property =>
        `      <property\n          android:name="${property.name}"\n          android:value="${xmlAttr(typeof property.value === 'string' ? property.value : configText(config, property.value, plugin))}" />\n`,
    ),
  ]
  return `\n${component.comment === undefined ? '' : xmlComment('    ', component.comment)}    <${component.kind}\n        android:name="${component.name}"\n        android:exported="${component.exported}"${
    component.foregroundServiceType === undefined
      ? ''
      : `\n        android:foregroundServiceType="${component.foregroundServiceType}"`
  }${children.length === 0 ? ' />\n' : `>\n${children.join('')}    </${component.kind}>\n`}`
}

/**
 * One intent filter per scheme of `links.schemes`, for links of the form
 * `<scheme>://open/<route>?…`: VIEW with DEFAULT (an implicit intent) and
 * BROWSABLE (a link in a browser), as developer.android.com/training/app-links/deep-linking
 * shows. Android matches the scheme case-sensitively, so the schemes are
 * lower case (developer.android.com/guide/topics/manifest/data-element).
 * The filter is not a boundary: WearLinks checks the URL again.
 */
const linkFilters = (schemes: readonly string[]): string =>
  schemes.length === 0
    ? ''
    : `      <!-- Links of the app's schemes (wear.config.json links.schemes). -->\n${schemes
        .map(
          scheme => `      <intent-filter>
        <action android:name="android.intent.action.VIEW" />
        <category android:name="android.intent.category.DEFAULT" />
        <category android:name="android.intent.category.BROWSABLE" />
        <data android:scheme="${scheme}" android:host="${LINK_HOST}" />
      </intent-filter>
`,
        )
        .join('')}`

const androidManifest = (context: WhenContext, appName: string): string => {
  // The texts and settings the enabled plugins need, such as the session's
  // subtype text, which Google Play reviews.
  requireConfigKeys(context, 'wearos')
  return `<?xml version="1.0" encoding="utf-8"?>
<manifest xmlns:android="http://schemas.android.com/apk/res/android">

${permissionLines(context)}${featureLines(context)}${queriesXml(context)}

  <application
      android:label="${xmlAttr(appName)}"
      android:icon="@mipmap/ic_launcher"
      android:roundIcon="@mipmap/ic_launcher_round"
      android:supportsRtl="true"
${hasWearosFeature(context, 'backupExclusion') ? `      android:dataExtractionRules="@xml/${EXTRACTION_RULES}"\n      android:fullBackupContent="@xml/${BACKUP_RULES}"\n` : ''}      android:usesCleartextTraffic="\${usesCleartextTraffic}"
      android:theme="@style/Theme.App">

    <!-- Watch apps must declare standalone for the Play Store
         (developer.android.com/training/wearables/packaging). -->
    <meta-data android:name="com.google.android.wearable.standalone" android:value="true" />

    <!-- The UI is Compose only, which recomposes with the new configuration, so
         these changes do not recreate the activity: the script engine lives as
         long as the activity (developer.android.com/guide/topics/resources/runtime-changes).
         Single top: a start while the activity is at the top of its task (a
         tile, whose intent carries no flags, or the launcher) reaches it in
         onNewIntent instead of making a second activity with a second engine
         (developer.android.com/guide/topics/manifest/activity-element). -->
    <activity
        android:name="${ACTIVITY_CLASS}"
        android:exported="true"
        android:launchMode="singleTop"
        android:configChanges="${ACTIVITY_CONFIG_CHANGES}"
        android:theme="@style/Theme.App.Starting">
      <intent-filter>
        <action android:name="android.intent.action.MAIN" />
        <category android:name="android.intent.category.LAUNCHER" />
      </intent-filter>
${linkFilters(linkSchemes(context.config))}    </activity>
${contributions('wearosComponents', context, descriptor => descriptor.wearos?.components)
  .map(({ entry, plugin }) => componentXml(entry, context.config, plugin))
  .join('')}  </application>
</manifest>
`
}

/** One dependency line with its comment. */
const dependencyLines = ({ notation, platform, comment }: GradleDependency): string =>
  `${
    comment === undefined
      ? ''
      : comment
          .split('\n')
          .map(line => `  // ${line}\n`)
          .join('')
  }  implementation ${platform ? `platform('${notation}')` : `'${notation}'`}\n`

/**
 * The enabled plugins' dependencies, one block per capability followed by an
 * empty line. A line two plugins declare is written by each (Fragment).
 */
const pluginDependencies = (context: WhenContext): string => {
  const blocks: { group: string; text: string }[] = []
  for (const found of contributions(
    'gradleDependencies',
    context,
    descriptor => descriptor.wearos?.dependencies,
  )) {
    const last = blocks[blocks.length - 1]
    if (last?.group === found.group) {
      last.text += dependencyLines(found.entry)
    } else {
      blocks.push({ group: found.group, text: dependencyLines(found.entry) })
    }
  }
  return blocks.map(block => `${block.text}\n`).join('')
}

/** The Maven repositories the enabled plugins declare, each once, after the shell's two. */
const pluginRepositories = (context: WhenContext): string =>
  [
    ...new Set(
      entries('gradleRepositories', context, descriptor => descriptor.wearos?.repositories).map(
        repository => repository.url,
      ),
    ),
  ]
    .map(url => `    maven { url '${url}' }\n`)
    .join('')

/**
 * Gradle version: at least the 9.6.0 that ANDROID_GRADLE_PLUGIN_VERSION needs,
 * and at most the 9.8.1 that KOTLIN_VERSION supports.
 */
const GRADLE_VERSION = '9.8.1'

/**
 * SHA-256 of gradle-9.8.1-bin.zip as gradle.org publishes it
 * (services.gradle.org/distributions/gradle-9.8.1-bin.zip.sha256). The wrapper
 * refuses a downloaded distribution with another checksum
 * (docs.gradle.org/current/userguide/gradle_wrapper.html). Changes with GRADLE_VERSION.
 */
const GRADLE_DISTRIBUTION_SHA256 =
  'dce76f55f8e251a3a1f130eb120f30b3d271de2b76c9b0729d316b5a1b6dc01f'

const GRADLE_WRAPPER_PROPERTIES = `distributionBase=GRADLE_USER_HOME
distributionPath=wrapper/dists
distributionUrl=https\\://services.gradle.org/distributions/gradle-${GRADLE_VERSION}-bin.zip
distributionSha256Sum=${GRADLE_DISTRIBUTION_SHA256}
zipStoreBase=GRADLE_USER_HOME
zipStorePath=wrapper/dists
`

const iconBackgroundXml = readNativeFile('wearos/res/values/ic_launcher_background.xml')

const adaptiveIconXml = readNativeFile('wearos/res/mipmap-anydpi-v26/ic_launcher.xml')

/**
 * Splash image: the launcher icon at 48dp, centered
 * (developer.android.com/training/wearables/apps/splash-screen).
 */
const splashScreenXml = readNativeFile('wearos/res/drawable/splash_screen.xml')

/**
 * Splash theme: the app icon on black, then the regular app theme
 * (developer.android.com/training/wearables/apps/splash-screen).
 */
const themesXml = readNativeFile('wearos/res/values/themes.xml')

/**
 * The arguments that make the system Gradle create the wrapper scripts and
 * JAR at the pinned version. The checksum comes from the constant, never from
 * the properties file on disk; the wrapper task refuses to run without it
 * while the properties file carries one.
 */
export const GRADLE_WRAPPER_ARGS = [
  'wrapper',
  '--gradle-version',
  GRADLE_VERSION,
  '--gradle-distribution-sha256-sum',
  GRADLE_DISTRIBUTION_SHA256,
]

/**
 * The steps that run `args` with the project's Gradle wrapper. A project
 * without the wrapper script first gets it from the system Gradle
 * (docs.gradle.org/current/userguide/gradle_wrapper.html), so every build runs
 * the pinned Gradle. On Windows the wrapper is gradlew.bat, which the CLI
 * starts through cmd.exe with checked arguments (exec.ts).
 */
/**
 * A QuickJS project builds with the prebuilt libraries of the CLI: the build
 * stops when one under jniLibs is missing or is not the one provenance.json
 * records. `wear sync` restores them.
 */
const requireEngineLibraries = (ctx: PlatformContext): void => {
  if (wearosEngine(ctx.config) !== 'quickjs') return
  const problems = engineLibraryProblems(ctx.platformDir)
  if (problems.length > 0) {
    throw new Error(
      `The QuickJS engine of this project is not the one that ships with the CLI:\n  ${problems.join('\n  ')}\nRun "wear sync wearos" to write the libraries again.`,
    )
  }
}

export const gradleSteps = (
  ctx: PlatformContext,
  args: string[],
  host: NodeJS.Platform = process.platform,
): CommandSpec[] => {
  requireEngineLibraries(ctx)
  const wrapper = host === 'win32' ? 'gradlew.bat' : 'gradlew'
  const build: CommandSpec = { command: `./${wrapper}`, args }
  return fs.existsSync(path.join(ctx.platformDir, wrapper))
    ? [build]
    : [{ command: 'gradle', args: GRADLE_WRAPPER_ARGS }, build]
}

/** Keys of `keystore.properties`, as in the signing setup at developer.android.com/studio/publish/app-signing. */
export const KEYSTORE_KEYS = ['storePassword', 'keyPassword', 'keyAlias', 'storeFile'] as const

export const KEYSTORE_PROPERTIES = 'keystore.properties'

/** The signed bundle `bundleRelease` writes (developer.android.com/build/building-cmdline). */
export const RELEASE_BUNDLE = 'app/build/outputs/bundle/release/app-release.aab'

/** The phone app's signed bundle, built next to the watch's when the PhoneLink capability is on. */
export const PHONE_RELEASE_BUNDLE = 'phone/build/outputs/bundle/release/phone-release.aab'

/** The debug APK of the watch module, as `wear run` installs it. */
export const APP_DEBUG_APK = 'app/build/outputs/apk/debug/app-debug.apk'

/** The debug APK of the phone module, installed on a connected phone by `wear run`. */
export const PHONE_DEBUG_APK = 'phone/build/outputs/apk/debug/phone-debug.apk'

/** Keys with a value in a Java properties file; only names are ever reported. */
const propertyKeys = (text: string): Set<string> => {
  const keys = new Set<string>()
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim()
    if (line === '' || line.startsWith('#') || line.startsWith('!')) {
      continue
    }
    const match = /^([^=:\s]+)\s*[=:]\s*(.*)$/.exec(line)
    if (match && match[2].trim() !== '') {
      keys.add(match[1])
    }
  }
  return keys
}

const keystoreHelp = (): string =>
  'Create an upload key once, keep it outside source control, and describe it in ' +
  `platforms/wearos/${KEYSTORE_PROPERTIES}:\n\n` +
  '  keytool -genkey -v -keystore my-release-key.jks -keyalg RSA -keysize 2048 -validity 10000 -alias my-alias\n\n' +
  `  ${KEYSTORE_PROPERTIES}:\n` +
  '    storePassword=<keystore password>\n' +
  '    keyPassword=<key password>\n' +
  '    keyAlias=my-alias\n' +
  '    storeFile=<path to my-release-key.jks, absolute or relative to platforms/wearos>\n\n' +
  'Google Play signs the apps it distributes with its own key (Play App Signing); this one is the upload key. ' +
  'See https://developer.android.com/studio/publish/app-signing'

/**
 * Fail before Gradle when the release signing settings are absent or
 * incomplete. The CLI never creates the keystore or the file and never
 * prints a value from it.
 */
const requireKeystoreProperties = (ctx: PlatformContext): void => {
  const file = path.join(ctx.platformDir, KEYSTORE_PROPERTIES)
  if (!fs.existsSync(file)) {
    throw new Error(
      `A release build is signed, and platforms/wearos/${KEYSTORE_PROPERTIES} was not found.\n${keystoreHelp()}`,
    )
  }
  const present = propertyKeys(fs.readFileSync(file, 'utf8'))
  const missing = KEYSTORE_KEYS.filter(key => !present.has(key))
  if (missing.length > 0) {
    throw new Error(
      `platforms/wearos/${KEYSTORE_PROPERTIES} has no value for: ${missing.join(', ')}.\n${keystoreHelp()}`,
    )
  }
}

/**
 * The release signing setup both Gradle modules share: the same key signs the
 * watch app and the phone app, so the Data Layer links them.
 */
const SIGNING_PREAMBLE = `// Release signing comes from keystore.properties next to settings.gradle,
// which stays out of source control (developer.android.com/studio/publish/app-signing).
// Without a complete file the project still configures and debug builds work.
def keystorePropertiesFile = rootProject.file('${KEYSTORE_PROPERTIES}')
def keystoreProperties = new Properties()
if (keystorePropertiesFile.exists()) {
  keystorePropertiesFile.withInputStream { keystoreProperties.load(it) }
}
def hasReleaseSigning = keystorePropertiesFile.exists() &&
    [${KEYSTORE_KEYS.map(k => `'${k}'`).join(', ')}].every { keystoreProperties[it] }`

const SIGNING_CONFIGS = `  signingConfigs {
    if (hasReleaseSigning) {
      release {
        storeFile = rootProject.file(keystoreProperties['storeFile'])
        storePassword = keystoreProperties['storePassword']
        keyAlias = keystoreProperties['keyAlias']
        keyPassword = keystoreProperties['keyPassword']
      }
    }
  }`

/** A configured path: `~` or `~/…` from the home folder, anything else from the project. */
export const resolveConfigPath = (
  projectDir: string,
  configured: string,
  home: string = os.homedir(),
): string =>
  path.resolve(
    projectDir,
    configured === '~'
      ? home
      : configured.startsWith('~/')
        ? path.join(home, configured.slice(2))
        : configured,
  )

/**
 * The google-services.json the config names, checked to belong to this
 * application id. Never prints its contents (they carry an API key).
 */
const googleServicesContent = (ctx: PlatformContext): string => {
  const applicationId = applicationIdFor(ctx)
  const configured = ctx.config.wearos?.googleServicesFile
  if (configured === undefined) {
    throw new ConfigError(
      'capabilities.push needs wearos.googleServicesFile: download google-services.json from the Firebase console ' +
        `for the Android app with application id "${applicationId}" and set "wearos": { "googleServicesFile": "<path>" } in wear.config.json.`,
    )
  }
  const file = resolveConfigPath(ctx.projectDir, configured)
  let text: string
  try {
    text = fs.readFileSync(file, 'utf8')
  } catch {
    throw new ConfigError(`wearos.googleServicesFile "${configured}" cannot be read (${file}).`)
  }
  let packages: string[]
  try {
    const clients = (JSON.parse(text) as { client?: unknown }).client
    packages = (Array.isArray(clients) ? clients : []).flatMap(client => {
      const name = (
        client as { client_info?: { android_client_info?: { package_name?: unknown } } }
      )?.client_info?.android_client_info?.package_name
      return typeof name === 'string' ? [name] : []
    })
  } catch {
    throw new ConfigError(
      `wearos.googleServicesFile "${configured}" is not a google-services.json: it is not valid JSON.`,
    )
  }
  if (!packages.includes(applicationId)) {
    throw new ConfigError(
      `wearos.googleServicesFile "${configured}" has no Android app for application id "${applicationId}" ` +
        `(it lists: ${packages.length > 0 ? packages.join(', ') : 'none'}). ` +
        'Download the google-services.json of that app from the Firebase console.',
    )
  }
  return text
}

/**
 * The engine of a Rhino project: pure-JVM Rhino, no NDK, one dependency
 * line. 1.7.15.1 is the patch release of the 1.7.15 line that fixes
 * GHSA-3w8q-xq97-5j7x (slow number formatting).
 */
const RHINO_DEPENDENCY = `  // JS engine: pure-JVM Rhino, no NDK. The runtime reaches it through
  // WearScriptEngine (WearEngine.kt); wearos.engine "quickjs" replaces it.
  // 1.7.15.1 is the patch release of the 1.7.15 line that fixes
  // GHSA-3w8q-xq97-5j7x (slow number formatting):
  // github.com/mozilla/rhino/security/advisories/GHSA-3w8q-xq97-5j7x
  implementation 'org.mozilla:rhino:1.7.15.1'
`

const appBuildGradle = (ctx: PlatformContext): string => {
  const context = whenContext(ctx)
  const quickjs = wearosEngine(ctx.config) === 'quickjs'
  const applicationId = applicationIdFor(ctx)
  const minSdk = ctx.config.wearos?.minSdkVersion ?? 30
  const targetSdk = targetSdkFor(ctx.config)
  const versionCode = ctx.config.build ?? 1
  const versionName = ctx.config.version ?? '1.0.0'
  return `plugins {
  id 'com.android.application'
  id 'org.jetbrains.kotlin.plugin.compose'
${hasWearosFeature(context, 'googleServices') ? "  id 'com.google.gms.google-services'\n" : ''}}

${SIGNING_PREAMBLE}

android {
  // The package of the generated R class, which the plugin sources import as
  // wearjs.app.R; the application id below is the app's identity.
  namespace = '${APP_PACKAGE}'
  compileSdk = ${compileSdkFor(targetSdk)}
${quickjs ? quickjsGradleAndroid : ''}
  defaultConfig {
    applicationId = '${applicationId}'
    minSdk = ${minSdk}
    targetSdk = ${targetSdk}
    versionCode = ${versionCode}
    versionName = '${versionName}'
    testInstrumentationRunner = 'androidx.test.runner.AndroidJUnitRunner'
${quickjs ? quickjsGradleDefaultConfig() : ''}  }

${SIGNING_CONFIGS}

  buildTypes {
    // Cleartext HTTP is for a local development server only.
    debug {
      manifestPlaceholders = [usesCleartextTraffic: 'true']
    }
    release {
      manifestPlaceholders = [usesCleartextTraffic: 'false']
      // R8 shrinks the code and the resources (developer.android.com/build/shrink-code).
      // The keep rules of the ${quickjs ? 'QuickJS' : 'Rhino'} engine are in proguard-rules.pro.
      minifyEnabled = true
      shrinkResources = true
      proguardFiles getDefaultProguardFile('proguard-android-optimize.txt'), 'proguard-rules.pro'
      if (hasReleaseSigning) {
        signingConfig = signingConfigs.release
      }
    }
    // The measure variant (wear build wearos --measure): the release build with
    // the recorder, signed with the debug key so it installs without the
    // release keystore. It is not a store artifact and is not debuggable, and it
    // is shrunk with the rules of the release build, so it measures what ships.
    measure {
      initWith release
      matchingFallbacks = ['release']
      debuggable = false
      manifestPlaceholders = [usesCleartextTraffic: 'false']
      signingConfig = signingConfigs.debug
    }
  }

  buildFeatures {
    compose = true
  }
  compileOptions {
    // Kotlin compiles for the JVM version of targetCompatibility as well.
    sourceCompatibility = JavaVersion.VERSION_17
    targetCompatibility = JavaVersion.VERSION_17
  }
}
${quickjs ? quickjsGradleVerify : ''}
dependencies {
  implementation 'androidx.activity:activity-compose:1.9.3'
  // Splash screen showing the app icon on black (Wear OS quality WO-V15):
  // developer.android.com/training/wearables/apps/splash-screen
  implementation 'androidx.core:core-splashscreen:1.2.0'
  // Compose for Wear OS, Material 3: developer.android.com/jetpack/androidx/releases/wear-compose
  implementation 'androidx.wear.compose:compose-material3:${WEAR_COMPOSE_VERSION}'
  implementation 'androidx.wear.compose:compose-foundation:${WEAR_COMPOSE_VERSION}'
  // AmbientLifecycleObserver, which tells the activity when the screen dims
  // and comes back on (display.alwaysOn, and target API 36 on Wear OS 6):
  // developer.android.com/reference/androidx/wear/ambient/AmbientLifecycleObserver
  implementation 'androidx.wear:wear:1.4.0'
  // RemoteInputIntentHelper, which opens the system's remote input for the
  // input node: developer.android.com/jetpack/androidx/releases/wear
  implementation 'androidx.wear:wear-input:1.2.0'
  // The glyphs of icon nodes. compose-material3 ${WEAR_COMPOSE_VERSION} pulls this artifact
  // (1.7.8) as a runtime-only dependency, so its Icons.* references do not
  // compile without this line. The core set only (about 0.8 MB as an aar
  // before the release build shrinks it); never the extended set:
  // developer.android.com/jetpack/androidx/releases/compose-material
  implementation 'androidx.compose.material:material-icons-core:1.7.8'
${quickjs ? '' : RHINO_DEPENDENCY}
${pluginDependencies(context)}  // Local JVM tests for the render-tree parser (no emulator needed).
  // org.json overrides the android.jar stub so JSONObject works off-device.
  testImplementation 'junit:junit:4.13.2'
  testImplementation 'org.json:json:20240303'

  // On-device interaction test (gradle connectedDebugAndroidTest): drives a
  // real tap through Compose → bridge → the engine → JS and back. Espresso
  // before 3.7.0 reaches InputManager.getInstance by reflection, which
  // Android 17 no longer has; ui-test-junit4 brings an older one:
  // developer.android.com/jetpack/androidx/releases/test
  androidTestImplementation 'androidx.test.ext:junit:1.3.0'
  androidTestImplementation 'androidx.test:runner:1.7.0'
  androidTestImplementation 'androidx.test.espresso:espresso-core:3.7.0'
  androidTestImplementation 'androidx.compose.ui:ui-test-junit4:${COMPOSE_UI_VERSION}'
  debugImplementation 'androidx.compose.ui:ui-test-manifest:${COMPOSE_UI_VERSION}'
}

${releaseBundleCheckGradle}
${appIncludesGradle}`
}

/**
 * Fails a release build of the app module whose bundled script is a
 * development bundle. The check is a task whose output is a (generated,
 * empty) assets folder of the release variant, so it runs before the assets
 * are merged (developer.android.com/build/extend-agp: inputs are wired
 * through the Variant API, not through AGP's task names).
 */
const releaseBundleCheckGradle = `// A release build must not ship a development bundle (one written by "wear sync --dev").
abstract class WearReleaseBundleCheck extends DefaultTask {
  @InputFiles
  abstract ConfigurableFileCollection getBundle()

  @OutputDirectory
  abstract DirectoryProperty getOutputDir()

  @TaskAction
  void check() {
    def file = bundle.singleFile
    if (!file.exists()) {
      throw new GradleException('app/src/main/assets/app/app.js is missing. Run "wear sync wearos" or "wear build wearos --release" first.')
    }
    def head = new byte[${DEV_BUNDLE_MARKER.length}]
    def read = file.withInputStream { it.read(head) }
    if (read == head.length && new String(head, 'UTF-8') == '${DEV_BUNDLE_MARKER}') {
      throw new GradleException('${devBundleMessage('app/src/main/assets/app/app.js', 'wearos')}')
    }
  }
}

def wearReleaseBundleCheck = tasks.register('wearReleaseBundleCheck', WearReleaseBundleCheck) {
  bundle.from(layout.projectDirectory.file('src/main/assets/app/app.js'))
  outputDir = layout.buildDirectory.dir('generated/wear/releaseBundleCheck')
}

androidComponents {
  onVariants(selector().withBuildType('release')) { variant ->
    variant.sources.assets?.addGeneratedSourceDirectory(wearReleaseBundleCheck) { it.outputDir }
  }
  // The measure variant measures the production bundle, so the same check applies.
  onVariants(selector().withBuildType('measure')) { variant ->
    variant.sources.assets?.addGeneratedSourceDirectory(wearReleaseBundleCheck) { it.outputDir }
  }
}
`

/** File names of the app-owned Gradle script and manifest, in platforms/wearos/app. */
export const APP_GRADLE = 'app.gradle'
export const APP_MANIFEST = 'app-manifest.xml'

/**
 * The app's own additions, in files the CLI never writes: a Gradle script
 * applied after this one, and a manifest added to every variant with
 * ManifestFiles.addStaticManifestFile (AGP 8.3.1 and later), which the
 * manifest merger gives the highest priority.
 */
const appIncludesGradle = `// App-owned additions ("wear sync" never writes these files): a Gradle script
// applied here, and a manifest merged into every variant with the highest priority.
if (file('${APP_GRADLE}').exists()) {
  apply from: '${APP_GRADLE}'
}
androidComponents {
  onVariants(selector().all()) { variant ->
    if (file('${APP_MANIFEST}').exists()) {
      variant.sources.manifests.addStaticManifestFile('${APP_MANIFEST}')
    }
  }
}
`

/**
 * Version code of the phone app. Play needs a watch APK's version code to be
 * unique across form factors, so the phone's starts at a base far above the
 * watch's build number and both can grow without meeting.
 */
export const phoneVersionCode = (build: number): number => PHONE_VERSION_CODE_BASE + build

const phoneBuildGradle = (ctx: PlatformContext, plugin: ResolvedPlugin): string => {
  const applicationId = applicationIdFor(ctx)
  const targetSdk = Math.max(PHONE_MIN_TARGET_SDK, targetSdkFor(ctx.config))
  const versionName = ctx.config.version ?? '1.0.0'
  return `plugins {
  id 'com.android.application'
  id 'org.jetbrains.kotlin.plugin.compose'
}

${SIGNING_PREAMBLE}

android {
  // The application id is the watch app's: Play serves both under one
  // listing, and the Data Layer links the two apps by it.
  namespace = '${applicationId}.phone'
  compileSdk = ${compileSdkFor(targetSdk)}

  defaultConfig {
    applicationId = '${applicationId}'
    minSdk = 26
    targetSdk = ${targetSdk}
    // Distinct from the watch app's version code (Play requires it to be
    // unique across form factors): the build number above a fixed base.
    versionCode = ${phoneVersionCode(ctx.config.build ?? 1)}
    versionName = '${versionName}'
  }

${SIGNING_CONFIGS}

  buildTypes {
    release {
      minifyEnabled = false
      if (hasReleaseSigning) {
        signingConfig = signingConfigs.release
      }
    }
  }

  buildFeatures {
    compose = true
  }
  compileOptions {
    // Kotlin compiles for the JVM version of targetCompatibility as well.
    sourceCompatibility = JavaVersion.VERSION_17
    targetCompatibility = JavaVersion.VERSION_17
  }
}

dependencies {
  implementation platform('androidx.compose:compose-bom:${PHONE_COMPOSE_BOM}')
  implementation 'androidx.activity:activity-compose:1.9.3'
  implementation 'androidx.compose.material3:material3'
  implementation 'com.google.android.gms:play-services-wearable:${wearableVersion(plugin)}'
  // See the watch module: play-services-base brings an old Fragment.
  implementation 'androidx.fragment:fragment:${FRAGMENT_VERSION}'

  // Local JVM tests of the codec (org.json overrides the android.jar stub).
  testImplementation 'junit:junit:4.13.2'
  testImplementation 'org.json:json:20240303'
}
`
}

/**
 * Every file of the phone module, which is generated only with the PhoneLink
 * capability; its codec and the codec's tests are the plugin's.
 */
const phoneModuleFiles = (
  ctx: PlatformContext,
  icon: ReturnType<typeof resolveIcon>,
  plugin: ResolvedPlugin,
): GeneratedFile[] => {
  const packagePath = PHONE_PACKAGE.replace(/\./g, '/')
  const sourceDir = `phone/src/main/java/${packagePath}`
  const testDir = `phone/src/test/java/${packagePath}`
  // The codec keeps the watch's package; the phone sources import it.
  const codecPath = SHELL_PACKAGE.replace(/\./g, '/')
  const resDir = 'phone/src/main/res'
  return [
    { path: 'phone/build.gradle', content: phoneBuildGradle(ctx, plugin) },
    {
      path: 'phone/src/main/AndroidManifest.xml',
      content: phoneManifestXml(xmlAttr(ctx.config.appName)),
    },
    {
      path: `phone/src/main/java/${codecPath}/WearPhoneLinkCodec.kt`,
      content: wearPhoneLinkCodecKt(plugin),
    },
    { path: `${sourceDir}/WearPhoneLink.kt`, content: phoneWearPhoneLinkKt(plugin) },
    { path: `${sourceDir}/WearPhoneLinkRules.kt`, content: phoneRulesKt(plugin) },
    // The launcher screen is the app's own: generated once, never overwritten.
    { path: `${sourceDir}/MainActivity.kt`, content: phoneMainActivityKt(), scaffold: true },
    {
      path: `phone/src/test/java/${codecPath}/WearPhoneLinkCodecTest.kt`,
      content: wearPhoneLinkCodecTestKt(plugin),
    },
    { path: `${testDir}/WearPhoneLinkRulesTest.kt`, content: phoneRulesTestKt(plugin) },
    { path: `${resDir}/values/wear.xml`, content: phoneWearXml(plugin) },
    { path: `${resDir}/raw/keep.xml`, content: keepXml(plugin) },
    { path: `${resDir}/values/themes.xml`, content: phoneThemesXml },
    // The launcher icon is the watch app's.
    { path: `${resDir}/values/ic_launcher_background.xml`, content: iconBackgroundXml },
    { path: `${resDir}/mipmap-anydpi-v26/ic_launcher.xml`, content: adaptiveIconXml },
    { path: `${resDir}/mipmap-anydpi-v26/ic_launcher_round.xml`, content: adaptiveIconXml },
    {
      path: `${resDir}/drawable/ic_launcher_foreground.xml`,
      content: icon.configured ? bitmapForegroundInset : defaultForegroundVector,
    },
    ...(icon.configured
      ? [{ path: `${resDir}/drawable-nodpi/ic_launcher_art.png`, content: icon.png }]
      : []),
  ]
}

/** Whether an attached adb device is a phone: its build characteristics do not name a watch. */
const isPhoneDevice = async (deps: RunQueryDeps, serial: string): Promise<boolean> => {
  const result = await deps.capture('adb', [
    '-s',
    serial,
    'shell',
    'getprop',
    'ro.build.characteristics',
  ])
  const characteristics = result.stdout.trim()
  return result.code === 0 && characteristics !== '' && !characteristics.includes('watch')
}

/** Printed after a run with the PhoneLink capability when no phone is attached. */
export const NO_PHONE_NOTE =
  'The phone app was not installed: no Android phone is connected. ' +
  'Connect a phone with USB debugging on, run "gradle :phone:assembleDebug" in platforms/wearos, ' +
  `then "adb -s <phone serial> install -r ${PHONE_DEBUG_APK}" ("adb devices -l" lists the serial).`

/**
 * With the PhoneLink capability, installing the phone app is part of a run:
 * on each attached phone, or a note on the last step saying how to when there
 * is none.
 */
const withPhoneSteps = (plan: CommandSpec[], phones: AdbDevice[]): CommandSpec[] =>
  phones.length > 0
    ? [
        ...plan,
        ...phones.map(phone => ({
          command: 'adb',
          args: ['-s', phone.serial, 'install', '-r', PHONE_DEBUG_APK],
        })),
      ]
    : plan.map((spec, index) =>
        index === plan.length - 1 ? { ...spec, note: NO_PHONE_NOTE } : spec,
      )

/**
 * The files of each Wear OS host feature, for the plugin that asks for it;
 * backupExclusion has none of its own.
 */
const hostFeatureFiles = (
  ctx: PlatformContext,
  icon: ReturnType<typeof resolveIcon>,
): Record<
  'phoneModule' | 'googleServices' | 'backupExclusion',
  (plugin: ResolvedPlugin) => GeneratedFile[]
> => ({
  // The phone module, the other end of the phone link's wire format.
  phoneModule: plugin => phoneModuleFiles(ctx, icon, plugin),
  // The Firebase client configuration, copied from wearos.googleServicesFile.
  googleServices: () => [{ path: GOOGLE_SERVICES_TARGET, content: googleServicesContent(ctx) }],
  backupExclusion: () => [],
})

/**
 * The enabled plugins' sources (`app/src/main/java/wearjs/shell/`), tests
 * (`app/src/test/java/wearjs/shell/`) and resources (`app/src/main/res/`),
 * each capability's followed by the files of the host features it asks for,
 * in the order of the list's table (plugins/order.ts).
 */
const pluginFiles = (
  ctx: PlatformContext,
  icon: ReturnType<typeof resolveIcon>,
): GeneratedFile[] => {
  const context = whenContext(ctx)
  // A built-in plugin's sources are in the shell's package; another
  // plugin's are in the package each source declares.
  const copied =
    (root: string) =>
    (found: Contribution<NativeFile>): { group: string; files: GeneratedFile[] } => {
      const content = renderPluginFile(
        found.plugin,
        found.entry.from,
        pluginFlags(context.capabilities, found.plugin),
      )
      const packageName = found.plugin.firstParty
        ? SHELL_PACKAGE
        : (kotlinPackageOf(content) ?? SHELL_PACKAGE)
      return {
        group: found.group,
        files: [
          {
            path: `${root}/${packageName.replace(/\./g, '/')}/${path.posix.basename(found.entry.from)}`,
            content,
          },
        ],
      }
    }
  const hostFiles = hostFeatureFiles(ctx, icon)
  return inListOrder('wearosFiles', [
    ...contributions('wearosFiles', context, descriptor => descriptor.wearos?.sources).map(
      copied('app/src/main/java'),
    ),
    ...contributions('wearosFiles', context, descriptor => descriptor.wearos?.tests).map(
      copied('app/src/test/java'),
    ),
    ...contributions('wearosFiles', context, descriptor => descriptor.wearos?.resources).map(
      found => ({
        group: found.group,
        files: [
          {
            path: `app/src/main/res/${found.entry.to}`,
            content: readPluginFile(found.plugin, found.entry.from),
          },
        ],
      }),
    ),
    ...wearosHostFeatures(context).map(request => ({
      group: request.group,
      files: hostFiles[request.feature](request.plugin),
    })),
  ]).flatMap(item => item.files)
}

export const wearosPlatform: PlatformDefinition = {
  name: 'wearos',
  displayName: 'Google Wear OS',
  docsUrl: 'https://developer.android.com/training/wearables/get-started/creating',
  appAssetDir: 'app/src/main/assets/app',
  generate: ctx => {
    // A capability the configuration turns on needs its plugin package.
    requirePluginPackages(ctx.config, ctx.plugins, cliVersion())
    const context = whenContext(ctx)
    const rhino = wearosEngine(ctx.config) === 'rhino'
    const schemes = linkSchemes(ctx.config)
    const packagePath = SHELL_PACKAGE.replace(/\./g, '/')
    const sourceDir = `app/src/main/java/${packagePath}`
    const testDir = `app/src/test/java/${packagePath}`
    const androidTestDir = `app/src/androidTest/java/${packagePath}`
    const resDir = 'app/src/main/res'
    const icon = resolveIcon(ctx)
    // The fingerprint file comes last: it is computed from every file before it.
    return withShellFingerprint(
      'wearos',
      withGeneratedMarkers([
        {
          path: 'settings.gradle',
          content: `pluginManagement {
  repositories {
    google()
    mavenCentral()
    gradlePluginPortal()
  }
}
dependencyResolutionManagement {
  repositories {
    google()
    mavenCentral()
${pluginRepositories(context)}  }
}
rootProject.name = '${gradleProjectName(ctx.config.appName)}'
include ':app'
${hasWearosFeature(context, 'phoneModule') ? "include ':phone'\n" : ''}`,
        },
        {
          path: 'build.gradle',
          content: `plugins {
  id 'com.android.application' version '${ANDROID_GRADLE_PLUGIN_VERSION}' apply false
  id 'org.jetbrains.kotlin.plugin.compose' version '${KOTLIN_VERSION}' apply false
${hasWearosFeature(context, 'googleServices') ? `  id 'com.google.gms.google-services' version '${GOOGLE_SERVICES_PLUGIN_VERSION}' apply false\n` : ''}}
`,
        },
        // The heap the Android Studio project template gives the Gradle daemon;
        // the default 512 MB runs out while dexing the health libraries.
        {
          path: 'gradle.properties',
          content: 'org.gradle.jvmargs=-Xmx2048m -Dfile.encoding=UTF-8\nandroid.useAndroidX=true\n',
        },
        // The Gradle version is the one ANDROID_GRADLE_PLUGIN_VERSION and
        // KOTLIN_VERSION both support. The wrapper JAR and
        // scripts come from "gradle wrapper", which the first build runs
        // (gradleSteps; docs.gradle.org/current/userguide/gradle_wrapper.html).
        {
          // "gradle wrapper" rewrites it when it creates the wrapper scripts.
          path: 'gradle/wrapper/gradle-wrapper.properties',
          content: GRADLE_WRAPPER_PROPERTIES,
          toolRewrites: true,
        },
        { path: 'app/build.gradle', content: appBuildGradle(ctx) },
        { path: `${resDir}/values/themes.xml`, content: themesXml },
        { path: `${resDir}/drawable/splash_screen.xml`, content: splashScreenXml },
        { path: `${resDir}/values/ic_launcher_background.xml`, content: iconBackgroundXml },
        { path: `${resDir}/mipmap-anydpi-v26/ic_launcher.xml`, content: adaptiveIconXml },
        { path: `${resDir}/mipmap-anydpi-v26/ic_launcher_round.xml`, content: adaptiveIconXml },
        {
          path: `${resDir}/drawable/ic_launcher_foreground.xml`,
          content: icon.configured ? bitmapForegroundInset : defaultForegroundVector,
        },
        ...(icon.configured
          ? [{ path: `${resDir}/drawable-nodpi/ic_launcher_art.png`, content: icon.png }]
          : []),
        {
          path: 'app/src/main/AndroidManifest.xml',
          content: androidManifest(context, ctx.config.appName),
        },
        {
          path: `${sourceDir}/MainActivity.kt`,
          content: mainActivityKt(SHELL_PACKAGE),
        },
        {
          path: `${sourceDir}/WearRuntime.kt`,
          content: wearRuntimeKt(SHELL_PACKAGE),
        },
        { path: SHRINK_RULES_PATH, content: shrinkRules(wearosEngine(ctx.config)) },
        // The engine (wearos.engine): Rhino, or QuickJS with its native sources.
        {
          path: `${sourceDir}/WearEngine.kt`,
          content: rhino ? wearEngineKt() : wearQuickJsEngineKt(),
        },
        ...(rhino ? [] : quickjsNativeFiles()),
        // The smoke test of the project's own script: on the JVM for Rhino, on a device for QuickJS,
        // and the probe of the QuickJS limits on a device.
        ...(rhino
          ? []
          : [
              {
                path: `${androidTestDir}/WearBundleSmokeTest.kt`,
                content: wearQuickJsBundleSmokeTestKt(),
              },
              {
                path: `${androidTestDir}/WearEngineLimitsTest.kt`,
                content: wearQuickJsEngineLimitsTestKt(),
              },
            ]),
        { path: `${sourceDir}/WearBridgeTypes.kt`, content: wearBridgeTypesKt() },
        {
          path: `${sourceDir}/WearPlugins.kt`,
          content: wearPluginsKt(enabledPlugins(context)),
        },
        {
          path: `${sourceDir}/WearGenerated.kt`,
          content: wearGeneratedKt(
            shellConstants(context.capabilities, ctx.plugins, {
              allowedHosts: ctx.config.network?.allow ?? [],
              alwaysOn: alwaysOnFor(ctx.config, 'wearos'),
              config: ctx.config,
            }),
          ),
        },
        { path: `${sourceDir}/RenderModel.kt`, content: renderModelKt() },
        { path: `${sourceDir}/WearSnapshot.kt`, content: wearSnapshotKt() },
        {
          path: `${sourceDir}/WearOpen.kt`,
          content: wearOpenKt(SHELL_PACKAGE, schemes.length > 0),
        },
        // Links of the app's schemes (links.schemes), and their tests: only with schemes.
        ...(schemes.length > 0
          ? [
              { path: `${sourceDir}/WearLinks.kt`, content: wearLinksKt(schemes) },
              { path: `${testDir}/WearLinksTest.kt`, content: wearLinksTestKt() },
            ]
          : []),
        { path: `${sourceDir}/WearPolicy.kt`, content: wearPolicyKt() },
        { path: `${sourceDir}/RenderTreeScreen.kt`, content: renderTreeScreenKt() },
        { path: `${sourceDir}/WearIcons.kt`, content: renderWearIconsKt() },
        { path: `${sourceDir}/WearIconTable.kt`, content: wearIconTableKt(SHELL_PACKAGE) },
        { path: `${testDir}/RenderTreeParseTest.kt`, content: renderTreeParseTestKt() },
        { path: `${testDir}/RenderTreeCases.kt`, content: renderTreeCasesKt() },
        { path: `${testDir}/WearRoundEdgeTest.kt`, content: wearRoundEdgeTestKt() },
        { path: `${testDir}/WearScrollIndicatorTest.kt`, content: wearScrollIndicatorTestKt() },
        { path: `${testDir}/WearIconsTest.kt`, content: wearIconsTestKt() },
        { path: `${testDir}/WearSnapshotTest.kt`, content: wearSnapshotTestKt() },
        { path: `${testDir}/WearOpenTest.kt`, content: wearOpenTestKt() },
        { path: `${testDir}/WearDisplayTest.kt`, content: wearDisplayTestKt() },
        { path: `${testDir}/WearPolicyTest.kt`, content: wearPolicyTestKt() },
        // The tests that run the engine on the JVM: Rhino only.
        ...(rhino
          ? [
              { path: `${testDir}/WearEngineTest.kt`, content: wearEngineTestKt() },
              { path: `${testDir}/WearEngineCallTest.kt`, content: wearEngineCallTestKt() },
              { path: `${testDir}/WearBundleSmokeTest.kt`, content: wearBundleSmokeTestKt() },
            ]
          : []),
        // The enabled plugins' sources, tests and resources, and the files of the
        // host features they ask for; `wear sync` deletes them when a capability
        // is turned off again. The phone's MainActivity is the app's and stays.
        ...pluginFiles(ctx, icon),
        // The development channel is a source set: the debug variant has the
        // channel, the release variant a stand-in that does nothing.
        {
          path: devChannelPath('debug', packagePath),
          content: wearDevChannelDebugKt(SHELL_PACKAGE),
        },
        {
          path: devChannelPath('release', packagePath),
          content: wearDevChannelReleaseKt(SHELL_PACKAGE),
        },
        { path: devChannelTestPath(packagePath), content: devChannelTestKt(SHELL_PACKAGE, rhino) },
        // The measure variant has the recorder and, like release, no development channel.
        { path: wearMeasurePath('measure', packagePath), content: wearMeasureKt(SHELL_PACKAGE) },
        {
          path: devChannelPath('measure', packagePath),
          content: wearDevChannelReleaseKt(SHELL_PACKAGE),
        },
        {
          path: wearMeasurePath('debug', packagePath),
          content: wearMeasureStandInKt(SHELL_PACKAGE),
        },
        {
          path: wearMeasurePath('release', packagePath),
          content: wearMeasureStandInKt(SHELL_PACKAGE),
        },
        { path: wearMeasureTestPath(packagePath), content: wearMeasureTestKt(SHELL_PACKAGE) },
        {
          // It drives the starter app's screens, so it is the app's to change
          // or remove: created once, never overwritten.
          path: `${androidTestDir}/RenderInteractionTest.kt`,
          content: renderInteractionTestKt(),
          scaffold: true,
        },
        { path: `${androidTestDir}/RenderShellTest.kt`, content: renderShellTestKt() },
        {
          path: 'app/src/main/java/wearjs/app/AppPlugins.kt',
          content: appPluginsKt,
          scaffold: true,
        },
        { path: 'app/src/main/assets/bootstrap.js', content: makeBootstrapJs('wearos') },
        // The images of image nodes, next to the bundle: AssetManager opens
        // them as app/assets/<name>.
        ...assetFiles(ctx, 'app/src/main/assets/app'),
        {
          path: '.gitignore',
          // The signing settings and keys must never be committed. "wear sync"
          // copies google-services.json in from wearos.googleServicesFile.
          content: `.gradle/\nbuild/\napp/build/\nlocal.properties\n${KEYSTORE_PROPERTIES}\n*.jks\n*.keystore\n${GOOGLE_SERVICES_TARGET}\n.wear/orig/\n`,
        },
      ]),
    )
  },
  buildCommands: (ctx, options: TargetOptions = {}) => {
    if (options.release) {
      if (options.device) {
        throw new Error(
          '--release builds the Play Store bundle and cannot be combined with --device.',
        )
      }
      requireKeystoreProperties(ctx)
      return gradleSteps(ctx, ['bundleRelease'])
    }
    if (options.measure) return gradleSteps(ctx, [':app:assembleMeasure'])
    return gradleSteps(ctx, ['assembleDebug'])
  },
  measureSummary: () => [
    `Measure build: platforms/wearos/${MEASURE_APK}`,
    'It carries the recorder and is signed with the debug key; install it with adb, or run packages/cli/scripts/measure-wearos.mjs in a checkout of wear.js.',
  ],
  releaseSummary: ctx =>
    hasWearosFeature(whenContext(ctx), 'phoneModule')
      ? [
          `Signed watch app bundle: platforms/wearos/${RELEASE_BUNDLE}`,
          `Signed phone app bundle: platforms/wearos/${PHONE_RELEASE_BUNDLE}`,
          'Upload each to a release of its form factor in the Play Console (same application id, different version codes); see https://developer.android.com/studio/publish/upload-bundle',
        ]
      : [
          `Signed app bundle: platforms/wearos/${RELEASE_BUNDLE}`,
          'Upload it to a release in the Play Console; see https://developer.android.com/studio/publish/upload-bundle',
        ],
  runCommands: async (ctx, deps, options: TargetOptions = {}) => {
    const devices = await deps.capture('adb', ['devices', '-l'])
    const connected = parseAdbDevices(devices.stdout).filter(d => d.state === 'device')
    const applicationId = applicationIdFor(ctx)
    // With PhoneLink, a connected phone is not a watch: it gets the phone app, and
    // the watch is chosen among the rest. A development launch keeps its one target.
    const phoneLink = hasWearosFeature(whenContext(ctx), 'phoneModule') && !options.launch
    const phones: AdbDevice[] = []
    const watches: AdbDevice[] = []
    for (const d of connected) {
      ;(phoneLink && (await isPhoneDevice(deps, d.serial)) ? phones : watches).push(d)
    }
    const attached = watches
    if (options.launch) {
      // A development launch: a debug build on exactly one device. The channel
      // settings go into a file in the app's private storage, written as the app
      // with `run-as` (debuggable builds only), which the app reads once and
      // deletes when it starts; `-S` stops a running copy first. Intent extras
      // would come from any app that can start the exported activity.
      const target = pickWearTarget(attached, options.device, options.deviceId)
      const { devChannel, reversePort } = options.launch
      const adb = ['-s', target.serial]
      return [
        ...gradleSteps(ctx, ['assembleDebug']),
        {
          command: 'adb',
          args: [...adb, 'install', '-r', 'app/build/outputs/apk/debug/app-debug.apk'],
        },
        // A physical watch reaches the host's port only through this rule
        // (developer.android.com/tools/adb, port forwarding); an emulator uses 10.0.2.2.
        ...(target.physical && reversePort !== undefined
          ? [
              {
                command: 'adb',
                args: [...adb, 'reverse', `tcp:${reversePort}`, `tcp:${reversePort}`],
                launch: true,
              },
            ]
          : []),
        ...(devChannel !== undefined
          ? [
              {
                command: 'adb',
                args: [...adb, 'shell', devConfigShellCommand(applicationId)],
                input: devConfigInput(devChannel),
                launch: true,
              },
            ]
          : []),
        {
          command: 'adb',
          args: [...adb, 'shell', 'am', 'start', '-S', '-n', `${applicationId}/${ACTIVITY_CLASS}`],
          launch: true,
        },
      ]
    }
    if (!options.device) {
      if (attached.length === 0) {
        throw new Error(
          'No Wear OS device or emulator connected ("adb devices" lists none). ' +
            'Start one from Android Studio > Device Manager, then rerun.',
        )
      }
      if (phoneLink) {
        // Phones and watches are both attached, so each step names its device.
        const watch = attached[0]
        return withPhoneSteps(
          [
            ...gradleSteps(ctx, phones.length > 0 ? ['assembleDebug'] : [':app:assembleDebug']),
            { command: 'adb', args: ['-s', watch.serial, 'install', '-r', APP_DEBUG_APK] },
            {
              command: 'adb',
              args: [
                '-s',
                watch.serial,
                'shell',
                'am',
                'start',
                '-n',
                `${applicationId}/${ACTIVITY_CLASS}`,
              ],
            },
          ],
          phones,
        )
      }
      // One device, named in every step: "gradle installDebug" installs on every
      // attached device, and a bare adb command fails when more than one is
      // attached. An emulator comes first, as for "wear dev --target wearos".
      const target = attached.find(d => isEmulator(d.serial)) ?? attached[0]
      return [
        ...gradleSteps(ctx, ['assembleDebug']),
        { command: 'adb', args: ['-s', target.serial, 'install', '-r', APP_DEBUG_APK] },
        {
          command: 'adb',
          args: [
            '-s',
            target.serial,
            'shell',
            'am',
            'start',
            '-n',
            `${applicationId}/${ACTIVITY_CLASS}`,
          ],
        },
      ]
    }
    const watch = matchWatch(attached, options.device)
    if (!watch) {
      throw noWatchError(options.device)
    }
    // ANDROID_SERIAL is not available here, so install with adb directly to
    // reach exactly this watch rather than every connected device.
    const plan: CommandSpec[] = [
      ...gradleSteps(
        ctx,
        phoneLink && phones.length === 0 ? [':app:assembleDebug'] : ['assembleDebug'],
      ),
      {
        command: 'adb',
        args: ['-s', watch.serial, 'install', '-r', APP_DEBUG_APK],
      },
      {
        command: 'adb',
        args: [
          '-s',
          watch.serial,
          'shell',
          'am',
          'start',
          '-n',
          `${applicationId}/${ACTIVITY_CLASS}`,
        ],
      },
    ]
    return phoneLink ? withPhoneSteps(plan, phones) : plan
  },
  listDevices: async deps => {
    const devices = await deps.capture('adb', ['devices', '-l'])
    if (devices.code !== 0) {
      return []
    }
    return parseAdbDevices(devices.stdout).map((d): DeviceListing => ({
      platform: 'wearos',
      name: d.model || d.serial,
      kind: isEmulator(d.serial) ? 'simulator' : 'physical',
      state: d.state === 'device' ? 'ready' : d.state,
      id: d.serial,
    }))
  },
  tools: [
    { command: 'gradle', hint: 'Gradle — https://gradle.org/install (or use Android Studio)' },
    { command: 'adb', hint: 'Android SDK platform-tools — https://developer.android.com/studio' },
  ],
  notes: [
    'Wear OS has no WebView, so the shell runs your bundled app in QuickJS, or in Rhino when wear.config.json sets "wearos.engine" to "rhino", and renders with Compose for Wear OS. Samsung Galaxy Watch 4+ runs Wear OS.',
    `The project pins Gradle ${GRADLE_VERSION} and its checksum in gradle/wrapper/gradle-wrapper.properties, and "wear sync" keeps that pin. The first "wear build wearos" or "wear run wearos" creates the wrapper scripts with the system Gradle, at the pinned version and checksum; commit gradlew, gradlew.bat and gradle/wrapper/gradle-wrapper.jar. Builds run the wrapper: ./gradlew, and gradlew.bat on Windows.`,
    'Set "icon" in wear.config.json to a 1024x1024 opaque PNG to replace the default launcher icon and splash image. "wear build wearos --release" produces a signed app bundle for Google Play once platforms/wearos/keystore.properties describes your upload key; the command prints how when it is missing.',
  ],
}
