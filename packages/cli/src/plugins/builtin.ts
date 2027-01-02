import type { WearPluginDescriptor } from './descriptor'
import { BUILTIN_DESCRIPTORS } from './builtin.generated'

/**
 * The built-in table: the packages released with the CLI, in the order the
 * shells register their handlers, which is the order of every generated list.
 * A package in this table at the CLI's version is first-party.
 */
export const BUILTIN_PACKAGES = [
  '@wearjs/plugin-haptics',
  '@wearjs/plugin-storage',
  '@wearjs/plugin-health',
  '@wearjs/plugin-secure-storage',
  '@wearjs/plugin-phone-link',
  '@wearjs/plugin-notifications',
  '@wearjs/plugin-sessions',
  '@wearjs/plugin-motion',
  '@wearjs/plugin-location',
  '@wearjs/plugin-buttons',
  '@wearjs/plugin-speech',
  '@wearjs/plugin-sign-in',
  '@wearjs/plugin-attestation',
  '@wearjs/plugin-widgets',
] as const

/**
 * The part of a built-in plugin's descriptor the CLI carries itself, so that
 * it can describe and check the plugin's configuration keys when the package
 * is not installed: everything except what the plugin adds to the native
 * projects (`watchos`, `wearos`), which the CLI reads from the installed
 * package.
 */
export type EmbeddedDescriptor = Omit<WearPluginDescriptor, '$schema' | 'watchos' | 'wearos'>

export interface BuiltinPlugin {
  /** The npm package of the plugin. */
  readonly package: string
  readonly descriptor: EmbeddedDescriptor
}

const checked: Readonly<Record<string, BuiltinPlugin>> = BUILTIN_DESCRIPTORS

/**
 * The fourteen plugins released with the CLI, in the order the shells
 * register their handlers. Their capability keys are the reserved keys under
 * `capabilities` in `wear.config.json`, and every capability table of the CLI
 * (the configuration spec and type, the defaults, the doctor's package checks)
 * is derived from this list. The data is embedded from the packages'
 * `wear-plugin.json` (builtin.generated.ts).
 */
export const BUILTIN_PLUGINS = Object.values(BUILTIN_DESCRIPTORS)

type Builtin = (typeof BUILTIN_DESCRIPTORS)[keyof typeof BUILTIN_DESCRIPTORS]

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
  readonly plugin: BuiltinPlugin
}[] = Object.values(checked).flatMap(plugin =>
  plugin.descriptor.capabilities.map(capability => ({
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
export const pluginSlug = (plugin: Pick<BuiltinPlugin, 'package'>): string =>
  plugin.package.replace(/^@wearjs\/plugin-/, '')
