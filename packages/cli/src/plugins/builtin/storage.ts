import type { WearPluginDescriptor } from '../descriptor'

/** Its handler is inline in both runtimes until the registration step moves it. */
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
    // The values live in user defaults, which only the app reads (CA92.1).
    privacy: [{ category: 'NSPrivacyAccessedAPICategoryUserDefaults', reasons: ['CA92.1'] }],
  },
} as const satisfies WearPluginDescriptor
