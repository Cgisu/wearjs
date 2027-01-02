import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'
import type {
  CommandSpec,
  RetryPolicy,
  DeviceListing,
  GeneratedFile,
  PlatformContext,
  PlatformDefinition,
  RunQueryDeps,
  TargetOptions,
} from './types'
import {
  DEVICECTL_LIST_ARGS,
  describeWatch,
  parseDevicectlDevices,
  pickPhysicalPhone,
  pickPhysicalWatch,
  isLostConnection,
} from './watchos-device'
import {
  bridgingHeader,
  quickjsFiles,
  quickjsVersion,
  wearQuickJsC,
  wearShimC,
  wearShimH,
} from './watchos-shim'
import { wearDevChannelSwift } from './watchos-devchannel'
import {
  appPluginsSwift,
  renderModelSwift,
  renderTreeSwift,
  renderTreeViewSwift,
  wearAppSwiftFor,
  wearMeasureSwift,
  wearPerfSwift,
  wearRuntimeSwift,
  wearSnapshotSwift,
  wearOpenSwift,
} from './watchos-swift'
import {
  renderInteractionUITestsSwift,
  renderShellUITestsSwift,
  renderTreeCasesSwift,
  renderTreeDecodeTestsSwift,
  wearPerfTestsSwift,
} from './watchos-swift-tests'
import { wearIconTableSwift } from './icon-table'
import { wearBridgeTypesSwift, wearPolicySwift, wearPolicyTestsSwift } from './watchos-policy'
import { shellConstants, wearGeneratedSwift } from './shell-constants'
import { withShellFingerprint } from './shell-fingerprint'
import { wearPluginsSwift } from './shell-registry'
import {
  companionAppSwift,
  companionInboxSwift,
  companionPhoneLinkSwift,
} from './watchos-phonelink'
import {
  alwaysOnFor,
  ConfigError,
  phoneAppGenerated,
  requireHealthUsageDescriptions,
  type WearConfig,
} from '../config'
import { pluginFlags, requirePluginPackages, resolveCapabilities } from './capabilities'
import {
  BACKGROUND_MODE_KEYS,
  isBackgroundMode,
  unknownBackgroundMode,
} from '../plugins/background-modes'
import type { NativeFile, PlistValue, WatchosHostFeature } from '../plugins/descriptor'
import { renderPluginFile, type ResolvedPlugin } from '../plugins/resolved'
import { SHELL_DESCRIPTOR } from '../plugins/builtin/shell'
import {
  configText,
  contributions,
  enabledPlugins,
  entries,
  hasWatchosFeature,
  inListOrder,
  requireConfigKeys,
  watchosHostFeatures,
  type Contribution,
  type WhenContext,
} from '../plugins/contributions'
import { assetFiles } from '../assets'
import { DEV_BUNDLE_MARKER, devBundleMessage, withGeneratedMarkers } from './marker'
import { makeBootstrapJs } from './shell-bootstrap'
import { resolveIcon } from './icon'
import { releaseCommands } from './watchos-release'
import { appGroupEntitlement, widgetExtensionFiles, widgetTargetYml } from './watchos-widgets'
import { cliVersion } from '../version'

export const targetName = (ctx: PlatformContext): string =>
  ctx.config.appName.replace(/[^a-zA-Z0-9]/g, '') || 'App'

/** The identifier of the app in the store: the container's, and the prefix of the watch app's. */
const bundleIdFor = (ctx: PlatformContext): string =>
  ctx.config.watchos?.bundleId ?? ctx.config.appId.toLowerCase()

/**
 * Identifier of the watch app itself, the one `simctl launch` and `devicectl`
 * take. A watch app embedded in a container must use the container's
 * identifier plus a dot as its prefix; `.watchkitapp` is Apple's convention.
 */
export const watchAppBundleId = (ctx: PlatformContext): string => `${bundleIdFor(ctx)}.watchkitapp`

/** Name of the iOS container target, and of the scheme that archives it. */
export const containerName = (ctx: PlatformContext): string => `${targetName(ctx)}Container`

/** Where a release build writes its archive and export, relative to the platform directory. */
export const RELEASE_DIR = 'build/release'

/** Device builds live apart from simulator builds so one is never installed as the other. */
const DEVICE_BUILD_DIR = 'build-device'

/**
 * Limit parallel compile jobs on small Macs: a watch build with the
 * vendored engine otherwise pushes an 8 GB machine deep into swap.
 */
export const parallelJobsArgs = (totalMemBytes = os.totalmem()): string[] =>
  totalMemBytes <= 8 * 1024 ** 3 ? ['-jobs', '2'] : []

export const requireTeamId = (
  ctx: PlatformContext,
  purpose = 'Building for a real Apple Watch',
): string => {
  const teamId = ctx.config.watchos?.teamId
  if (!teamId) {
    throw new Error(
      purpose +
        ' needs your Apple Developer team id. Add it to wear.config.json ' +
        'as "watchos": { "teamId": "ABCDE12345" } — find it in Xcode › Settings › Accounts or at ' +
        'developer.apple.com › Account › Membership details.',
    )
  }
  return teamId
}

/** Shown before the app is copied to a real watch, which prints nothing for a while. */
const COPY_TO_WATCH_LINE =
  'Copying the app to the watch. This can take about half a minute; keep the watch unlocked with its screen on.'

/** The copy to a watch is tried again when the connection drops; the build stays valid. */
const INSTALL_RETRIES = 2
const installRetry: RetryPolicy = {
  times: INSTALL_RETRIES,
  pauseMs: 5000,
  applies: isLostConnection,
  line: retry =>
    'The connection to the watch was lost while the app was being copied. ' +
    `Unlock the watch and keep its screen on; trying again (retry ${retry} of ${INSTALL_RETRIES}).`,
  gaveUp: 'The app was not installed on the watch: the connection to it was lost.',
}

