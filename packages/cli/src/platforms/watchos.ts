import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'
import type {
  CommandSpec,
  DeviceListing,
  GeneratedFile,
  PlatformContext,
  PlatformDefinition,
  TargetOptions,
} from './types'
import {
  DEVICECTL_LIST_ARGS,
  describeWatch,
  parseDevicectlDevices,
  pickPhysicalPhone,
  pickPhysicalWatch,
} from './watchos-device'
import { bridgingHeader, wearShimC, wearShimH } from './watchos-shim'
import { wearDevChannelSwift } from './watchos-devchannel'
import {
  appPluginsSwift,
  renderModelSwift,
  renderTreeSwift,
  renderTreeViewSwift,
  wearAppSwiftFor,
  wearRuntimeSwift,
  wearSnapshotSwift,
} from './watchos-swift'
import { renderInteractionUITestsSwift, renderTreeDecodeTestsSwift } from './watchos-swift-tests'
import { wearPolicySwift, wearPolicyTestsSwift } from './watchos-policy'
import { wearHealthModelSwift, wearHealthSwift } from './watchos-health'
import { wearNotificationsSwift } from './watchos-notifications'
import { wearMotionSwift } from './watchos-motion'
import { wearLocationSwift } from './watchos-location'
import { wearSpeechSwift } from './watchos-speech'
import { wearSignInSwift } from './watchos-signin'
import { wearAttestationSwift } from './watchos-attestation'
import { wearSessionsSwift } from './watchos-sessions'
import { companionAppSwift, companionPhoneLinkSwift, wearPhoneLinkSwift } from './watchos-phonelink'
import { ConfigError, requireHealthUsageDescriptions, type WearConfig } from '../config'
import { resolveCapabilities, type ShellCapabilities } from './capabilities'
import { assetFiles } from '../assets'
import { DEV_BUNDLE_MARKER, devBundleMessage, withGeneratedMarkers } from './marker'
import { makeBootstrapJs } from './shell-bootstrap'
import { resolveIcon } from './icon'
import { releaseCommands } from './watchos-release'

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

/**
 * xcodebuild for a real watch: automatic signing with the configured team
 * only, allowed to register the watch with that team and create its
 * profile (Apple's automatic-signing flow, run from the command line).
 */
