import { defineFailures } from '@wearjs/core'

/** The failures of the `Buttons` plugin, with the code each one has on every platform. */
export const BUTTONS_FAILURES = defineFailures('Buttons', {
  unsupportedMethod: {
    code: 'NOT_IMPLEMENTED',
    message: 'Buttons.{method} is not supported',
    sites: ['watchos', 'wearos'],
  },
})
