/**
 * C sources bridging Swift and the vendored QuickJS engine. One funnel
 * function (`__wearHost`) multiplexes every host operation so the C surface
 * stays tiny; all logic lives in Swift.
 */

import { readNativeFile } from './native-files'

export const wearShimH = readNativeFile('watchos/Sources/WearShim.h')

export const wearShimC = readNativeFile('watchos/Sources/WearShim.c')

export const bridgingHeader = readNativeFile('watchos/Sources/WearBridging.h')
