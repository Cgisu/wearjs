import type { WearPluginDescriptor } from '../descriptor'

/** Button information of the Buttons plugin (WearableButtons). */
export const WEAR_INPUT_VERSION = '1.2.0'

/** Its watchOS handler is inline in the runtime until the registration step moves it. */
export const BUTTONS = {
  descriptor: 1,
  name: 'Buttons',
  capabilities: [
    {
      key: 'buttons',
      description:
        "Presses of the watch's multifunction buttons through @wearjs/plugin-buttons, while the script listens. On Wear OS it adds androidx.wear:wear-input; watchOS gives apps no hardware buttons.",
    },
  ],
  js: { api: 'Buttons', dev: 'DevButtons' },
  wearos: {
    sources: [
      { from: 'native/wearos/WearButtonsModel.kt' },
      { from: 'native/wearos/WearButtonsSource.kt' },
    ],
    tests: [{ from: 'native/wearos/tests/WearButtonsModelTest.kt' }],
    dependencies: [
      {
        notation: `androidx.wear:wear-input:${WEAR_INPUT_VERSION}`,
        comment: 'Buttons plugin: which multifunction buttons the watch has, and where.',
      },
    ],
  },
} as const satisfies WearPluginDescriptor
