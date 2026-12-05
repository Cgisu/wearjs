/**
 * C sources bridging Swift and the vendored QuickJS engine. One funnel
 * function (`__wearHost`) multiplexes every host operation so the C surface
 * stays tiny; all logic lives in Swift.
 */

import { readNativeFile } from './native-files'

export const wearShimH = readNativeFile('watchos/Sources/WearShim.h')

export const wearShimC = readNativeFile('watchos/Sources/WearShim.c')

/**
 * The vendored QuickJS compiled with the shim's access to its job queue
 * (`#include "quickjs.c"`); a project compiles it in place of `quickjs.c`.
 */
export const wearQuickJsC = readNativeFile('watchos/Sources/WearQuickJS.c')

export const bridgingHeader = readNativeFile('watchos/Sources/WearBridging.h')
