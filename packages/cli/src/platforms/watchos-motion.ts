/**
 * Swift source of the Motion plugin on watchOS, generated into the shell only
 * when `capabilities.motion` is on. One CMMotionManager serves the axis
 * sensors (Apple advises a single manager per app); steps come from
 * CMPedometer and altitude from CMAltimeter. Acceleration stays in g: the
 * JavaScript side converts it.
 */

import { readRepoPluginFile } from './native-files'

export const wearMotionSwift = readRepoPluginFile('motion', 'watchos/WearMotion.swift')
