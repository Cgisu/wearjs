import { NATIVE_ICONS } from './icon-table'
import { swiftString } from './shell-constants'
import type { GeneratedFile, PlatformContext } from './types'
import { readPluginFile, type ResolvedPlugin } from '../plugins/resolved'
import { readWidgets, type WidgetContent, type WidgetEntry } from '../widgets'

/**
 * The widgetExtension host feature of watchOS: the app's widgets
 * (`<appDir>/widgets.ts`) as a widget extension inside the watch app, which
 * draws them without the app, and the app group through which the app hands
 * it their values.
 */

/** The folder of the extension's own sources in the platform project. */
const FOLDER = 'Widgets'

/** The app group of the watch app and its widget extension. */
export const appGroup = (appId: string): string => `group.${appId}`

/** `water` → `Water`: the widget's part of a type or class name. */
export const widgetTypeName = (id: string): string => id[0].toUpperCase() + id.slice(1)

const swiftContent = (content: WidgetContent): string => {
  const value = content as Partial<Record<string, string | number>>
  // The memberwise initializer takes them in this order.
  const given = ['label', 'text', 'unit', 'progress', 'endsAt', 'done']
    .filter(key => value[key] !== undefined)
    .map(key => {
      const part = value[key]!
      return `${key}: ${typeof part === 'string' ? swiftString(part) : String(part)}`
    })
  return `WearWidgetContent(${given.join(', ')})`
}

const swiftEntry = (entry: WidgetEntry): string => {
  const symbol = NATIVE_ICONS.find(icon => icon.name === entry.icon)?.sf
  return `    WearWidgetEntry(
      id: ${swiftString(entry.id)}, name: ${swiftString(entry.name)},
      description: ${swiftString(entry.description)},
      template: .${entry.template}, symbol: ${symbol === undefined ? 'nil' : swiftString(symbol)},
      tint: 0x${entry.tint.slice(1)}, sensitive: ${entry.sensitive},
      route: ${entry.open === undefined ? 'nil' : swiftString(entry.open.route)},
      params: ${swiftString(JSON.stringify(entry.open?.params ?? {}))},
      placeholder: ${swiftContent(entry.placeholder)}),
`
}

/** `Sources/WearWidgetsTable.swift`: a source of the app and of the extension. */
const tableSwift = (appId: string, entries: readonly WidgetEntry[]): string => `import Foundation

/// The widgets the app declares in widgets.ts.
enum WearWidgetsTable {
  /// The app group whose container the app and the widget extension share.
  static let group = ${swiftString(appGroup(appId))}

  static let entries: [WearWidgetEntry] = [
${entries.map(swiftEntry).join('')}  ]

  static func entry(_ id: String) -> WearWidgetEntry? {
    entries.first { $0.id == id }
  }
}
`

/** `Widgets/WearWidgetBundle.swift`: one widget type for each declared widget. */
const bundleSwift = (entries: readonly WidgetEntry[]): string => `import SwiftUI
import WidgetKit

@main
struct WearWidgetBundle: WidgetBundle {
  var body: some Widget {
${entries.map(entry => `    WearWidget${widgetTypeName(entry.id)}()\n`).join('')}  }
}
${entries
  .map(
    (entry, index) => `
struct WearWidget${widgetTypeName(entry.id)}: Widget {
  var body: some WidgetConfiguration { wearWidgetConfiguration(WearWidgetsTable.entries[${index}]) }
}
`,
  )
  .join('')}`

/** The files of the extension, and the table it shares with the app. */
export const widgetExtensionFiles = (
  ctx: PlatformContext,
  plugin: ResolvedPlugin,
  appId: string,
): GeneratedFile[] => {
  const entries = readWidgets(ctx.projectDir, ctx.config.appDir)
  return [
    { path: 'Sources/WearWidgetsTable.swift', content: tableSwift(appId, entries) },
    { path: `${FOLDER}/WearWidgetBundle.swift`, content: bundleSwift(entries) },
    {
      path: `${FOLDER}/WearWidgetViews.swift`,
      content: readPluginFile(plugin, 'native/watchos/extension/WearWidgetViews.swift'),
    },
  ]
}

/** The entitlement of the app group, as YAML properties. */
export const appGroupEntitlement = (appId: string): string =>
  `com.apple.security.application-groups: [${appGroup(appId)}]`

/**
 * The extension target of project.yml. Its bundle id starts with the watch
 * app's, and it has version keys of its own: the system refuses an extension
 * without them.
 */
export const widgetTargetYml = (target: {
  /** The watch app's target. */
  name: string
  watchId: string
  appId: string
  displayName: string
  deploymentTarget: string
  version: string
  build: string
  team: string
}): string => `  # The app's widgets on the watch face and in the Smart Stack
  # (developer.apple.com/documentation/widgetkit). The extension runs without the app.
  ${target.name}Widgets:
    type: app-extension
    platform: watchOS
    deploymentTarget: '${target.deploymentTarget}'
    sources:
      - ${FOLDER}
      - Sources/WearWidgetsStore.swift
      - Sources/WearWidgetsTable.swift
    settings:
      PRODUCT_BUNDLE_IDENTIFIER: ${target.watchId}.widgets
      SKIP_INSTALL: YES
      MARKETING_VERSION: ${target.version}
      CURRENT_PROJECT_VERSION: ${target.build}
${target.team}    entitlements:
      path: ${FOLDER}/Widgets.entitlements
      properties:
        ${appGroupEntitlement(target.appId)}
    info:
      path: ${FOLDER}/Info.plist
      properties:
        CFBundleDisplayName: ${target.displayName}
        CFBundleShortVersionString: $(MARKETING_VERSION)
        CFBundleVersion: $(CURRENT_PROJECT_VERSION)
        NSExtension:
          NSExtensionPointIdentifier: com.apple.widgetkit-extension
`
