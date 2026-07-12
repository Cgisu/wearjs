import * as fs from 'fs'
import * as path from 'path'
import type { CommandSpec, GeneratedFile, PlatformContext, PlatformDefinition } from './types'
import { bridgingHeader, wearShimC, wearShimH } from './watchos-shim'
import {
  renderModelSwift,
  renderTreeViewSwift,
  wearAppSwift,
  wearRuntimeSwift,
} from './watchos-swift'
import { renderInteractionUITestsSwift } from './watchos-swift-tests'
import { makeBootstrapJs } from './shell-bootstrap'

const targetName = (ctx: PlatformContext): string =>
  ctx.config.appName.replace(/[^a-zA-Z0-9]/g, '') || 'App'

const projectYml = (ctx: PlatformContext): string => {
  const bundleId = ctx.config.watchos?.bundleId ?? ctx.config.appId.toLowerCase()
  const deploymentTarget = ctx.config.watchos?.deploymentTarget ?? '9.0'
  const name = targetName(ctx)
  // HealthKit requires a usage-description string or the app is rejected;
  // added only when the health capability is on.
  const healthUsage = ctx.config.capabilities?.health
    ? `        NSHealthShareUsageDescription: ${ctx.config.appName} reads your heart rate during workouts.\n`
    : ''
  return `name: ${name}
options:
  bundleIdPrefix: ${bundleId.split('.').slice(0, -1).join('.') || bundleId}
targets:
  ${name}:
    type: application
    platform: watchOS
    deploymentTarget: '${deploymentTarget}'
    sources:
      - Sources
      - path: Vendor/quickjs
        includes: ['*.c', '*.h']
      - path: Resources
        buildPhase: resources
      # Folder reference so the bundle keeps the app/ subdirectory.
      - path: app
        type: folder
        buildPhase: resources
    settings:
      PRODUCT_BUNDLE_IDENTIFIER: ${bundleId}
      SWIFT_OBJC_BRIDGING_HEADER: Sources/WearBridging.h
      # Xcode strips plain quotes from build settings; escape them so the
      # macro stays a C string literal.
      OTHER_CFLAGS: -DCONFIG_VERSION=\\"2024-01-13\\" -DCONFIG_BIGNUM -D_GNU_SOURCE
      HEADER_SEARCH_PATHS: Vendor/quickjs
    info:
      path: Info.plist
      properties:
        WKApplication: true
        # Independent watch app with no iOS companion.
        WKWatchOnly: true
        UILaunchScreen: {}
        NSAppTransportSecurity:
          NSAllowsLocalNetworking: true
${healthUsage}  ${name}UITests:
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
schemes:
  ${name}:
    build:
      targets:
        ${name}: all
        ${name}UITests: [test]
    test:
      targets:
        - ${name}UITests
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
  docsUrl: 'https://developer.apple.com/documentation/watchos-apps',
  appAssetDir: 'app',
  generate: ctx => [
    { path: 'project.yml', content: projectYml(ctx) },
    { path: 'Sources/WearApp.swift', content: wearAppSwift },
    { path: 'Sources/RenderModel.swift', content: renderModelSwift },
    {
      path: 'Sources/WearRuntime.swift',
      content: wearRuntimeSwift(ctx.config.capabilities?.health ?? false),
    },
    { path: 'Sources/RenderTreeView.swift', content: renderTreeViewSwift },
    { path: 'Sources/WearShim.h', content: wearShimH },
    { path: 'Sources/WearShim.c', content: wearShimC },
    { path: 'Sources/WearBridging.h', content: bridgingHeader },
    { path: 'Resources/bootstrap.js', content: makeBootstrapJs('watchos') },
    {
      path: 'UITests/RenderInteractionUITests.swift',
      content: renderInteractionUITestsSwift,
    },
    ...quickjsFiles(),
    { path: '.gitignore', content: '*.xcodeproj/\nInfo.plist\nbuild/\nDerivedData/\n' },
  ],
  manifests: () => [],
  buildCommands: ctx => {
    const name = targetName(ctx)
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
          'build',
        ],
      },
    ]
  },
  runCommands: async (ctx, deps) => {
    const name = targetName(ctx)
    const bundleId = ctx.config.watchos?.bundleId ?? ctx.config.appId.toLowerCase()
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
          '-derivedDataPath',
          'build',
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
      { command: 'xcrun', args: ['simctl', 'launch', simulator.udid, bundleId] },
    )
    return specs
  },
  tools: [
    { command: 'xcodebuild', hint: 'Xcode — https://developer.apple.com/xcode/' },
    { command: 'xcodegen', hint: 'XcodeGen — brew install xcodegen' },
  ],
  notes: [
    'watchOS has no WKWebView and no JavaScriptCore, so the shell runs your bundled app in a vendored QuickJS engine (bundled scripts only — no downloaded code).',
    '"wear run watchos" builds, boots a watch simulator, installs, and launches; use "wear open watchos" for Xcode.',
  ],
}
