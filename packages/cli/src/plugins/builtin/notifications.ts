import type { WearPluginDescriptor } from '../descriptor'
import { FRAGMENT_VERSION } from './shell'

/** The Firebase BoM; it pins firebase-messaging 26.0.2. */
export const FIREBASE_BOM_VERSION = '35.2.0'

const PUSH = { capability: 'push' } as const

/** Local notifications, and push, which arrives through the same handler. */
export const NOTIFICATIONS = {
  descriptor: 1,
  name: 'Notifications',
  capabilities: [
    {
      key: 'notifications',
      description:
        'Local notifications through @wearjs/plugin-notifications: permission, immediate and scheduled notifications, actions and priority. On watchOS it adds the time-sensitive notifications entitlement; on Wear OS the notification permission, a boot receiver that re-arms scheduled notifications, and a notification icon.',
    },
    {
      key: 'push',
      description:
        'Push notifications through @wearjs/plugin-notifications: Notifications.registerForPush returns the device token, and a pushed notification reaches the same action listener as a local one. Turns on capabilities.notifications too. On watchOS it adds the aps-environment entitlement (APNs).',
      enables: ['notifications'],
    },
  ],
  config: [
    {
      path: 'wearos.googleServicesFile',
      type: 'string',
      description:
        'The google-services.json of the Firebase Android app for this application id, relative to the project or starting with `~`. Needed with `capabilities.push`; `wear sync` copies it into the Wear OS project.',
      example: 'firebase/google-services.json',
      // Checked, read and matched to the application id by the googleServices host feature.
      requiredWhen: PUSH,
    },
  ],
  js: { api: 'Notifications', dev: 'DevNotifications' },
  watchos: {
    plugin: 'WearNotificationsPlugin',
    launch: true,
    sources: [
      { from: 'native/watchos/WearNotificationsPlugin.swift' },
      { from: 'native/watchos/WearNotifications.swift' },
    ],
    entitlements: [
      { key: 'com.apple.developer.usernotifications.time-sensitive', value: true },
      // Rewritten to production by the export for distribution.
      { key: 'aps-environment', value: 'development', when: PUSH },
    ],
    // The notification categories it registers live in user defaults (CA92.1).
    privacy: [{ category: 'NSPrivacyAccessedAPICategoryUserDefaults', reasons: ['CA92.1'] }],
  },
  wearos: {
    plugin: 'wearjs.shell.WearNotificationsPlugin',
    sources: [
      { from: 'native/wearos/WearNotificationsPlugin.kt' },
      { from: 'native/wearos/WearNotificationsStore.kt' },
      { from: 'native/wearos/WearNotifications.kt' },
      { from: 'native/wearos/WearPushModel.kt', when: PUSH },
      { from: 'native/wearos/WearPush.kt', when: PUSH },
    ],
    tests: [
      { from: 'native/wearos/tests/WearNotificationsStoreTest.kt' },
      { from: 'native/wearos/tests/WearPushModelTest.kt', when: PUSH },
    ],
    resources: [
      {
        from: 'native/wearos/res/drawable/wearjs_notification.xml',
        to: 'drawable/wearjs_notification.xml',
      },
    ],
    permissions: [
      { name: 'android.permission.POST_NOTIFICATIONS' },
      { name: 'android.permission.RECEIVE_BOOT_COMPLETED' },
    ],
    components: [
      {
        kind: 'receiver',
        name: 'wearjs.shell.WearNotificationReceiver',
        exported: false,
        comment: 'Posts a scheduled notification when its alarm fires.',
      },
      {
        kind: 'receiver',
        name: 'wearjs.shell.WearNotificationBootReceiver',
        exported: false,
        intentFilters: [{ actions: ['android.intent.action.BOOT_COMPLETED'] }],
        comment:
          'Alarms are cleared by a restart: arms the stored notifications again.\nThe system sends BOOT_COMPLETED, so the receiver is not exported.',
      },
      {
        kind: 'service',
        name: 'wearjs.shell.WearPushService',
        exported: false,
        intentFilters: [{ actions: ['com.google.firebase.MESSAGING_EVENT'] }],
        when: PUSH,
        comment:
          'Firebase Cloud Messaging delivers the push data messages here. Only\nthe system sends MESSAGING_EVENT, so the service is not exported.',
      },
    ],
    dependencies: [
      {
        notation: `com.google.firebase:firebase-bom:${FIREBASE_BOM_VERSION}`,
        platform: true,
        when: PUSH,
        comment:
          'Push: Firebase Cloud Messaging. The BoM picks the version of firebase-messaging;\nthe google-services plugin reads app/google-services.json.',
      },
      { notation: 'com.google.firebase:firebase-messaging', when: PUSH },
      {
        // The PhoneLink plugin declares the same line.
        notation: `androidx.fragment:fragment:${FRAGMENT_VERSION}`,
        when: { all: [PUSH, { not: { platformCapability: 'phoneLink' } }] },
        comment:
          'play-services-base brings Fragment 1.1.0, which release lint rejects next\nto Activity 1.9 (InvalidFragmentVersionForActivityResult).',
      },
    ],
    // The Firebase Gradle plugin and google-services.json.
    hostFeatures: [{ feature: 'googleServices', when: PUSH }],
  },
} as const satisfies WearPluginDescriptor
