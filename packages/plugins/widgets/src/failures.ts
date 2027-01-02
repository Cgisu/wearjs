import { defineFailures } from '@wearjs/core'

/** The failures of the `Widgets` plugin, with the code each one has on every platform. */
export const WIDGETS_FAILURES = defineFailures('Widgets', {
  unknownWidget: {
    code: 'INVALID_ARGUMENT',
    message: 'Widgets.{method} failed: this build of the app has no widget {id}; run "wear sync"',
    sites: ['watchos', 'wearos'],
  },
  noContent: {
    code: 'INVALID_ARGUMENT',
    message: "Widgets.publish needs the content of the widget's template",
    sites: ['watchos', 'wearos'],
  },
  notStored: {
    code: 'NATIVE_ERROR',
    message: 'Widgets.{method} failed: the values could not be stored',
    sites: ['watchos', 'wearos'],
  },
  unsupportedMethod: {
    code: 'NOT_IMPLEMENTED',
    message: 'Widgets.{method} is not supported',
    sites: ['watchos', 'wearos'],
  },
})
