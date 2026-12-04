import { defineFailures } from '@wearjs/core'

/** The failures of the `Haptics` plugin, with the code each one has on every platform. */
export const HAPTICS_FAILURES = defineFailures('Haptics', {
  unsupportedMethod: {
    code: 'NOT_IMPLEMENTED',
    message: 'Haptics.{method} is not supported',
    sites: ['watchos', 'wearos'],
  },
})
