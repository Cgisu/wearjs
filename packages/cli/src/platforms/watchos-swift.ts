/**
 * Swift sources for the watchOS host shell: QuickJS runtime wrapper, the
 * render-tree model (Codable mirror of @wearjs/ui schema v1), and the
 * SwiftUI renderer.
 */

import { IMAGE_SRC_PATTERN } from '../assets'
import { readNativeFile, renderNativeFile } from './native-files'

/**
 * The app entry, with the app delegate, which every app has, and the hooks it
 * passes what the system hands the app outside the views to (WearAppEvents).
 */
export const wearAppSwiftFor = (): string => renderNativeFile('watchos/Sources/WearApp.swift')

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

/**
 * The signposts of the start and of the round trips (`WearPerf`), compiled
 * into every build. Foundation and os only, so the interval tests also run
 * for macOS.
 */
export const wearPerfSwift = readNativeFile('watchos/Sources/WearPerf.swift')

/**
 * The recorder of the measure build. The whole file is inside
 * `#if WEAR_MEASURE`, which only the `Measure` configuration sets, so every
 * other build compiles nothing from it.
 */
export const wearMeasureSwift = readNativeFile('watchos/Sources/WearMeasure.swift')

export const appPluginsSwift = readNativeFile('watchos/Native/AppPlugins.swift')

/**
 * The runtime, the same in every project: the network allow list, the
 * disabled plugins and the protocol versions come from the generated
 * constants (shell-constants.ts), and the plugins register through the
 * generated registry (shell-registry.ts).
 */
export const wearRuntimeSwift = (): string => renderNativeFile('watchos/Sources/WearRuntime.swift')

/// The decisions about a snapshot the JS app saved for a relaunch, and the
/// file it lives in. Foundation only, so the decisions can be compiled and run
/// without the engine or a UI.
export const wearSnapshotSwift = readNativeFile('watchos/Sources/WearSnapshot.swift')

/**
 * The holder of open requests (a request to open the app at a screen), which
 * the shell and the plugins submit to and the runtime offers to the script.
 * Foundation only, so the host tests run it.
 */
export const wearOpenSwift = readNativeFile('watchos/Sources/WearOpen.swift')

/** The renderer; the SF Symbol of each icon name is in the generated WearIconTable.swift. */
export const renderTreeViewSwift = readNativeFile('watchos/Sources/RenderTreeView.swift')
