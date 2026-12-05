/**
 * Kotlin sources of the Attestation plugin on Wear OS, generated into the
 * shell only when `capabilities.attestation` is on: the pure model (argument
 * checks, the error code to message mapping, the request hash, the calls
 * that wait, and the one retry after an invalid token provider) with its JVM
 * tests, and the source behind the `Attestation` handler, on the Play
 * Integrity standard API. Results carry integrity tokens; nothing in these
 * files logs them, and nothing is verified on the watch.
 */

import { SHELL_PACKAGE } from './wearos-kotlin'
import { readRepoPluginFile, withKotlinPackage } from './native-files'

/** The model: no Android classes, so it runs in plain JVM tests (org.json only). */
export const wearAttestationModelKt = (packageName: string = SHELL_PACKAGE): string =>
  withKotlinPackage(
    readRepoPluginFile('attestation', 'wearos/WearAttestationModel.kt'),
    packageName,
  )

export const wearAttestationModelTestKt = (packageName: string = SHELL_PACKAGE): string =>
  withKotlinPackage(
    readRepoPluginFile('attestation', 'wearos/tests/WearAttestationModelTest.kt'),
    packageName,
  )

/** The source behind the `Attestation` handler: Play Integrity standard requests. */
export const wearAttestationKt = (packageName: string = SHELL_PACKAGE): string =>
  withKotlinPackage(
    readRepoPluginFile('attestation', 'wearos/WearAttestationSource.kt'),
    packageName,
  )
