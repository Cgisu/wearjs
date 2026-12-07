/**
 * C sources bridging a shell and the vendored QuickJS engine: Swift on
 * watchOS, and Kotlin through JNI on Wear OS when the project chooses QuickJS
 * there. One funnel function (`__wearHost`) multiplexes every host operation
 * so the C surface stays tiny; all logic lives in the shell.
 */

import * as fs from 'fs'
import * as path from 'path'
import { readNativeFile } from './native-files'
import type { GeneratedFile } from './types'

/** The vendored QuickJS sources shipped inside the CLI package. */
const quickjsAssetDir = (): string => path.join(__dirname, '..', '..', 'assets', 'quickjs')

/** The release the vendored sources come from; the engine reports it as its version. */
export const quickjsVersion = (): string =>
  fs.readFileSync(path.join(quickjsAssetDir(), 'VERSION'), 'utf8').trim()

/** The vendored sources, their license and their version, as released, under `folder`. */
export const quickjsFiles = (folder: string): GeneratedFile[] =>
  fs
    .readdirSync(quickjsAssetDir())
    .filter(
      name =>
        name.endsWith('.c') || name.endsWith('.h') || name === 'LICENSE' || name === 'VERSION',
    )
    .map(name => ({
      path: `${folder}/${name}`,
      content: fs.readFileSync(path.join(quickjsAssetDir(), name)),
    }))

export const wearShimH = readNativeFile('watchos/Sources/WearShim.h')

export const wearShimC = readNativeFile('watchos/Sources/WearShim.c')

/**
 * The vendored QuickJS compiled with the shim's access to its job queue
 * (`#include "quickjs.c"`); a project compiles it in place of `quickjs.c`.
 */
export const wearQuickJsC = readNativeFile('watchos/Sources/WearQuickJS.c')

export const bridgingHeader = readNativeFile('watchos/Sources/WearBridging.h')