/**
 * xcodebuild for a real watch: automatic signing with the configured team
 * only, allowed to register the watch with that team and create its
 * profile (Apple's automatic-signing flow, run from the command line).
 */
const deviceXcodebuild = (
  ctx: PlatformContext,
  destination: string,
  scheme = targetName(ctx),
  configuration = 'Debug',
): CommandSpec => {
  const name = targetName(ctx)
  return {
    command: 'xcodebuild',
    args: [
      '-project',
      `${name}.xcodeproj`,
      '-scheme',
      scheme,
      '-configuration',
      configuration,
      '-destination',
      destination,
      '-derivedDataPath',
      DEVICE_BUILD_DIR,
      ...parallelJobsArgs(),
      '-allowProvisioningUpdates',
      '-allowProvisioningDeviceRegistration',
      `DEVELOPMENT_TEAM=${requireTeamId(ctx)}`,
      'CODE_SIGN_STYLE=Automatic',
      'build',
    ],
  }
}

/** The watch app's Info.plist in Debug builds: Info.plist plus the local-networking exception. */
export const DEBUG_INFO_PLIST = 'Info-Debug.plist'

/** Run by XcodeGen after it writes Info.plist (options.postGenCommand), in the project directory. */
export const DEBUG_INFO_PLIST_COMMAND =
  `cp Info.plist ${DEBUG_INFO_PLIST} && ` +
  `plutil -insert NSAppTransportSecurity -json '{"NSAllowsLocalNetworking":true}' ${DEBUG_INFO_PLIST}`

/** One entry of NSPrivacyAccessedAPITypes: a required-reason API category and the reasons for it. */
export interface AccessedApiType {
  category: string
  reasons: string[]
}

/** What the descriptors' conditions read for this project. */
const whenContext = (ctx: PlatformContext): WhenContext => ({
  capabilities: resolveCapabilities(ctx.config, ctx.plugins),
  config: ctx.config,
  plugins: ctx.plugins,
})

/**
 * The required-reason APIs the watch app's generated code uses, with Apple's
 * reason codes
 * (developer.apple.com/documentation/bundleresources/app-privacy-configuration/nsprivacyaccessedapitypes/nsprivacyaccessedapitypereasons):
 * the shell's own (plugins/builtin/shell.ts), then each enabled plugin's
 * (its descriptor's `watchos.privacy`), merged per category with each reason
 * once. Code that only debug builds compile (the development channel) is not
 * listed.
 */
export const watchAccessedApiTypes = (context: WhenContext): AccessedApiType[] => {
  const types: AccessedApiType[] = []
  const add = (category: string, reasons: readonly string[]): void => {
    const known = types.find(type => type.category === category)
    if (known === undefined) {
      types.push({ category, reasons: [...reasons] })
      return
    }
    for (const reason of reasons) {
      if (!known.reasons.includes(reason)) known.reasons.push(reason)
    }
  }
  for (const entry of SHELL_DESCRIPTOR.watchos.privacy) add(entry.category, entry.reasons)
  for (const entry of entries('privacy', context, descriptor => descriptor.watchos?.privacy)) {
    add(entry.category, entry.reasons)
  }
  return types
}

/**
 * The companion iPhone app (capabilities.phoneLink) is its own bundle and
 * needs its own manifest: its phone-link module keeps the last message and
 * the inbox in user defaults (CA92.1).
 */
export const companionAccessedApiTypes = (): AccessedApiType[] => [
  { category: 'NSPrivacyAccessedAPICategoryUserDefaults', reasons: ['CA92.1'] },
]

/**
 * App Store Connect requires a privacy manifest declaring required-reason
 * API use (developer.apple.com/documentation/bundleresources/describing-use-of-required-reason-api).
 * No tracking and no collected data types are declared.
 */
export const privacyManifest = (
  types: AccessedApiType[],
): string => `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>NSPrivacyTracking</key>
  <false/>
  <key>NSPrivacyTrackingDomains</key>
  <array/>
  <key>NSPrivacyCollectedDataTypes</key>
  <array/>
  <key>NSPrivacyAccessedAPITypes</key>
${
  types.length > 0
    ? `  <array>
${types
  .map(
    type => `    <dict>
      <key>NSPrivacyAccessedAPIType</key>
      <string>${type.category}</string>
      <key>NSPrivacyAccessedAPITypeReasons</key>
      <array>
${type.reasons.map(reason => `        <string>${reason}</string>\n`).join('')}      </array>
    </dict>
`,
  )
  .join('')}  </array>`
    : '  <array/>'
}
</dict>
</plist>
`

/** Dotted version numbers compared part by part: negative when `a` is lower. */
const compareDotted = (a: string, b: string): number => {
  const left = a.split('.').map(Number)
  const right = b.split('.').map(Number)
  for (let i = 0; i < Math.max(left.length, right.length); i += 1) {
    const difference = (left[i] ?? 0) - (right[i] ?? 0)
    if (difference !== 0) return difference
  }
  return 0
}

/** A YAML double-quoted scalar (JSON string syntax is valid YAML). */
export const yamlString = (value: string): string => JSON.stringify(value)

/** The entitlements file XcodeGen writes for the watch app when a capability needs entitlements. */
const WATCH_ENTITLEMENTS = 'Watch.entitlements'

/** A plain YAML scalar where the text allows one, a double-quoted one otherwise. */
const yamlScalar = (value: string): string =>
  /^[A-Za-z][A-Za-z0-9._-]*$/.test(value) ? value : yamlString(value)

/** A boolean, a string or a flow list of strings as YAML. */
const yamlValue = (value: boolean | string | readonly string[]): string =>
  typeof value === 'boolean'
    ? String(value)
    : typeof value === 'string'
      ? yamlScalar(value)
      : `[${value.map(yamlScalar).join(', ')}]`

