import * as fs from 'fs'
import * as path from 'path'
import type { GeneratedFile, PlatformContext, PlatformDefinition } from './types'
import { bridgingHeader, wearShimC, wearShimH } from './watchos-shim'
import {
  renderModelSwift,
  renderTreeViewSwift,
  wearAppSwift,
  wearRuntimeSwift,
} from './watchos-swift'
import { makeBootstrapJs } from './shell-bootstrap'

const targetName = (ctx: PlatformContext): string =>
  ctx.config.appName.replace(/[^a-zA-Z0-9]/g, '') || 'App'

const projectYml = (ctx: PlatformContext): string => {
  const bundleId = ctx.config.watchos?.bundleId ?? ctx.config.appId.toLowerCase()
  const deploymentTarget = ctx.config.watchos?.deploymentTarget ?? '9.0'
  const name = targetName(ctx)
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
`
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
    { path: 'Sources/WearRuntime.swift', content: wearRuntimeSwift },
    { path: 'Sources/RenderTreeView.swift', content: renderTreeViewSwift },
    { path: 'Sources/WearShim.h', content: wearShimH },
    { path: 'Sources/WearShim.c', content: wearShimC },
    { path: 'Sources/WearBridging.h', content: bridgingHeader },
    { path: 'Resources/bootstrap.js', content: makeBootstrapJs('watchos') },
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
          'build',
        ],
      },
    ]
  },
  runCommands: () => [],
  tools: [
    { command: 'xcodebuild', hint: 'Xcode — https://developer.apple.com/xcode/' },
    { command: 'xcodegen', hint: 'XcodeGen — brew install xcodegen' },
  ],
  notes: [
    'watchOS has no WKWebView and no JavaScriptCore, so the shell runs your bundled app in a vendored QuickJS engine (bundled scripts only — no downloaded code).',
    'Run "wear build watchos" to generate the Xcode project, then open it in Xcode to run on a simulator or paired watch.',
  ],
}
