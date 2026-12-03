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
  sessions: boolean
  motion: boolean
  location: boolean
  buttons: boolean
  speech: boolean
  signIn: boolean
  attestation: boolean
}

/** haptics and storage are on unless disabled; health, secureStorage, phoneLink, notifications, push, sessions, motion, location, buttons, speech, signIn and attestation are opt-in. */
export const DEFAULT_CAPABILITIES: ShellCapabilities = {
  haptics: true,
  storage: true,
  health: false,
  secureStorage: false,
  phoneLink: false,
  notifications: false,
  push: false,
  sessions: false,
  motion: false,
  location: false,
  buttons: false,
  speech: false,
  signIn: false,
  attestation: false,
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
  sessions: config.capabilities?.sessions ?? DEFAULT_CAPABILITIES.sessions,
  motion: config.capabilities?.motion ?? DEFAULT_CAPABILITIES.motion,
  location: config.capabilities?.location ?? DEFAULT_CAPABILITIES.location,
  buttons: config.capabilities?.buttons ?? DEFAULT_CAPABILITIES.buttons,
  speech: config.capabilities?.speech ?? DEFAULT_CAPABILITIES.speech,
  signIn: config.capabilities?.signIn ?? DEFAULT_CAPABILITIES.signIn,
  attestation: config.capabilities?.attestation ?? DEFAULT_CAPABILITIES.attestation,
})

/**
 * The capabilities as the line directives of the shell sources read them
 * (native-files.ts): every key, a missing one as off.
 */
export const capabilityFlags = (caps: Partial<ShellCapabilities>): Record<string, boolean> =>
  Object.fromEntries(
    (Object.keys(DEFAULT_CAPABILITIES) as (keyof ShellCapabilities)[]).map(key => [
      key,
      Boolean(caps[key]),
    ]),
  )

const PLUGIN_CAPABILITY: [plugin: string, capability: keyof ShellCapabilities][] = [
  ['Haptics', 'haptics'],
  ['Storage', 'storage'],
  ['Health', 'health'],
  ['SecureStorage', 'secureStorage'],
  ['PhoneLink', 'phoneLink'],
  ['Notifications', 'notifications'],
  ['Sessions', 'sessions'],
  ['Motion', 'motion'],
  ['Location', 'location'],
  ['Buttons', 'buttons'],
  ['Speech', 'speech'],
  ['SignIn', 'signIn'],
  ['Attestation', 'attestation'],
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