/** An Info.plist value of a plugin's descriptor: a configuration value is quoted text. */
const plistValue = (config: WearConfig, value: PlistValue, plugin: ResolvedPlugin): string =>
  typeof value === 'object' && !Array.isArray(value) && 'config' in value
    ? yamlString(configText(config, value, plugin))
    : yamlValue(value as boolean | string | readonly string[])

/** Entitlements of the watch app: the enabled plugins' descriptor entries, as YAML properties. */
const entitlementProperties = (context: WhenContext): string[] =>
  entries('entitlements', context, descriptor => descriptor.watchos?.entitlements).map(
    entry => `${entry.key}: ${yamlValue(entry.value)}`,
  )

/** The app-owned XcodeGen spec that project.yml includes when it exists, in platforms/watchos. */
export const APP_YML = 'app.yml'

/**
 * The Release and Measure check of the bundled script: a build of either
 * configuration with a development bundle fails with an error Xcode shows.
 * Debug builds skip it.
 */
export const releaseBundleCheckScript = `if [ "$CONFIGURATION" = "Release" ] || [ "$CONFIGURATION" = "Measure" ]; then
  if [ ! -f "$SRCROOT/app/app.js" ]; then
    echo "error: app/app.js is missing. Run \\"wear sync watchos\\" or \\"wear build watchos --release\\" first."
    exit 1
  fi
  if [ "$(head -c ${DEV_BUNDLE_MARKER.length} "$SRCROOT/app/app.js")" = "${DEV_BUNDLE_MARKER}" ]; then
    echo ${JSON.stringify(`error: ${devBundleMessage('app/app.js', 'watchos')}`).replace(/\$/g, '\\$')}
    exit 1
  fi
fi
`

