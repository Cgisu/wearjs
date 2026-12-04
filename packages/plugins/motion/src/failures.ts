import { defineFailures } from '@wearjs/core'

/** The failures of the `Motion` plugin, with the code each one has on every platform. */
export const MOTION_FAILURES = defineFailures('Motion', {
  unsupportedMethod: {
    code: 'NOT_IMPLEMENTED',
    message: 'Motion.{method} is not supported',
    sites: ['watchos', 'wearos'],
  },
  noScreen: {
    code: 'NATIVE_ERROR',
    message: 'Motion.requestPermissions failed: the app has no screen to ask on',
    sites: ['wearos'],
  },
  noPermission: {
    code: 'PERMISSION_DENIED',
    message: 'Motion.startUpdates failed: call requestPermissions first',
    sites: ['watchos', 'wearos'],
  },
  noSensor: {
    code: 'UNAVAILABLE',
    message: 'Motion.startUpdates failed: this watch has no {sensor} sensor',
    sites: ['watchos', 'wearos', 'dev'],
  },
  startUnknownSensor: {
    code: 'INVALID_ARGUMENT',
    message: 'Motion.startUpdates failed: unknown sensor',
    sites: ['watchos'],
  },
  startNeedsSensor: {
    code: 'INVALID_ARGUMENT',
    message: 'Motion.startUpdates needs a sensor from accelerometer, gyroscope, steps, altitude',
    sites: ['wearos'],
  },
  stopUnknownSensor: {
    code: 'INVALID_ARGUMENT',
    message: 'Motion.stopUpdates failed: unknown sensor',
    sites: ['watchos'],
  },
  stopNeedsSensor: {
    code: 'INVALID_ARGUMENT',
    message: 'Motion.stopUpdates needs a sensor from accelerometer, gyroscope, steps, altitude',
    sites: ['wearos'],
  },
  closing: {
    code: 'NATIVE_ERROR',
    message: 'Motion.{method} failed: the app is closing',
    sites: ['wearos'],
  },
})
