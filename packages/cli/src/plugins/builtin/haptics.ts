import type { WearPluginDescriptor } from '../descriptor'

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
  watchos: {
    plugin: 'WearHapticsPlugin',
    sources: [{ from: 'native/watchos/WearHapticsPlugin.swift' }],
  },
  wearos: {
    plugin: 'wearjs.shell.WearHapticsPlugin',
    sources: [{ from: 'native/wearos/WearHapticsPlugin.kt' }],
    permissions: [{ name: 'android.permission.VIBRATE' }],
  },
} as const satisfies WearPluginDescriptor
