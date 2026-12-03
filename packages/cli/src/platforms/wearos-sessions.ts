/**
 * Kotlin sources of the Sessions plugin on Wear OS, generated into the shell
 * only when `capabilities.sessions` is on: the pure session model and its JVM
 * tests, the foreground service (type `specialUse`) with its ongoing
 * notification and ongoing activity, and the plugin handler.
 */

import { SHELL_PACKAGE } from './wearos-kotlin'
import { readNativeFile, renderNativeFile, withKotlinPackage } from './native-files'

/** The service that keeps a session alive (a foreground service of the specialUse type). */
export const SESSION_SERVICE = `${SHELL_PACKAGE}.WearSessionService`

/** Receives the alarm that ends a countdown while the watch sleeps. */
export const SESSION_ALARM_RECEIVER = `${SHELL_PACKAGE}.WearSessionAlarmReceiver`

/** Monochrome icon of the session notification and its ongoing activity (a timer). */
export const sessionIconXml = readNativeFile(
  'plugins/sessions/wearos/res/drawable/wearjs_session.xml',
)

/** The session state, its JSON shapes, the clock conversions and the state file; org.json and java.io only. */
export const wearSessionModelKt = (packageName: string = SHELL_PACKAGE): string =>
  withKotlinPackage(readNativeFile('plugins/sessions/wearos/WearSessionModel.kt'), packageName)

/** JVM tests of the model. */
export const wearSessionModelTestKt = (packageName: string = SHELL_PACKAGE): string =>
  withKotlinPackage(
    readNativeFile('plugins/sessions/wearos/tests/WearSessionModelTest.kt'),
    packageName,
  )

/**
 * The process-wide host, the foreground service and the plugin handler. The
 * state lives in the host, outside the script's runtime; the runtime only
 * sets the callback that carries events to the script.
 */
export const wearSessionsKt = (
  applicationId: string,
  packageName: string = SHELL_PACKAGE,
): string =>
  withKotlinPackage(
    renderNativeFile('plugins/sessions/wearos/WearSessions.kt', {
      tokens: { APPLICATION_ID: String(applicationId) },
    }),
    packageName,
  )
