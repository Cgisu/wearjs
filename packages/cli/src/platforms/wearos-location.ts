/**
 * Kotlin sources of the Location plugin on Wear OS, generated into the shell
 * only when `capabilities.location` is on: the pure model (argument parsing,
 * accuracy to interval, position JSON, permission state, messages) with its
 * JVM tests, and the fused location provider source behind the `Location`
 * handler.
 */

import { SHELL_PACKAGE } from './wearos-kotlin'
import { readRepoPluginFile, withKotlinPackage } from './native-files'

/** The model: no Android classes, so it runs in plain JVM tests (org.json only). */
export const wearLocationModelKt = (packageName: string = SHELL_PACKAGE): string =>
  withKotlinPackage(readRepoPluginFile('location', 'wearos/WearLocationModel.kt'), packageName)

export const wearLocationModelTestKt = (packageName: string = SHELL_PACKAGE): string =>
  withKotlinPackage(
    readRepoPluginFile('location', 'wearos/tests/WearLocationModelTest.kt'),
    packageName,
  )

/** The fused location provider source: permission, one-shot fixes, updates that follow the app's phase. */
export const wearLocationKt = (packageName: string = SHELL_PACKAGE): string =>
  withKotlinPackage(readRepoPluginFile('location', 'wearos/WearLocationSource.kt'), packageName)
