/**
 * Kotlin sources of the Health plugin on Wear OS, generated into the shell only
 * when `capabilities.health` is on: Health Services for a workout and for
 * heart-rate readings, the foreground service that owns a workout, the pure
 * model and its JVM tests.
 */

import { SHELL_PACKAGE } from './wearos-kotlin'
import { readRepoPluginFile, withKotlinPackage } from './native-files'

/** Names, permissions by API level, value shapes and the workout state machine; no Android classes beyond org.json. */
export const wearHealthModelKt = (packageName: string = SHELL_PACKAGE): string =>
  withKotlinPackage(readRepoPluginFile('health', 'wearos/WearHealthModel.kt'), packageName)

/** Health Services source and the workout foreground service. */
export const wearHealthKt = (packageName: string = SHELL_PACKAGE): string =>
  withKotlinPackage(readRepoPluginFile('health', 'wearos/WearHealth.kt'), packageName)

/** JVM tests of the model. */
export const wearHealthModelTestKt = (packageName: string = SHELL_PACKAGE): string =>
  withKotlinPackage(
    readRepoPluginFile('health', 'wearos/tests/WearHealthModelTest.kt'),
    packageName,
  )
