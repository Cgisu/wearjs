/**
 * Kotlin sources of the Notifications plugin on Wear OS, generated into the
 * shell only when `capabilities.notifications` is on: the pure store of
 * pending notifications and chosen actions with its JVM tests, the handler on
 * NotificationManager and AlarmManager, the alarm and boot receivers, and the
 * monochrome notification icon.
 */

import { SHELL_PACKAGE } from './wearos-kotlin'
import { PUSH_DISABLED_MESSAGE } from './wearos-push'
import { readNativeFile, renderNativeFile, withKotlinPackage } from './native-files'

/** The receiver an alarm starts; the manifest declares it. */
export const NOTIFICATION_RECEIVER = `${SHELL_PACKAGE}.WearNotificationReceiver`

/** The receiver of BOOT_COMPLETED that arms the stored notifications again. */
export const NOTIFICATION_BOOT_RECEIVER = `${SHELL_PACKAGE}.WearNotificationBootReceiver`

/** The status-bar glyph of every notification: white on transparent, as the platform expects. */
export const notificationIconXml = readNativeFile(
  'plugins/notifications/wearos/res/drawable/wearjs_notification.xml',
)

/**
 * The pending list, the notification JSON and the buffer of chosen actions.
 * Pure: org.json and java.io only, so JVM tests cover it.
 */
export const wearNotificationsStoreKt = (packageName: string = SHELL_PACKAGE): string =>
  withKotlinPackage(
    readNativeFile('plugins/notifications/wearos/WearNotificationsStore.kt'),
    packageName,
  )

/** JVM tests of the store and the buffer. */
export const wearNotificationsStoreTestKt = (packageName: string = SHELL_PACKAGE): string =>
  withKotlinPackage(
    readNativeFile('plugins/notifications/wearos/tests/WearNotificationsStoreTest.kt'),
    packageName,
  )

/**
 * The handler, the helpers that post and arm, the two receivers and the
 * bridge between a tapped notification and the script.
 */
export const wearNotificationsKt = (
  applicationId: string,
  packageName: string = SHELL_PACKAGE,
  push = false,
): string =>
  withKotlinPackage(
    renderNativeFile('plugins/notifications/wearos/WearNotifications.kt', {
      flags: { push: Boolean(push) },
      tokens: {
        APPLICATION_ID: String(applicationId),
        PUSH_DISABLED_MESSAGE: PUSH_DISABLED_MESSAGE.replace(/"/g, '\\"'),
      },
    }),
    packageName,
  )
