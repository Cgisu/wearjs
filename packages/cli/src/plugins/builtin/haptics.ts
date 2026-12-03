import type { WearPluginDescriptor } from '../descriptor'

/** Its handler is inline in both runtimes until the registration step moves it. */
export const HAPTICS = {
  descriptor: 1,
  name: 'Haptics',
  capabilities: [
    {
      key: 'haptics',
      description:
        'Vibration through @wearjs/plugin-haptics; on Wear OS it adds the VIBRATE permission.',
      default: true,
    },
  ],
  js: { api: 'Haptics', dev: 'DevHaptics' },
  wearos: {
    permissions: [{ name: 'android.permission.VIBRATE' }],
  },
} as const satisfies WearPluginDescriptor