const projectYml = (ctx: PlatformContext): string => {
  const bundleId = bundleIdFor(ctx)
  const watchId = watchAppBundleId(ctx)
  const container = containerName(ctx)
  // Declared once so the store is not asked the export-compliance questions
  // on every upload; false covers apps that use no encryption or only exempt
  // forms such as HTTPS through URLSession:
  // developer.apple.com/documentation/security/complying-with-encryption-export-regulations
  const encryption = ctx.config.watchos?.usesNonExemptEncryption === true
  // Always On is the platform's default for apps built for watchOS 8 and later; the
  // key turns it off for this app (developer.apple.com/documentation/bundleresources/
  // information-property-list/wksupportsalwaysondisplay).
  const alwaysOnOff = alwaysOnFor(ctx.config, 'watchos')
    ? ''
    : '        WKSupportsAlwaysOnDisplay: false\n'
  const deploymentTarget = ctx.config.watchos?.deploymentTarget ?? '10.0'
  const name = targetName(ctx)
  // The configured team signs every target, so running from Xcode uses it
  // too instead of whichever signed-in account Xcode would choose.
  const teamId = ctx.config.watchos?.teamId
  const team = teamId ? `      DEVELOPMENT_TEAM: ${teamId}\n` : ''
  const context = whenContext(ctx)
  // HealthKit: App Review requires both usage descriptions, and the check
  // comes with its fixes (config.ts). The other texts and settings a plugin
  // needs are declared with its configuration keys.
  if (context.capabilities.health) requireHealthUsageDescriptions(ctx.config)
  requireConfigKeys(context, 'watchos')
  // A plugin whose sources need a later watchOS than the project's target.
  for (const plugin of enabledPlugins(context)) {
    const minimum = plugin.descriptor.watchos.minimumDeploymentTarget
    if (minimum !== undefined && compareDotted(deploymentTarget, minimum) < 0) {
      throw new ConfigError(
        `${plugin.package} needs watchos.deploymentTarget ${minimum} or later, and it is ${deploymentTarget}`,
        ['watchos', 'deploymentTarget'],
      )
    }
  }
  // The enabled plugins' Info.plist keys (usage descriptions), then their
  // background modes, each once.
  const backgroundModes = contributions(
    'backgroundModes',
    context,
    descriptor => descriptor.watchos?.backgroundModes,
  ).map(({ entry, plugin }) => {
    if (typeof entry.mode === 'string') return entry.mode
    const mode = configText(ctx.config, entry.mode, plugin)
    if (isBackgroundMode(mode)) return mode
    throw new ConfigError(
      `${entry.mode.config}: ${unknownBackgroundMode(mode)}`,
      entry.mode.config.split('.'),
    )
  })
  const modesUnder = (key: 'WKBackgroundModes' | 'UIBackgroundModes'): string => {
    const modes = backgroundModes.filter(mode => BACKGROUND_MODE_KEYS[mode] === key)
    return modes.length === 0
      ? ''
      : `        ${key}:\n${modes.map(mode => `          - ${mode}\n`).join('')}`
  }
  const pluginInfo = `${contributions(
    'infoPlist',
    context,
    descriptor => descriptor.watchos?.infoPlist,
  )
    .map(
      ({ entry, plugin }) =>
        `        ${entry.key}: ${plistValue(ctx.config, entry.value, plugin)}\n`,
    )
    .join('')}${modesUnder('WKBackgroundModes')}${modesUnder('UIBackgroundModes')}`
  // Phone link: the watch app declares the iPhone app that carries it and keeps
  // running without it, and the container becomes a real iPhone app (the
  // sample companion) instead of an empty wrapper. With phoneLink.phoneApp
  // "external" the iPhone app is the developer's own: the watch app keeps the
  // keys and the container stays the empty wrapper.
  const phoneLink = hasWatchosFeature(context, 'companionApp')
  const pairedWithPhone = phoneLink || context.capabilities.phoneLink === true
  const watchKind = pairedWithPhone
    ? `        WKCompanionAppBundleIdentifier: ${bundleId}
        WKRunsIndependentlyOfCompanionApp: true
`
    : `        # Independent watch app with no iOS companion.
        WKWatchOnly: true
`
  const containerYml = phoneLink
    ? `  # The iPhone app that carries the watch app: XcodeGen embeds the watch
  # target it depends on ("Embed Watch Content"), and "wear build watchos
  # --release" archives this target for App Store Connect. Its sources are the
  # phone-link module and the sample app in Companion/.
  ${container}:
    type: application
    platform: iOS
    deploymentTarget: '16.0'
    sources:
      - Companion
    dependencies:
      - target: ${name}
    settings:
      PRODUCT_BUNDLE_IDENTIFIER: ${bundleId}
      PRODUCT_NAME: ${name}
      MARKETING_VERSION: ${yamlString(ctx.config.version ?? '1.0.0')}
      CURRENT_PROJECT_VERSION: ${yamlString(String(ctx.config.build ?? 1))}
      GENERATE_INFOPLIST_FILE: YES
      INFOPLIST_KEY_CFBundleDisplayName: ${yamlString(ctx.config.appName)}
      INFOPLIST_KEY_ITSAppUsesNonExemptEncryption: ${encryption ? 'YES' : 'NO'}
      INFOPLIST_KEY_UILaunchScreen_Generation: YES
      INFOPLIST_KEY_UIApplicationSceneManifest_Generation: YES
      ASSETCATALOG_COMPILER_APPICON_NAME: AppIcon
      # An iPhone-only app: an iPad build would also need its own orientation keys.
      TARGETED_DEVICE_FAMILY: '1'
`
    : `  # xcodebuild exports for App Store Connect only when the watch app sits in
  # an iOS container: archiving the watch app alone yields no distributable
  # app (XcodeGen sets SKIP_INSTALL for it), and with SKIP_INSTALL off
  # "xcodebuild -exportArchive" offers no app-store-connect method for it
  # (observed with Xcode 27). Xcode's own watch-only template has the same
  # shape: this target embeds the watch app and Xcode marks it
  # ITSWatchOnlyContainer. It has no sources.
  ${container}:
    type: application.watchapp2-container
    platform: iOS
    deploymentTarget: '16.0'
    dependencies:
      - target: ${name}
    settings:
      PRODUCT_BUNDLE_IDENTIFIER: ${bundleId}
      PRODUCT_NAME: ${name}
      MARKETING_VERSION: ${yamlString(ctx.config.version ?? '1.0.0')}
      CURRENT_PROJECT_VERSION: ${yamlString(String(ctx.config.build ?? 1))}
      GENERATE_INFOPLIST_FILE: YES
      INFOPLIST_KEY_CFBundleDisplayName: ${yamlString(ctx.config.appName)}
      INFOPLIST_KEY_ITSAppUsesNonExemptEncryption: ${encryption ? 'YES' : 'NO'}
`
  // The app's widgets: an extension target that the watch app embeds, and the
  // app group through which the two share the widgets' values.
  const widgets = hasWatchosFeature(context, 'widgetExtension')
  const widgetsYml = widgets
    ? widgetTargetYml({
        name,
        watchId,
        appId: bundleId,
        displayName: yamlString(ctx.config.appName),
        deploymentTarget,
        version: yamlString(ctx.config.version ?? '1.0.0'),
        build: yamlString(String(ctx.config.build ?? 1)),
        team,
      })
    : ''
  const testable = contributions(
    'watchosFiles',
    context,
    descriptor => descriptor.watchos?.testable,
  ).map(({ entry }) => `      - Sources/${path.posix.basename(entry.from)}\n`)
  const entitlements = [
    ...entitlementProperties(context),
    ...(widgets ? [appGroupEntitlement(bundleId)] : []),
  ]
  const watchEntitlements = entitlements.length
    ? `    entitlements:
      path: ${WATCH_ENTITLEMENTS}
      properties:
${entitlements.map(line => `        ${line}\n`).join('')}`
    : ''
  // The app's own additions (targets, settings, Info.plist keys, entitlements)
  // in a file the CLI never writes, merged by XcodeGen; included once it exists.
  const appInclude = fs.existsSync(path.join(ctx.platformDir, APP_YML))
    ? `# App-owned additions, merged by XcodeGen; "wear sync" never writes ${APP_YML}.
include:
  - path: ${APP_YML}
    relativePaths: true
`
    : ''
  return `name: ${name}
${appInclude}options:
  bundleIdPrefix: ${bundleId.split('.').slice(0, -1).join('.') || bundleId}
  # The watch app's Info.plist has no App Transport Security exception, so a
  # Release build carries none. Debug builds talk plain HTTP to the dev server
  # on the Mac's loopback (a simulator shares it): their plist is this copy with
  # NSAllowsLocalNetworking, written each time the project is generated.
  postGenCommand: ${yamlString(DEBUG_INFO_PLIST_COMMAND)}
# Measure is Release with the recorder (WEAR_MEASURE): "wear build watchos
# --measure". It is never a store artifact.
configs:
  Debug: debug
  Release: release
  Measure: release
targets:
  ${name}:
    type: application
    platform: watchOS
    deploymentTarget: '${deploymentTarget}'
    sources:
      - Sources
      # App-owned native code; "wear sync" never overwrites it.
      - Native
      # quickjs.c is compiled through Sources/WearQuickJS.c, which includes it.
      - path: Vendor/quickjs
        includes: ['*.c', '*.h']
        excludes: ['quickjs.c']
      - path: Resources
        buildPhase: resources
      # App icon set (AppIcon) and the catalog it lives in.
      - path: Assets.xcassets
        buildPhase: resources
      # Folder reference so the bundle keeps the app/ subdirectory.
      - path: app
        type: folder
        buildPhase: resources
${widgets ? `    dependencies:\n      - target: ${name}Widgets\n` : ''}    preBuildScripts:
      # A Release build (an archive for the store) must not ship a development
      # bundle, which starts with the line a production bundle never has.
      - name: Check the app script
        basedOnDependencyAnalysis: false
        inputFiles:
          - $(SRCROOT)/app/app.js
        script: ${yamlString(releaseBundleCheckScript)}
    settings:
      PRODUCT_BUNDLE_IDENTIFIER: ${watchId}
      SWIFT_OBJC_BRIDGING_HEADER: Sources/WearBridging.h
      # Xcode strips plain quotes from build settings; escape them so the
      # macro stays a C string literal.
      OTHER_CFLAGS: -DCONFIG_VERSION=\\"${quickjsVersion()}\\" -D_GNU_SOURCE
      ${yamlString('OTHER_CFLAGS[config=Measure]')}: -DCONFIG_VERSION=\\"${quickjsVersion()}\\" -D_GNU_SOURCE -DWEAR_MEASURE
      ${yamlString('SWIFT_ACTIVE_COMPILATION_CONDITIONS[config=Measure]')}: WEAR_MEASURE
      HEADER_SEARCH_PATHS: Vendor/quickjs
      ASSETCATALOG_COMPILER_APPICON_NAME: AppIcon
      MARKETING_VERSION: ${yamlString(ctx.config.version ?? '1.0.0')}
      CURRENT_PROJECT_VERSION: ${yamlString(String(ctx.config.build ?? 1))}
      # Debug builds read ${DEBUG_INFO_PLIST}, which the postGenCommand above
      # derives from Info.plist with the local-networking exception added.
      ${yamlString(`INFOPLIST_FILE[config=Debug]`)}: ${DEBUG_INFO_PLIST}
${team}${watchEntitlements}    info:
      path: Info.plist
      properties:
        CFBundleDisplayName: ${yamlString(ctx.config.appName)}
        CFBundleShortVersionString: $(MARKETING_VERSION)
        CFBundleVersion: $(CURRENT_PROJECT_VERSION)
        WKApplication: true
${watchKind}${alwaysOnOff}        ITSAppUsesNonExemptEncryption: ${encryption}
        UILaunchScreen: {}
${pluginInfo}${widgetsYml}  ${name}UITests:
    type: bundle.ui-testing
    platform: watchOS
    deploymentTarget: '${deploymentTarget}'
    sources:
      - UITests
    dependencies:
      - target: ${name}
    settings:
      PRODUCT_BUNDLE_IDENTIFIER: ${bundleId}.uitests
      TEST_TARGET_NAME: ${name}
      GENERATE_INFOPLIST_FILE: YES
${team}  # The render-tree decoder tests. They compile the decoder in rather than
  # importing the app module, so the same files also build for macOS.
  ${name}UnitTests:
    type: bundle.unit-test
    platform: watchOS
    deploymentTarget: '${deploymentTarget}'
    sources:
      - UnitTests
      - Sources/RenderTree.swift
      - Sources/WearPolicy.swift
      - Sources/WearBridgeTypes.swift
      - Sources/WearGenerated.swift
      - Sources/WearPerf.swift
${testable.join('')}    dependencies:
      - target: ${name}
    settings:
      PRODUCT_BUNDLE_IDENTIFIER: ${bundleId}.unittests
      GENERATE_INFOPLIST_FILE: YES
${team}${containerYml}${team}schemes:
  ${name}:
    build:
      targets:
        ${name}: all
        ${name}UITests: [test]
        ${name}UnitTests: [test]
    test:
      targets:
        - ${name}UnitTests
        - ${name}UITests
  # "wear build watchos --release" archives this scheme.
  ${container}:
    build:
      targets:
        ${container}: all
`
}

