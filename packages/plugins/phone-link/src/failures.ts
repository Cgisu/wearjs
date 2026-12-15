import { defineFailures } from '@wearjs/core'

/**
 * The failures of the `PhoneLink` plugin, with the code each one has on every
 * platform: the watch's handlers, and the phone side (`ios`, `android`) that a
 * phone app calls. The `js` entries `phoneNotImplemented` and `phoneFailed`
 * are the rejections of `@wearjs/plugin-phone-link/phone` that are not one of
 * the phone side's own failures.
 */
export const PHONE_LINK_FAILURES = defineFailures('PhoneLink', {
  unsupportedMethod: {
    code: 'NOT_IMPLEMENTED',
    message: 'PhoneLink.{method} is not supported',
    sites: ['watchos', 'wearos'],
  },
  notAvailable: {
    code: 'UNAVAILABLE',
    message: 'PhoneLink.{method} failed: WatchConnectivity is not available on this device',
    sites: ['watchos', 'ios'],
  },
  unreachable: {
    code: 'UNAVAILABLE',
    message: 'PhoneLink.send failed: the phone is not reachable',
    sites: ['watchos', 'wearos', 'dev'],
  },
  watchUnreachable: {
    code: 'UNAVAILABLE',
    message: 'PhoneLink.send failed: the watch is not reachable',
    sites: ['ios', 'android', 'dev'],
  },
  notStarted: {
    code: 'UNAVAILABLE',
    message: 'PhoneLink.{method} failed: start() has not been called',
    sites: ['android'],
  },
  notAnObject: {
    code: 'INVALID_ARGUMENT',
    message: 'PhoneLink.{method} needs a {what} that is a JSON object',
    sites: ['watchos', 'wearos', 'ios', 'android', 'js'],
  },
  tooLarge: {
    code: 'INVALID_ARGUMENT',
    message: 'PhoneLink.{method} failed: the {what} is {size} bytes as JSON; the limit is {limit}',
    sites: ['watchos', 'wearos', 'ios', 'android', 'js'],
  },
  sendFailed: {
    code: 'NATIVE_ERROR',
    message: 'PhoneLink.send failed: {reason}',
    sites: ['watchos', 'wearos', 'ios', 'android'],
  },
  updateContextFailed: {
    code: 'NATIVE_ERROR',
    message: 'PhoneLink.updateContext failed: {reason}',
    sites: ['watchos', 'wearos', 'ios', 'android'],
  },
  transferFailed: {
    code: 'NATIVE_ERROR',
    message: 'PhoneLink.transfer failed: {reason}',
    sites: ['wearos', 'android'],
  },
  phoneNotImplemented: {
    code: 'NOT_IMPLEMENTED',
    message: 'PhoneLink.{method} is not available in this phone app: {reason}',
    sites: ['js'],
  },
  phoneFailed: {
    code: 'NATIVE_ERROR',
    message: 'PhoneLink.{method} failed in the phone app: {reason}',
    sites: ['js'],
  },
})
