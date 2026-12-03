/**
 * Swift sources for the watchOS host shell: QuickJS runtime wrapper, the
 * render-tree model (Codable mirror of @wearjs/ui schema v1), and the
 * SwiftUI renderer.
 */

import { normalizeAllowList } from '../network-policy'
import {
  DEFAULT_CAPABILITIES,
  capabilityFlags,
  disabledPlugins,
  type ShellCapabilities,
} from './capabilities'
import { IMAGE_SRC_PATTERN } from '../assets'
import { swiftSymbolCases } from './icon-table'
import { readNativeFile, renderNativeFile } from './native-files'

/** What the app delegate is for, in the doc comment of its adaptor: one phrase per capability. */
const delegateDuties = (capabilities: ShellCapabilities): string =>
  [
    capabilities.health ? 'the recovery of an interrupted workout' : '',
    capabilities.phoneLink ? 'the background task a queued phone message wakes the app with' : '',
    capabilities.notifications ? 'the launch that gives the notification center its delegate' : '',
  ]
    .filter(Boolean)
    .join(', ')
    .replace(/, ([^,]*)$/, ' and $1')

/**
 * The app entry. The app delegate, which carries what the system hands the
 * app outside the views, exists with health, phoneLink or notifications on.
 */
export const wearAppSwiftFor = (capabilities: ShellCapabilities = DEFAULT_CAPABILITIES): string =>
  renderNativeFile('watchos/Sources/WearApp.swift', {
    flags: capabilityFlags(capabilities),
    tokens: { DELEGATE_DUTIES: delegateDuties(capabilities) },
  })

/**
 * The render-tree types the shell decodes, with the pure rules that go with
 * them (stack levels, slider and stepper numbers, image sources). The file
 * needs Foundation only, so the decoder unit tests (UnitTests/) also build
 * and run for macOS without a simulator.
 */
export const renderTreeSwift = renderNativeFile('watchos/Sources/RenderTree.swift', {
  tokens: { IMAGE_SRC_PATTERN: JSON.stringify(IMAGE_SRC_PATTERN) },
})

export const renderModelSwift = readNativeFile('watchos/Sources/RenderModel.swift')

export const appPluginsSwift = readNativeFile('watchos/Native/AppPlugins.swift')

export const wearRuntimeSwift = (
  capabilities: ShellCapabilities = DEFAULT_CAPABILITIES,
  allowedHosts: string[] = [],
): string =>
  renderNativeFile('watchos/Sources/WearRuntime.swift', {
    flags: capabilityFlags(capabilities),
    tokens: {
      NETWORK_ALLOW: JSON.stringify(normalizeAllowList(allowedHosts)),
      DISABLED_PLUGINS:
        disabledPlugins(capabilities).length === 0
          ? '[:]'
          : `[${disabledPlugins(capabilities)
              .map(
                ([plugin, capability]) =>
                  `${JSON.stringify(plugin)}: ${JSON.stringify(capability)}`,
              )
              .join(', ')}]`,
    },
  })

/// The decisions about a snapshot the JS app saved for a relaunch, and the
/// file it lives in. Foundation only, so the decisions can be compiled and run
/// without the engine or a UI.
export const wearSnapshotSwift = readNativeFile('watchos/Sources/WearSnapshot.swift')

export const renderTreeViewSwift = renderNativeFile('watchos/Sources/RenderTreeView.swift', {
  tokens: { ICON_CASES: swiftSymbolCases },
})
