/**
 * Swift source of the Location plugin on watchOS, generated into the shell
 * only when `capabilities.location` is on. Two CLLocationManager instances,
 * both created on the main thread with their delegate there: one for the
 * running updates and one for the one-shot getCurrentPosition calls, so a
 * single position never disturbs the updates. The one-shot manager uses
 * startUpdatingLocation with a deadline of the call's own instead of
 * requestLocation, whose internal timeout would conflict with timeoutMs.
 */

import { readRepoPluginFile } from './native-files'

export const wearLocationSwift = readRepoPluginFile('location', 'watchos/WearLocation.swift')