export interface WatchSimulator {
  udid: string
  name: string
  state: string
}

/**
 * Pick the simulator `wear run watchos` targets from `simctl list devices
 * available --json` output: a booted watch first, else the first available
 * one. Returns undefined when none exist (or the JSON is unreadable).
 */
export const pickWatchSimulator = (simctlJson: string): WatchSimulator | undefined => {
  let parsed: {
    devices?: Record<string, { udid: string; name: string; state: string; isAvailable?: boolean }[]>
  }
  try {
    parsed = JSON.parse(simctlJson) as typeof parsed
  } catch {
    return undefined
  }
  const watches = Object.entries(parsed.devices ?? {})
    .filter(([runtime]) => runtime.includes('watchOS'))
    .flatMap(([, devices]) => devices)
    .filter(device => device.isAvailable !== false)
  return watches.find(device => device.state === 'Booted') ?? watches[0]
}

/** The JSON of an asset catalog's `Contents.json`, as Xcode writes it. */
const assetCatalogJson = (value: unknown): string => `${JSON.stringify(value, null, 2)}\n`

/**
 * The companionApp host feature (phone link): the iPhone side of the link
 * (with the codec of the plugin that asks for it), the iPhone app that carries
 * the watch app, its privacy manifest and its icon. The sample app is
 * app-owned, so it stays when the capability goes off.
 */
const companionFiles = (ctx: PlatformContext, plugin: ResolvedPlugin): GeneratedFile[] => [
  { path: 'Companion/WearPhoneLink.swift', content: companionPhoneLinkSwift(plugin) },
  { path: 'Companion/WearPhoneLinkInbox.swift', content: companionInboxSwift(plugin) },
  { path: 'Companion/CompanionApp.swift', content: companionAppSwift, scaffold: true },
  {
    path: 'Companion/PrivacyInfo.xcprivacy',
    content: privacyManifest(companionAccessedApiTypes()),
  },
  {
    path: 'Companion/Assets.xcassets/Contents.json',
    content: assetCatalogJson({ info: { author: 'xcode', version: 1 } }),
  },
  {
    path: 'Companion/Assets.xcassets/AppIcon.appiconset/Contents.json',
    content: assetCatalogJson({
      images: [{ filename: 'icon.png', idiom: 'universal', platform: 'ios', size: '1024x1024' }],
      info: { author: 'xcode', version: 1 },
    }),
  },
  { path: 'Companion/Assets.xcassets/AppIcon.appiconset/icon.png', content: resolveIcon(ctx).png },
]

