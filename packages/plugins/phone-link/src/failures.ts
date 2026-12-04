import { defineFailures } from '@wearjs/core'

/** The failures of the `PhoneLink` plugin, with the code each one has on every platform. */
export const PHONE_LINK_FAILURES = defineFailures('PhoneLink', {
  unsupportedMethod: {
    code: 'NOT_IMPLEMENTED',
    message: 'PhoneLink.{method} is not supported',
    sites: ['watchos', 'wearos'],
  },
  notAvailable: {
    code: 'UNAVAILABLE',
    message: 'PhoneLink.{method} failed: WatchConnectivity is not available on this device',
    sites: ['watchos'],
  },
  unreachable: {
    code: 'UNAVAILABLE',
    message: 'PhoneLink.send failed: the phone is not reachable',
    sites: ['watchos', 'wearos', 'dev'],
  },
  notAnObject: {
    code: 'INVALID_ARGUMENT',
    message: 'PhoneLink.{method} needs a {what} that is a JSON object',
    sites: ['watchos', 'wearos', 'js'],
  },
  tooLarge: {
    code: 'INVALID_ARGUMENT',
    message: 'PhoneLink.{method} failed: the {what} is {size} bytes as JSON; the limit is {limit}',
    sites: ['watchos', 'wearos', 'js'],
  },
  sendFailed: {
    code: 'NATIVE_ERROR',
    message: 'PhoneLink.send failed: {reason}',
    sites: ['watchos', 'wearos'],
  },
  updateContextFailed: {
    code: 'NATIVE_ERROR',
    message: 'PhoneLink.updateContext failed: {reason}',
    sites: ['watchos', 'wearos'],
  },
  transferFailed: {
    code: 'NATIVE_ERROR',
    message: 'PhoneLink.transfer failed: {reason}',
    sites: ['wearos'],
  },
})