const deviceXcodebuild = (
  ctx: PlatformContext,
  destination: string,
  scheme = targetName(ctx),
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
      'Debug',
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

/**
 * The required-reason APIs the watch app's generated code uses, with Apple's
 * reason codes
 * (developer.apple.com/documentation/bundleresources/app-privacy-configuration/nsprivacyaccessedapitypes/nsprivacyaccessedapitypereasons):
 * - system boot time, 35F9.1 (elapsed time between events in the app): the
 *   render view times how long a scroll position holds with
 *   ProcessInfo.systemUptime;
 * - system boot time, 8FFB.1 (absolute timestamps of events in the app): the
 *   motion handler turns Core Motion's time-since-boot stamps into dates;
 * - user defaults, CA92.1 (data only the app itself reads): the storage
 *   handler's values, and the notification categories the notifications
 *   handler registers.
 * Code that only debug builds compile (the development channel) is not listed.
 */
export const watchAccessedApiTypes = (capabilities: ShellCapabilities): AccessedApiType[] => [
  {
    category: 'NSPrivacyAccessedAPICategorySystemBootTime',
    reasons: ['35F9.1', ...(capabilities.motion ? ['8FFB.1'] : [])],
  },
  ...(capabilities.storage || capabilities.notifications
    ? [{ category: 'NSPrivacyAccessedAPICategoryUserDefaults', reasons: ['CA92.1'] }]
    : []),
]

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

/** A YAML double-quoted scalar (JSON string syntax is valid YAML). */
export const yamlString = (value: string): string => JSON.stringify(value)

/** The entitlements file XcodeGen writes for the watch app when a capability needs entitlements. */
const WATCH_ENTITLEMENTS = 'Watch.entitlements'

/** Entitlements of the watch app, one block of YAML properties per capability. */
const entitlementProperties = (capabilities: ShellCapabilities, config: WearConfig): string[] => [
  ...(capabilities.health
    ? ['com.apple.developer.healthkit: true', 'com.apple.developer.healthkit.access: []']
    : []),
  ...(capabilities.notifications
    ? ['com.apple.developer.usernotifications.time-sensitive: true']
    : []),
  // Rewritten to production by the export for distribution.
  ...(capabilities.push ? ['aps-environment: development'] : []),
  // Sign in with Apple only when asked for: a build for a real watch fails
  // unless the App ID has the capability, and web sign-in does not need it.
  ...(capabilities.signIn && config.watchos?.signInWithApple === true
    ? ['com.apple.developer.applesignin: [Default]']
    : []),
]

/** The app-owned XcodeGen spec that project.yml includes when it exists, in platforms/watchos. */
export const APP_YML = 'app.yml'

/**
 * The Release-only check of the bundled script: a Release build of a
 * development bundle fails with an error Xcode shows. Debug builds skip it.
 */
export const releaseBundleCheckScript = `if [ "$CONFIGURATION" = "Release" ]; then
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
  const deploymentTarget = ctx.config.watchos?.deploymentTarget ?? '9.0'
  const name = targetName(ctx)
  // The configured team signs every target, so running from Xcode uses it
  // too instead of whichever signed-in account Xcode would choose.
  const teamId = ctx.config.watchos?.teamId
  const team = teamId ? `      DEVELOPMENT_TEAM: ${teamId}\n` : ''
  // HealthKit: the capability (entitlement), both usage descriptions, which App
  // Review requires and the permission prompt shows, and the background mode
  // that keeps a workout session running with the app out of front.
  // Added only when the health capability is on.
  const health = resolveCapabilities(ctx.config).health
  if (health) requireHealthUsageDescriptions(ctx.config)
  const healthUsage = health
    ? `        NSHealthShareUsageDescription: ${yamlString(ctx.config.watchos?.healthShareUsageDescription ?? '')}
        NSHealthUpdateUsageDescription: ${yamlString(ctx.config.watchos?.healthUpdateUsageDescription ?? '')}
`
    : ''
  // Background modes: the extended runtime session type for sessions, and
  // workout-processing for health, each once.
  const backgroundModes: string[] = []
  if (resolveCapabilities(ctx.config).sessions) {
    const sessionType = ctx.config.watchos?.sessionType
    if (!sessionType) {
      throw new ConfigError(
        'capabilities.sessions needs watchos.sessionType for watchOS: one of self-care, mindfulness, physical-therapy, chosen by what the app is for',
      )
    }
    backgroundModes.push(sessionType)
  }
  if (health) backgroundModes.push('workout-processing')
  // Core Motion: the motion permission prompt shows this text, and the app
  // crashes on the first pedometer or altimeter call without it.
  const motionText = ctx.config.watchos?.motionUsageDescription
  if (
    resolveCapabilities(ctx.config).motion &&
    (typeof motionText !== 'string' || motionText.trim() === '')
  ) {
    throw new ConfigError(
      'capabilities.motion needs watchos.motionUsageDescription: the text the motion permission prompt shows',
    )
  }
  const motionUsage = resolveCapabilities(ctx.config).motion
    ? `        NSMotionUsageDescription: ${yamlString(motionText ?? '')}\n`
    : ''
  // Core Location: the location permission prompt shows this text.
  const locationText = ctx.config.watchos?.locationUsageDescription
  if (
    resolveCapabilities(ctx.config).location &&
    (typeof locationText !== 'string' || locationText.trim() === '')
  ) {
    throw new ConfigError(
      'capabilities.location needs watchos.locationUsageDescription: the text the location permission prompt shows',
    )
  }
  const locationUsage = resolveCapabilities(ctx.config).location
    ? `        NSLocationWhenInUseUsageDescription: ${yamlString(locationText ?? '')}\n`
    : ''
  const healthInfo = `${locationUsage}${motionUsage}${healthUsage}${
    backgroundModes.length > 0
      ? `        WKBackgroundModes:\n${backgroundModes.map(mode => `          - ${mode}\n`).join('')}`
      : ''
  }`
  // Phone link: the watch app declares the iPhone app that carries it and keeps
  // running without it, and the container becomes a real iPhone app (the
  // sample companion) instead of an empty wrapper.
  const phoneLink = resolveCapabilities(ctx.config).phoneLink
  const watchKind = phoneLink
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
  const entitlements = entitlementProperties(resolveCapabilities(ctx.config), ctx.config)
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
targets:
  ${name}:
    type: application
    platform: watchOS
    deploymentTarget: '${deploymentTarget}'
    sources:
      - Sources
      # App-owned native code; "wear sync" never overwrites it.
      - Native
      - path: Vendor/quickjs
        includes: ['*.c', '*.h']
      - path: Resources
        buildPhase: resources
      # App icon set (AppIcon) and the catalog it lives in.
      - path: Assets.xcassets
        buildPhase: resources
      # Folder reference so the bundle keeps the app/ subdirectory.
      - path: app
        type: folder
        buildPhase: resources
    preBuildScripts:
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
${watchKind}        ITSAppUsesNonExemptEncryption: ${encryption}
        UILaunchScreen: {}
${healthInfo}  ${name}UITests:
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
    dependencies:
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

/** The vendored QuickJS sources shipped inside the CLI package. */
const quickjsAssetDir = (): string => path.join(__dirname, '..', '..', 'assets', 'quickjs')

/** The release the vendored sources come from; the engine reports it as its version. */
export const quickjsVersion = (): string =>
  fs.readFileSync(path.join(quickjsAssetDir(), 'VERSION'), 'utf8').trim()

const quickjsFiles = (): GeneratedFile[] =>
  fs
    .readdirSync(quickjsAssetDir())
    .filter(
      name =>
        name.endsWith('.c') || name.endsWith('.h') || name === 'LICENSE' || name === 'VERSION',
    )
    .map(name => ({
      path: `Vendor/quickjs/${name}`,
      content: fs.readFileSync(path.join(quickjsAssetDir(), name)),
    }))

export const watchosPlatform: PlatformDefinition = {
  name: 'watchos',
  displayName: 'Apple watchOS',
  // Xcode, xcodebuild and the watchOS SDK exist on macOS only.
  hosts: ['darwin'],
  docsUrl: 'https://developer.apple.com/documentation/watchos-apps',
  appAssetDir: 'app',
  generate: ctx =>
    withGeneratedMarkers([
      { path: 'project.yml', content: projectYml(ctx) },
      { path: 'Sources/WearApp.swift', content: wearAppSwiftFor(resolveCapabilities(ctx.config)) },
      { path: 'Sources/RenderTree.swift', content: renderTreeSwift },
      { path: 'Sources/WearPolicy.swift', content: wearPolicySwift },
      { path: 'Sources/RenderModel.swift', content: renderModelSwift },
      {
        path: 'Sources/WearRuntime.swift',
        content: wearRuntimeSwift(resolveCapabilities(ctx.config), ctx.config.network?.allow ?? []),
      },
      { path: 'Sources/WearSnapshot.swift', content: wearSnapshotSwift },
      // HealthKit exists only in these two files, and only with the capability on;
      // `wear sync` deletes them when it is turned off again.
      ...(resolveCapabilities(ctx.config).health
        ? [
            { path: 'Sources/WearHealthModel.swift', content: wearHealthModelSwift },
            { path: 'Sources/WearHealth.swift', content: wearHealthSwift },
          ]
        : []),
      // The extended runtime session and the plugin calls; only with the capability.
      ...(resolveCapabilities(ctx.config).sessions
        ? [{ path: 'Sources/WearSessions.swift', content: wearSessionsSwift }]
        : []),
      // Core Motion and the plugin calls; only with the capability.
      ...(resolveCapabilities(ctx.config).motion
        ? [{ path: 'Sources/WearMotion.swift', content: wearMotionSwift }]
        : []),
      // Core Location and the plugin calls; only with the capability.
      ...(resolveCapabilities(ctx.config).location
        ? [{ path: 'Sources/WearLocation.swift', content: wearLocationSwift }]
        : []),
      // The speech synthesizer, the tone player and the plugin calls; only with the capability.
      ...(resolveCapabilities(ctx.config).speech
        ? [{ path: 'Sources/WearSpeech.swift', content: wearSpeechSwift }]
        : []),
      // Sign in with Apple, the web session and the plugin calls; only with the
      // capability. Sign in with Apple runs only with watchos.signInWithApple.
      ...(resolveCapabilities(ctx.config).signIn
        ? [
            {
              path: 'Sources/WearSignIn.swift',
              content: wearSignInSwift(ctx.config.watchos?.signInWithApple === true),
            },
          ]
        : []),
      // App Attest, DeviceCheck and the plugin calls; only with the capability.
      // No entitlement: the app uses the sandbox service in development and
      // the production service once distributed.
      ...(resolveCapabilities(ctx.config).attestation
        ? [{ path: 'Sources/WearAttestation.swift', content: wearAttestationSwift }]
        : []),
      // The notification center's delegate and the plugin calls; only with the capability.
      ...(resolveCapabilities(ctx.config).notifications
        ? [
            {
              path: 'Sources/WearNotifications.swift',
              content: wearNotificationsSwift(resolveCapabilities(ctx.config).push),
            },
          ]
        : []),
      // The watch side of the phone link, the iPhone app that carries the watch app,
      // and its icon; only with the capability, and `wear sync` deletes the managed
      // ones when it is turned off. The sample app is app-owned, so it stays.
      ...(resolveCapabilities(ctx.config).phoneLink
        ? [
            { path: 'Sources/WearPhoneLink.swift', content: wearPhoneLinkSwift },
            { path: 'Companion/WearPhoneLink.swift', content: companionPhoneLinkSwift },
            { path: 'Companion/CompanionApp.swift', content: companionAppSwift, scaffold: true },
            {
              path: 'Companion/PrivacyInfo.xcprivacy',
              content: privacyManifest(companionAccessedApiTypes()),
            },
            {
              path: 'Companion/Assets.xcassets/Contents.json',
              content: `${JSON.stringify({ info: { author: 'xcode', version: 1 } }, null, 2)}\n`,
            },
            {
              path: 'Companion/Assets.xcassets/AppIcon.appiconset/Contents.json',
              content: `${JSON.stringify(
                {
                  images: [
                    {
                      filename: 'icon.png',
                      idiom: 'universal',
                      platform: 'ios',
                      size: '1024x1024',
                    },
                  ],
                  info: { author: 'xcode', version: 1 },
                },
                null,
                2,
              )}\n`,
            },
            {
              path: 'Companion/Assets.xcassets/AppIcon.appiconset/icon.png',
              content: resolveIcon(ctx).png,
            },
          ]
        : []),
      { path: 'Native/AppPlugins.swift', content: appPluginsSwift, scaffold: true },
      { path: 'Sources/RenderTreeView.swift', content: renderTreeViewSwift },
      { path: 'Sources/WearShim.h', content: wearShimH },
      { path: 'Sources/WearShim.c', content: wearShimC },
      { path: 'Sources/WearBridging.h', content: bridgingHeader },
      { path: 'Resources/bootstrap.js', content: makeBootstrapJs('watchos') },
      { path: 'Sources/WearDevChannel.swift', content: wearDevChannelSwift },
      {
        path: 'Resources/PrivacyInfo.xcprivacy',
        content: privacyManifest(watchAccessedApiTypes(resolveCapabilities(ctx.config))),
      },
      {
        path: 'Assets.xcassets/Contents.json',
        content: `${JSON.stringify({ info: { author: 'xcode', version: 1 } }, null, 2)}\n`,
      },
      {
        path: 'Assets.xcassets/AppIcon.appiconset/Contents.json',
        content: `${JSON.stringify(
          {
            images: [
              { filename: 'icon.png', idiom: 'universal', platform: 'watchos', size: '1024x1024' },
            ],
            info: { author: 'xcode', version: 1 },
          },
          null,
          2,
        )}\n`,
      },
      { path: 'Assets.xcassets/AppIcon.appiconset/icon.png', content: resolveIcon(ctx).png },
      {
        // It drives the starter screen, so it is the app's to change: created
        // once, never overwritten.
        path: 'UITests/RenderInteractionUITests.swift',
        content: renderInteractionUITestsSwift,
        scaffold: true,
      },
      { path: 'UnitTests/RenderTreeDecodeTests.swift', content: renderTreeDecodeTestsSwift },
      { path: 'UnitTests/WearPolicyTests.swift', content: wearPolicyTestsSwift },
      ...quickjsFiles(),
      ...assetFiles(ctx, 'app'),
      {
        path: '.gitignore',
        content: `*.xcodeproj/\nInfo.plist\n${DEBUG_INFO_PLIST}\n${WATCH_ENTITLEMENTS}\nbuild/\n${DEVICE_BUILD_DIR}/\nDerivedData/\nxcuserdata/\n.wear/orig/\n`,
      },
    ]),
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
    if (options.device) {
      return [
        { command: 'xcodegen', args: ['generate'] },
        deviceXcodebuild(ctx, 'generic/platform=watchOS'),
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
      const phoneLink = resolveCapabilities(ctx.config).phoneLink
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
      const plan: CommandSpec[] = [
        { command: 'xcodegen', args: ['generate'] },
        deviceXcodebuild(ctx, `id=${watch.udid}`),
        {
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
        },
        ...phoneSteps,
        launch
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
            },
      ]
      if (phoneNote) {
        plan[plan.length - 1].note = phoneNote
      }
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
    specs.push(
      { command: 'open', args: ['-a', 'Simulator'] },
      {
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
    return specs
  },
  releaseSummary: ctx => [
    `Exported to platforms/watchos/${RELEASE_DIR}/export`,
    ...(resolveCapabilities(ctx.config).phoneLink
      ? ['The archive is the iPhone app that carries the watch app.']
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