/** The files of each watchOS host feature, for the plugin that asks for it. */
const HOST_FEATURE_FILES: Record<
  WatchosHostFeature,
  (ctx: PlatformContext, plugin: ResolvedPlugin) => GeneratedFile[]
> = {
  companionApp: companionFiles,
  widgetExtension: (ctx, plugin) => widgetExtensionFiles(ctx, plugin, bundleIdFor(ctx)),
}

/**
 * The enabled plugins' sources (`Sources/<name>`) and tests
 * (`UnitTests/<name>`), each followed by the files of the host features its
 * capability asks for, in the order of the list's table (plugins/order.ts).
 */
const pluginFiles = (ctx: PlatformContext): GeneratedFile[] => {
  const context = whenContext(ctx)
  const copied =
    (folder: string) =>
    (found: Contribution<NativeFile>): { group: string; files: GeneratedFile[] } => ({
      group: found.group,
      files: [
        {
          path: `${folder}/${path.posix.basename(found.entry.from)}`,
          content: renderPluginFile(
            found.plugin,
            found.entry.from,
            pluginFlags(context.capabilities, found.plugin),
          ),
        },
      ],
    })
  return inListOrder('watchosFiles', [
    ...contributions('watchosFiles', context, descriptor => descriptor.watchos?.sources).map(
      copied('Sources'),
    ),
    ...contributions('watchosFiles', context, descriptor => descriptor.watchos?.tests).map(
      copied('UnitTests'),
    ),
    ...watchosHostFeatures(context).map(request => ({
      group: request.group,
      files: HOST_FEATURE_FILES[request.feature](ctx, request.plugin),
    })),
  ]).flatMap(item => item.files)
}

/**
 * The app that shows a booted simulator, and what to tell the user about it.
 * Xcode up to 26 has Simulator.app inside the developer directory. Xcode 27
 * has no such app: simulators are shown by Device Hub, which sits beside the
 * developer directory and lists the simulator for the user to choose. Without
 * either the simulator still runs, without a window.
 */
export const simulatorViewer = async (
  deps: RunQueryDeps,
): Promise<{ app: string; note?: string } | undefined> => {
  const selected = await deps.capture('xcode-select', ['-p'])
  const developer = selected.code === 0 ? selected.stdout.trim() : ''
  if (developer === '') {
    return undefined
  }
  const simulatorApp = path.posix.join(developer, 'Applications/Simulator.app')
  if ((await deps.capture('test', ['-d', simulatorApp])).code === 0) {
    return { app: simulatorApp }
  }
  const deviceHub = path.posix.join(path.posix.dirname(developer), 'Applications/DeviceHub.app')
  if ((await deps.capture('test', ['-d', deviceHub])).code === 0) {
    return {
      app: deviceHub,
      note: 'Device Hub lists the simulator: choose it there to see its screen.',
    }
  }
  return undefined
}

