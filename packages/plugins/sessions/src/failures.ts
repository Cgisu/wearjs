import { defineFailures } from '@wearjs/core'

/** The failures of the `Sessions` plugin, with the code each one has on every platform. */
export const SESSIONS_FAILURES = defineFailures('Sessions', {
  unsupportedMethod: {
    code: 'NOT_IMPLEMENTED',
    message: 'Sessions.{method} is not supported',
    sites: ['watchos', 'wearos'],
  },
  notInFront: {
    code: 'NATIVE_ERROR',
    message: 'Sessions.start failed: the app must be in front',
    sites: ['watchos', 'wearos'],
  },
  alreadyRunning: {
    code: 'NATIVE_ERROR',
    message: 'Sessions.start failed: a session is already running',
    sites: ['watchos', 'wearos', 'dev'],
  },
  needsTitleAndEnd: {
    code: 'INVALID_ARGUMENT',
    message: 'Sessions.start failed: it needs a title and an endsAt in the future',
    sites: ['wearos'],
  },
  startFailed: {
    code: 'NATIVE_ERROR',
    message: 'Sessions.start failed: {reason}',
    sites: ['watchos', 'wearos'],
  },
  noSession: {
    code: 'NATIVE_ERROR',
    message: 'Sessions.update failed: no session is running',
    sites: ['watchos', 'wearos', 'dev'],
  },
  updateNotValid: {
    code: 'INVALID_ARGUMENT',
    message: 'Sessions.update failed: the title or endsAt is not valid',
    sites: ['wearos'],
  },
})
