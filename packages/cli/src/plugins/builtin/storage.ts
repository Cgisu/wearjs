import type { WearPluginDescriptor } from '../descriptor'

export const STORAGE = {
  descriptor: 1,
  name: 'Storage',
  capabilities: [
    {
      key: 'storage',
      description: 'Key-value storage through @wearjs/plugin-storage.',
      default: true,
    },
  ],
  js: { api: 'Storage', dev: 'DevStorage' },
  watchos: {
    plugin: 'WearStoragePlugin',
    sources: [{ from: 'native/watchos/WearStoragePlugin.swift' }],
    // The values live in user defaults, which only the app reads (CA92.1).
    privacy: [{ category: 'NSPrivacyAccessedAPICategoryUserDefaults', reasons: ['CA92.1'] }],
  },
  wearos: {
    plugin: 'wearjs.shell.WearStoragePlugin',
    sources: [{ from: 'native/wearos/WearStoragePlugin.kt' }],
  },
} as const satisfies WearPluginDescriptor
