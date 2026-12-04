import { defineFailures } from '@wearjs/core'

/** The failures of the `Storage` plugin, with the code each one has on every platform. */
export const STORAGE_FAILURES = defineFailures('Storage', {
  unsupportedMethod: {
    code: 'NOT_IMPLEMENTED',
    message: 'Storage.{method} is not supported',
    sites: ['watchos', 'wearos'],
  },
  getNeedsKey: {
    code: 'INVALID_ARGUMENT',
    message: 'Storage.get needs a key',
    sites: ['watchos', 'wearos'],
  },
  setNeedsKeyAndValue: {
    code: 'INVALID_ARGUMENT',
    message: 'Storage.set needs key and value',
    sites: ['watchos', 'wearos'],
  },
  removeNeedsKey: {
    code: 'INVALID_ARGUMENT',
    message: 'Storage.remove needs a key',
    sites: ['watchos', 'wearos'],
  },
})
