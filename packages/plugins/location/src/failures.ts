import { defineFailures } from '@wearjs/core'

/** The failures of the `Location` plugin, with the code each one has on every platform. */
export const LOCATION_FAILURES = defineFailures('Location', {
  unsupportedMethod: {
    code: 'NOT_IMPLEMENTED',
    message: 'Location.{method} is not supported',
    sites: ['watchos', 'wearos'],
  },
  noScreen: {
    code: 'NATIVE_ERROR',
    message: 'Location.requestPermissions failed: the app has no screen to ask on',
    sites: ['wearos'],
  },
  noPermission: {
    code: 'PERMISSION_DENIED',
    message: 'Location.{method} failed: call requestPermissions first',
    sites: ['watchos', 'wearos', 'dev'],
  },
  locationOff: {
    code: 'UNAVAILABLE',
    message: 'Location.{method} failed: location is off',
    sites: ['watchos', 'wearos'],
  },
  leftFront: {
    code: 'NATIVE_ERROR',
    message: 'Location.getCurrentPosition failed: the app left the front',
    sites: ['watchos', 'wearos'],
  },
  noPosition: {
    code: 'TIMEOUT',
    message: 'Location.getCurrentPosition failed: no position within {timeoutMs} ms',
    sites: ['watchos', 'wearos'],
  },
  closing: {
    code: 'NATIVE_ERROR',
    message: 'Location.{method} failed: the app is closing',
    sites: ['wearos'],
  },
  failed: {
    code: 'NATIVE_ERROR',
    message: 'Location.{method} failed: {reason}',
    sites: ['wearos'],
  },
})
