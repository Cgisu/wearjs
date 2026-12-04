import { defineFailures } from '@wearjs/core'

/** The failures of the `Notifications` plugin, with the code each one has on every platform. */
export const NOTIFICATIONS_FAILURES = defineFailures('Notifications', {
  unsupportedMethod: {
    code: 'NOT_IMPLEMENTED',
    message: 'Notifications.{method} is not supported',
    sites: ['watchos', 'wearos'],
  },
  pushDisabled: {
    code: 'DISABLED',
    message:
      'Notifications.registerForPush is disabled: set "capabilities": { "push": true } in wear.config.json and run wear sync',
    sites: ['watchos', 'wearos'],
  },
  requestPermissionsFailed: {
    code: 'NATIVE_ERROR',
    message: 'Notifications.requestPermissions failed: {reason}',
    sites: ['watchos'],
  },
  noScreen: {
    code: 'NATIVE_ERROR',
    message: 'Notifications.requestPermissions failed: the app has no screen to ask on',
    sites: ['wearos'],
  },
  pendingLimit: {
    code: 'INVALID_ARGUMENT',
    message: 'Notifications.schedule failed: at most 64 notifications can be pending',
    sites: ['watchos', 'wearos', 'dev', 'js'],
  },
  needsIdAndTitle: {
    code: 'INVALID_ARGUMENT',
    message: 'Notifications.schedule failed: each notification needs an id and a title',
    sites: ['wearos'],
  },
  scheduleFailed: {
    code: 'NATIVE_ERROR',
    message: 'Notifications.schedule failed: {reason}',
    sites: ['watchos'],
  },
  pushFailed: {
    code: 'NATIVE_ERROR',
    message: 'Notifications.registerForPush failed: {reason}',
    sites: ['watchos', 'wearos'],
  },
  pushTimeout: {
    code: 'TIMEOUT',
    message:
      'Notifications.registerForPush failed: no answer from the push service within {seconds} seconds',
    sites: ['watchos', 'wearos'],
  },
  failed: {
    code: 'NATIVE_ERROR',
    message: 'Notifications.{method} failed: {reason}',
    sites: ['wearos'],
  },
})
