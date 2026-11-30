import type { WearConfig } from '../config'

/** Native plugins the shells can generate a handler for, keyed by capability. */
export interface ShellCapabilities {
  haptics: boolean
  storage: boolean
  health: boolean
  secureStorage: boolean
}

/** haptics and storage are on unless disabled; health and secureStorage are opt-in. */
export const DEFAULT_CAPABILITIES: ShellCapabilities = {
  haptics: true,
  storage: true,
  health: false,
  secureStorage: false,
}

export const resolveCapabilities = (config: WearConfig): ShellCapabilities => ({
  haptics: config.capabilities?.haptics ?? DEFAULT_CAPABILITIES.haptics,
  storage: config.capabilities?.storage ?? DEFAULT_CAPABILITIES.storage,
  health: config.capabilities?.health ?? DEFAULT_CAPABILITIES.health,
  secureStorage: config.capabilities?.secureStorage ?? DEFAULT_CAPABILITIES.secureStorage,
})

const PLUGIN_CAPABILITY: [plugin: string, capability: keyof ShellCapabilities][] = [
  ['Haptics', 'haptics'],
  ['Storage', 'storage'],
  ['Health', 'health'],
  ['SecureStorage', 'secureStorage'],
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
