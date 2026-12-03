/**
 * Kotlin sources of push on Wear OS, generated into the shell only when
 * `capabilities.push` is on: the pure parts (the notification a push message
 * carries, the token file) with their JVM tests, and the Firebase Cloud
 * Messaging service with the token handover to `Notifications.registerForPush`.
 */

import { SHELL_PACKAGE } from './wearos-kotlin'
import { readNativeFile, renderNativeFile, withKotlinPackage } from './native-files'

/** The service the manifest declares for MESSAGING_EVENT. */
export const PUSH_SERVICE = `${SHELL_PACKAGE}.WearPushService`

/** The Gradle plugin that reads google-services.json (maven.google.com, com.google.gms:google-services). */
export const GOOGLE_SERVICES_PLUGIN_VERSION = '4.6.0'

/** The Firebase BoM; it pins firebase-messaging 26.0.2. */
export const FIREBASE_BOM_VERSION = '35.2.0'

/** Where the shell keeps the Firebase client configuration, inside the app module. */
export const GOOGLE_SERVICES_TARGET = 'app/google-services.json'

/** The exact rejection of registerForPush when the capability is off (the same text as watchOS). */
export const PUSH_DISABLED_MESSAGE =
  'Notifications.registerForPush is disabled: set "capabilities": { "push": true } in wear.config.json and run wear sync'

/** Pure: org.json and java.io only, so JVM tests cover it. */
export const wearPushModelKt = (packageName: string = SHELL_PACKAGE): string =>
  withKotlinPackage(readNativeFile('plugins/notifications/wearos/WearPushModel.kt'), packageName)

export const wearPushModelTestKt = (packageName: string = SHELL_PACKAGE): string =>
  withKotlinPackage(
    readNativeFile('plugins/notifications/wearos/tests/WearPushModelTest.kt'),
    packageName,
  )

/**
 * The Firebase Cloud Messaging service and the token handover. The token is
 * kept for this process; a call of registerForPush that arrives before it
 * waits, and every call completes once.
 */
export const wearPushKt = (applicationId: string, packageName: string = SHELL_PACKAGE): string =>
  withKotlinPackage(
    renderNativeFile('plugins/notifications/wearos/WearPush.kt', {
      tokens: { APPLICATION_ID: String(applicationId) },
    }),
    packageName,
  )
