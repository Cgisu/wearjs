/**
 * Kotlin sources of the Buttons plugin on Wear OS, generated into the shell
 * only when `capabilities.buttons` is on: the pure model (key codes, JSON)
 * with its JVM tests, and the source that reads the buttons through
 * androidx.wear:wear-input
 * (developer.android.com/training/wearables/user-input/physical-buttons).
 */

import { SHELL_PACKAGE } from './wearos-kotlin'
import { readRepoPluginFile, withKotlinPackage } from './native-files'

/** The model: no Android classes, so it runs in plain JVM tests (org.json only). */
export const wearButtonsModelKt = (packageName: string = SHELL_PACKAGE): string =>
  withKotlinPackage(readRepoPluginFile('buttons', 'wearos/WearButtonsModel.kt'), packageName)

export const wearButtonsModelTestKt = (packageName: string = SHELL_PACKAGE): string =>
  withKotlinPackage(
    readRepoPluginFile('buttons', 'wearos/tests/WearButtonsModelTest.kt'),
    packageName,
  )

/** The source behind the \`Buttons\` handler. */
export const wearButtonsKt = (packageName: string = SHELL_PACKAGE): string =>
  withKotlinPackage(readRepoPluginFile('buttons', 'wearos/WearButtonsSource.kt'), packageName)
