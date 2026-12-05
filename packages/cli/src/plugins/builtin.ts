import * as path from 'path'
import { NATIVE_DIR } from '../platforms/native-files'
import { cliVersion } from '../version'
import type { WearPluginDescriptor } from './descriptor'
import type { ResolvedPlugin } from './resolved'
import { ATTESTATION } from './builtin/attestation'
import { BUTTONS } from './builtin/buttons'
import { HAPTICS } from './builtin/haptics'
import { HEALTH } from './builtin/health'
import { LOCATION } from './builtin/location'
import { MOTION } from './builtin/motion'
import { NOTIFICATIONS } from './builtin/notifications'
import { PHONE_LINK } from './builtin/phone-link'
import { SECURE_STORAGE } from './builtin/secure-storage'
import { SESSIONS } from './builtin/sessions'
import { SIGN_IN } from './builtin/sign-in'
import { SPEECH } from './builtin/speech'
import { STORAGE } from './builtin/storage'

/**
 * The thirteen plugins released with the CLI, in the order the shells
 * register their handlers. Their capability keys are the reserved keys under
 * `capabilities` in `wear.config.json`, and every capability table of the CLI
 * (the configuration spec and type, the defaults, the disabled-plugin map, the
 * doctor's package checks) is derived from this list.
 */
export const BUILTIN_PLUGINS = [
  { package: '@wearjs/plugin-haptics', descriptor: HAPTICS },
  { package: '@wearjs/plugin-storage', descriptor: STORAGE },
  { package: '@wearjs/plugin-health', descriptor: HEALTH },
  { package: '@wearjs/plugin-secure-storage', descriptor: SECURE_STORAGE },
  { package: '@wearjs/plugin-phone-link', descriptor: PHONE_LINK },
  { package: '@wearjs/plugin-notifications', descriptor: NOTIFICATIONS },
  { package: '@wearjs/plugin-sessions', descriptor: SESSIONS },
  { package: '@wearjs/plugin-motion', descriptor: MOTION },
  { package: '@wearjs/plugin-location', descriptor: LOCATION },
  { package: '@wearjs/plugin-buttons', descriptor: BUTTONS },
  { package: '@wearjs/plugin-speech', descriptor: SPEECH },
  { package: '@wearjs/plugin-sign-in', descriptor: SIGN_IN },
  { package: '@wearjs/plugin-attestation', descriptor: ATTESTATION },
] as const satisfies readonly BuiltinPlugin[]

export interface BuiltinPlugin {
  /** The npm package that holds the plugin's JavaScript. */
  readonly package: string
  readonly descriptor: WearPluginDescriptor
}

type Builtin = (typeof BUILTIN_PLUGINS)[number]

/** A reserved capability key: `health`, `push`, … */
export type CapabilityKey = Builtin['descriptor']['capabilities'][number]['key']

/** The capability that turns a built-in plugin on, its first one. */
export type PluginCapabilityKey = Builtin['descriptor']['capabilities'][0]['key']

/** Every built-in capability with its plugin, in table order (push after notifications). */
export const BUILTIN_CAPABILITIES: readonly {
  readonly key: CapabilityKey
  readonly description: string
  readonly default: boolean
  readonly enables: readonly CapabilityKey[]
  readonly plugin: Builtin
}[] = BUILTIN_PLUGINS.flatMap(plugin =>
  (plugin.descriptor.capabilities as WearPluginDescriptor['capabilities']).map(capability => ({
    key: capability.key as CapabilityKey,
    description: capability.description,
    default: capability.default ?? false,
    enables: (capability.enables ?? []) as readonly CapabilityKey[],
    plugin,
  })),
)

/** The capability that turns the plugin on. */
export const pluginCapability = (plugin: Builtin | BuiltinPlugin): PluginCapabilityKey =>
  plugin.descriptor.capabilities[0].key as PluginCapabilityKey

/** `@wearjs/plugin-sign-in` → `sign-in`: the plugin's folder and its id in doctor findings. */
export const pluginSlug = (plugin: Builtin | BuiltinPlugin): string =>
  plugin.package.replace(/^@wearjs\/plugin-/, '')

/**
 * The built-in plugins as a project has them while their native files are
 * part of the CLI (`native/plugins/<folder>/`): every project has all of
 * them, in table order.
 */
export const cliPlugins = (): ResolvedPlugin[] =>
  BUILTIN_PLUGINS.map(plugin => ({
    package: plugin.package,
    version: cliVersion(),
    dir: path.join(NATIVE_DIR, 'plugins', pluginSlug(plugin)),
    firstParty: true,
    descriptor: plugin.descriptor,
  }))
