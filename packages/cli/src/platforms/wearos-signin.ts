/**
 * Kotlin sources of the SignIn plugin on Wear OS, generated into the shell
 * only when `capabilities.signIn` is on: the pure model (argument reading,
 * messages, PKCE and state, the provider URL, the response check, the
 * subject of an id token) with its JVM tests, and the source behind the
 * `SignIn` handler, on Credential Manager (Google accounts, saved passwords)
 * and RemoteAuthClient (OAuth with the browser step on the phone). Results
 * carry credentials; nothing in these files logs them.
 */

import { SHELL_PACKAGE } from './wearos-kotlin'
import { readRepoPluginFile, withKotlinPackage } from './native-files'

/** The model: no Android classes, so it runs in plain JVM tests (org.json only). */
export const wearSignInModelKt = (packageName: string = SHELL_PACKAGE): string =>
  withKotlinPackage(readRepoPluginFile('sign-in', 'wearos/WearSignInModel.kt'), packageName)

export const wearSignInModelTestKt = (packageName: string = SHELL_PACKAGE): string =>
  withKotlinPackage(
    readRepoPluginFile('sign-in', 'wearos/tests/WearSignInModelTest.kt'),
    packageName,
  )

/** The source behind the `SignIn` handler: Credential Manager and RemoteAuthClient. */
export const wearSignInKt = (packageName: string = SHELL_PACKAGE): string =>
  withKotlinPackage(readRepoPluginFile('sign-in', 'wearos/WearSignInSource.kt'), packageName)