export const watchosPlatform: PlatformDefinition = {
  name: 'watchos',
  displayName: 'Apple watchOS',
  // Xcode, xcodebuild and the watchOS SDK exist on macOS only.
  hosts: ['darwin'],
  docsUrl: 'https://developer.apple.com/documentation/watchos-apps',
  appAssetDir: 'app',
  generate: ctx => {
    // A capability the configuration turns on needs its plugin package.
    requirePluginPackages(ctx.config, ctx.plugins, cliVersion())
    // The fingerprint file comes last: it is computed from every file before it.
    return withShellFingerprint(
      'watchos',
      withGeneratedMarkers([
        { path: 'project.yml', content: projectYml(ctx) },
        {
          path: 'Sources/WearApp.swift',
          content: wearAppSwiftFor(),
        },
        { path: 'Sources/RenderTree.swift', content: renderTreeSwift },
        { path: 'Sources/WearPolicy.swift', content: wearPolicySwift },
        { path: 'Sources/WearBridgeTypes.swift', content: wearBridgeTypesSwift },
        {
          path: 'Sources/WearPlugins.swift',
          content: wearPluginsSwift(enabledPlugins(whenContext(ctx))),
        },
        {
          path: 'Sources/WearGenerated.swift',
          content: wearGeneratedSwift(
            shellConstants(resolveCapabilities(ctx.config, ctx.plugins), ctx.plugins, {
              allowedHosts: ctx.config.network?.allow ?? [],
              alwaysOn: alwaysOnFor(ctx.config, 'watchos'),
              config: ctx.config,
            }),
          ),
        },
        { path: 'Sources/RenderModel.swift', content: renderModelSwift },
        {
          path: 'Sources/WearRuntime.swift',
          content: wearRuntimeSwift(),
        },
        { path: 'Sources/WearSnapshot.swift', content: wearSnapshotSwift },
        { path: 'Sources/WearOpen.swift', content: wearOpenSwift },
        { path: 'Sources/WearPerf.swift', content: wearPerfSwift },
        { path: 'Sources/WearMeasure.swift', content: wearMeasureSwift },
        // The enabled plugins' sources, and the files of the host features they
        // ask for; `wear sync` deletes them when a capability is turned off again.
        ...pluginFiles(ctx),
        { path: 'Native/AppPlugins.swift', content: appPluginsSwift, scaffold: true },
        { path: 'Sources/RenderTreeView.swift', content: renderTreeViewSwift },
        { path: 'Sources/WearIconTable.swift', content: wearIconTableSwift() },
        { path: 'Sources/WearShim.h', content: wearShimH },
        { path: 'Sources/WearShim.c', content: wearShimC },
        { path: 'Sources/WearQuickJS.c', content: wearQuickJsC },
        { path: 'Sources/WearBridging.h', content: bridgingHeader },
        { path: 'Resources/bootstrap.js', content: makeBootstrapJs('watchos') },
        { path: 'Sources/WearDevChannel.swift', content: wearDevChannelSwift },
        {
          path: 'Resources/PrivacyInfo.xcprivacy',
          content: privacyManifest(watchAccessedApiTypes(whenContext(ctx))),
        },
        {
          path: 'Assets.xcassets/Contents.json',
          content: assetCatalogJson({ info: { author: 'xcode', version: 1 } }),
        },
        {
          path: 'Assets.xcassets/AppIcon.appiconset/Contents.json',
          content: assetCatalogJson({
            images: [
              { filename: 'icon.png', idiom: 'universal', platform: 'watchos', size: '1024x1024' },
            ],
            info: { author: 'xcode', version: 1 },
          }),
        },
        { path: 'Assets.xcassets/AppIcon.appiconset/icon.png', content: resolveIcon(ctx).png },
        {
          // It drives the starter app's screens, so it is the app's to change
          // or remove: created once, never overwritten.
          path: 'UITests/RenderInteractionUITests.swift',
          content: renderInteractionUITestsSwift,
          scaffold: true,
        },
        { path: 'UITests/RenderShellUITests.swift', content: renderShellUITestsSwift },
        { path: 'UnitTests/RenderTreeDecodeTests.swift', content: renderTreeDecodeTestsSwift },
        { path: 'UnitTests/RenderTreeCases.swift', content: renderTreeCasesSwift() },
        { path: 'UnitTests/WearPolicyTests.swift', content: wearPolicyTestsSwift },
        { path: 'UnitTests/WearPerfTests.swift', content: wearPerfTestsSwift },
        ...quickjsFiles('Vendor/quickjs'),
        ...assetFiles(ctx, 'app'),
        {
          path: '.gitignore',
          content: `*.xcodeproj/\nInfo.plist\n${DEBUG_INFO_PLIST}\n${WATCH_ENTITLEMENTS}\nbuild/\n${DEVICE_BUILD_DIR}/\nDerivedData/\nxcuserdata/\n.wear/orig/\n`,
        },
      ]),
    )
  },
  buildCommands: (ctx, options: TargetOptions = {}) => {
    const name = targetName(ctx)
    if (options.release) {
      if (options.device) {
        throw new Error(
          '--release builds for App Store Connect and cannot be combined with --device; use --device without --release for a real watch.',
        )
      }
      return releaseCommands({
        name,
        scheme: containerName(ctx),
        teamId: requireTeamId(ctx, 'A release build'),
        releaseDir: RELEASE_DIR,
        jobsArgs: parallelJobsArgs(),
        env: options.env ?? process.env,
      })
    }
    const configuration = options.measure ? 'Measure' : 'Debug'
    if (options.device) {
      return [
        { command: 'xcodegen', args: ['generate'] },
        deviceXcodebuild(ctx, 'generic/platform=watchOS', targetName(ctx), configuration),
      ]
    }
    return [
      { command: 'xcodegen', args: ['generate'] },
      {
        command: 'xcodebuild',
        args: [
          '-project',
          `${name}.xcodeproj`,
          '-scheme',
          name,
          ...(options.measure ? ['-configuration', 'Measure'] : []),
          '-destination',
          'generic/platform=watchOS Simulator',
          // Deterministic output path so `wear run` can find the .app
          // (the default DerivedData location is per-user and hashed).
          '-derivedDataPath',
          'build',
          ...parallelJobsArgs(),
          'build',
        ],
      },
    ]
  },
  runCommands: async (ctx, deps, options: TargetOptions = {}) => {
    const name = targetName(ctx)
    const bundleId = watchAppBundleId(ctx)
    const launch = options.launch
    if (options.device) {
      requireTeamId(ctx)
      const listed = await deps.capture('xcrun', DEVICECTL_LIST_ARGS)
      if (listed.code !== 0) {
        throw new Error('"xcrun devicectl list devices" failed — is Xcode 15 or later installed?')
      }
      const watch = pickPhysicalWatch(
        parseDevicectlDevices(listed.stdout).filter(
          d => options.deviceId === undefined || d.id === options.deviceId,
        ),
        typeof options.device === 'string' ? options.device : undefined,
      )
      // With the phone link the iPhone app that carries the watch app is built
      // and installed too. A missing iPhone does not fail the watch run.
      const phoneLink =
        resolveCapabilities(ctx.config, ctx.plugins).phoneLink && phoneAppGenerated(ctx.config)
      const phone = phoneLink ? pickPhysicalPhone(parseDevicectlDevices(listed.stdout)) : undefined
      const phoneSteps: CommandSpec[] = phone
        ? [
            deviceXcodebuild(ctx, 'generic/platform=iOS', containerName(ctx)),
            {
              command: 'xcrun',
              args: [
                'devicectl',
                'device',
                'install',
                'app',
                '--device',
                phone.id,
                `${DEVICE_BUILD_DIR}/Build/Products/Debug-iphoneos/${name}.app`,
              ],
            },
          ]
        : []
      const phoneNote =
        phoneLink && !phone
          ? 'The iPhone app was not installed: no connected iPhone with Developer Mode on was found. ' +
            'Connect the iPhone that is paired with the watch, then run this again.'
          : undefined
      const build: CommandSpec = { ...deviceXcodebuild(ctx, `id=${watch.udid}`), stage: 'build' }
      const install: CommandSpec = {
        command: 'xcrun',
        args: [
          'devicectl',
          'device',
          'install',
          'app',
          '--device',
          watch.id,
          `${DEVICE_BUILD_DIR}/Build/Products/Debug-watchos/${name}.app`,
        ],
        stage: 'install',
        announce: COPY_TO_WATCH_LINE,
        retry: installRetry,
      }
      const start: CommandSpec = {
        stage: 'start',
        ...(launch
          ? {
              // Streams the app's standard output until it exits; the
              // variables reach the app's process environment.
              command: 'xcrun',
              args: [
                'devicectl',
                'device',
                'process',
                'launch',
                ...(launch.console ? ['--console'] : []),
                '--terminate-existing',
                '-e',
                JSON.stringify(launch.env),
                '--device',
                watch.id,
                bundleId,
              ],
              stream: launch.console === true,
              launch: true,
            }
          : {
              command: 'xcrun',
              args: [
                'devicectl',
                'device',
                'process',
                'launch',
                '--terminate-existing',
                '--device',
                watch.id,
                bundleId,
              ],
            }),
      }
      if (phoneNote) {
        start.note = phoneNote
      }
      const plan: CommandSpec[] = [
        { command: 'xcodegen', args: ['generate'] },
        build,
        install,
        ...phoneSteps,
        start,
      ]
      return plan
    }
    const list = await deps.capture('xcrun', ['simctl', 'list', 'devices', 'available', '--json'])
    if (list.code !== 0) {
      throw new Error('"xcrun simctl list" failed — is Xcode installed with the watchOS platform?')
    }
    const simulator = pickWatchSimulator(list.stdout)
    if (!simulator) {
      throw new Error(
        'No watchOS simulator available. Add one in Xcode > Settings > Components, or Window > Devices and Simulators.',
      )
    }

    const specs: CommandSpec[] = [
      { command: 'xcodegen', args: ['generate'] },
      {
        stage: 'build',
        command: 'xcodebuild',
        args: [
          '-project',
          `${name}.xcodeproj`,
          '-scheme',
          name,
          '-destination',
          `platform=watchOS Simulator,id=${simulator.udid}`,
          // A development launch must never run a Release build, which has no channel.
          ...(launch ? ['-configuration', 'Debug'] : []),
          '-derivedDataPath',
          'build',
          ...parallelJobsArgs(),
          'build',
        ],
      },
    ]
    if (simulator.state !== 'Booted') {
      specs.push({ command: 'xcrun', args: ['simctl', 'boot', simulator.udid] })
    }
    const viewer = await simulatorViewer(deps)
    if (viewer) {
      specs.push({ command: 'open', args: [viewer.app] })
    }
    specs.push(
      {
        stage: 'install',
        command: 'xcrun',
        args: [
          'simctl',
          'install',
          simulator.udid,
          `build/Build/Products/Debug-watchsimulator/${name}.app`,
        ],
      },
      launch
        ? {
            stage: 'start',
            // simctl passes variables named SIMCTL_CHILD_<name> to the app as <name>.
            command: 'xcrun',
            args: ['simctl', 'launch', '--terminate-running-process', simulator.udid, bundleId],
            env: Object.fromEntries(
              Object.entries(launch.env).map(([name, value]) => [`SIMCTL_CHILD_${name}`, value]),
            ),
            launch: true,
          }
        : { command: 'xcrun', args: ['simctl', 'launch', simulator.udid, bundleId] },
    )
    specs[specs.length - 1].note = viewer
      ? viewer.note
      : `The app runs on the simulator "${simulator.name}", which has no window: this Xcode has neither Simulator nor Device Hub at its usual place.`
    return specs
  },
  measureSummary: ctx => [
    `Measure build: platforms/watchos/${DEVICE_BUILD_DIR}/Build/Products/Measure-watchos/${targetName(ctx)}.app, or platforms/watchos/build/Build/Products/Measure-watchsimulator/${targetName(ctx)}.app without --device`,
    'It carries the recorder; install it with devicectl, or run packages/cli/scripts/measure-watchos.mjs in a checkout of wear.js.',
  ],
  releaseSummary: ctx => [
    `Exported to platforms/watchos/${RELEASE_DIR}/export`,
    ...(resolveCapabilities(ctx.config, ctx.plugins).phoneLink
      ? phoneAppGenerated(ctx.config)
        ? ['The archive is the iPhone app that carries the watch app.']
        : [
            'phoneLink.phoneApp is "external": the archive is the watch app in an empty container, which the App Store does not take for a watch app with a phone app. Archive your iPhone app with this watch app embedded instead.',
          ]
      : []),
    'Upload it with Transporter, the Organizer in Xcode, or "xcrun altool --upload-app"; see https://developer.apple.com/help/app-store-connect/manage-builds/upload-builds',
  ],
  listDevices: async deps => {
    const listed = await deps.capture('xcrun', DEVICECTL_LIST_ARGS)
    if (listed.code !== 0) {
      return []
    }
    return parseDevicectlDevices(listed.stdout)
      .filter(d => d.platform === 'watchOS')
      .map((d): DeviceListing => ({
        platform: 'watchos',
        name: d.name,
        kind: d.physical ? 'physical' : 'simulator',
        state: describeWatch(d),
        id: d.physical ? d.id : d.udid,
      }))
  },
  tools: [
    { command: 'xcodebuild', hint: 'Xcode — https://developer.apple.com/xcode/' },
    { command: 'xcodegen', hint: 'XcodeGen — brew install xcodegen' },
  ],
  notes: [
    'watchOS has no WKWebView and no JavaScriptCore, so the shell runs your bundled app in a vendored QuickJS engine (bundled scripts only — no downloaded code).',
    '"wear build watchos --release" archives the iOS container that holds the watch app and exports it for App Store Connect (set watchos.teamId first); the app is uploaded separately.',
    '"wear run watchos" builds, boots a watch simulator, installs, and launches; "wear run watchos --device" does the same on a paired Apple Watch (set watchos.teamId first). Use "wear open watchos" for Xcode.',
  ],
}
