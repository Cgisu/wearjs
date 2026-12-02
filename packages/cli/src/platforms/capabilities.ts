import type { WearConfig } from '../config'

/** Native plugins the shells can generate a handler for, keyed by capability. */
export interface ShellCapabilities {
  haptics: boolean
  storage: boolean
  health: boolean
  secureStorage: boolean
  phoneLink: boolean
  notifications: boolean
  push: boolean
}

/** haptics and storage are on unless disabled; health, secureStorage, phoneLink, notifications and push are opt-in. */
export const DEFAULT_CAPABILITIES: ShellCapabilities = {
  haptics: true,
  storage: true,
  health: false,
  secureStorage: false,
  phoneLink: false,
  notifications: false,
  push: false,
}

export const resolveCapabilities = (config: WearConfig): ShellCapabilities => ({
  haptics: config.capabilities?.haptics ?? DEFAULT_CAPABILITIES.haptics,
  storage: config.capabilities?.storage ?? DEFAULT_CAPABILITIES.storage,
  health: config.capabilities?.health ?? DEFAULT_CAPABILITIES.health,
  secureStorage: config.capabilities?.secureStorage ?? DEFAULT_CAPABILITIES.secureStorage,
  phoneLink: config.capabilities?.phoneLink ?? DEFAULT_CAPABILITIES.phoneLink,
  // Push arrives through the notifications handler, so it turns that on too.
  notifications:
    (config.capabilities?.notifications ?? DEFAULT_CAPABILITIES.notifications) ||
    (config.capabilities?.push ?? DEFAULT_CAPABILITIES.push),
  push: config.capabilities?.push ?? DEFAULT_CAPABILITIES.push,
})

const PLUGIN_CAPABILITY: [plugin: string, capability: keyof ShellCapabilities][] = [
  ['Haptics', 'haptics'],
  ['Storage', 'storage'],
  ['Health', 'health'],
  ['SecureStorage', 'secureStorage'],
  ['PhoneLink', 'phoneLink'],
  ['Notifications', 'notifications'],
]

/**
 * Plugins the CLI knows whose handler is not generated, with the capability
 * that enables each. The shell uses it to say how to fix a call to one.
 */
export const disabledPlugins = (caps: ShellCapabilities): [string, string][] =>
  PLUGIN_CAPABILITY.filter(([, capability]) => !caps[capability]).map(([plugin, capability]) => [
    plugin,
    capability,
  ])
