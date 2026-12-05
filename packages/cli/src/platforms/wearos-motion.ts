/**
 * Kotlin sources of the Motion plugin on Wear OS, generated into the shell
 * only when `capabilities.motion` is on: the pure model (batching, step and
 * altitude baselines, clock conversion, JSON shapes) with its JVM tests, and
 * the SensorManager source behind the `Motion` handler.
 */

import { SHELL_PACKAGE } from './wearos-kotlin'
import { readRepoPluginFile, withKotlinPackage } from './native-files'

/** The model: no Android classes, so it runs in plain JVM tests (org.json only). */
export const wearMotionModelKt = (packageName: string = SHELL_PACKAGE): string =>
  withKotlinPackage(readRepoPluginFile('motion', 'wearos/WearMotionModel.kt'), packageName)

export const wearMotionModelTestKt = (packageName: string = SHELL_PACKAGE): string =>
  withKotlinPackage(
    readRepoPluginFile('motion', 'wearos/tests/WearMotionModelTest.kt'),
    packageName,
  )

/** The SensorManager source: availability, the permission, listeners that follow the app's phase. */
export const wearMotionKt = (packageName: string = SHELL_PACKAGE): string =>
  withKotlinPackage(readRepoPluginFile('motion', 'wearos/WearMotion.kt'), packageName)
