import type { WearConfig } from '../config'
import {
  BUILTIN_CAPABILITIES,
  BUILTIN_PLUGINS,
  pluginCapability,
  type CapabilityKey,
} from '../plugins/builtin'

/**
 * Whether each capability is on, by key: the native plugins the shells
 * generate a handler for. The keys are those of the built-in plugin table
 * (plugins/builtin.ts).
 */
export type ShellCapabilities = Record<CapabilityKey, boolean>

/** Each capability's value when the configuration does not say: haptics and storage on, the rest opt-in. */
export const DEFAULT_CAPABILITIES: ShellCapabilities = Object.fromEntries(
  BUILTIN_CAPABILITIES.map(capability => [capability.key, capability.default]),
) as ShellCapabilities

/**
 * The configuration's flags over the defaults, with each capability's
 * `enables` applied: push arrives through the notifications handler, so it
 * turns that on too.
 */
export const resolveCapabilities = (config: WearConfig): ShellCapabilities => {
  const resolved = Object.fromEntries(
    BUILTIN_CAPABILITIES.map(({ key }) => [
      key,
      config.capabilities?.[key] ?? DEFAULT_CAPABILITIES[key],
    ]),
  ) as ShellCapabilities
  for (const capability of BUILTIN_CAPABILITIES) {
    if (resolved[capability.key]) {
      for (const key of capability.enables) resolved[key] = true
    }
  }
  return resolved
}

/**
 * The capabilities as the line directives of the shell sources read them
 * (native-files.ts): every key, a missing one as off.
 */
export const capabilityFlags = (caps: Partial<ShellCapabilities>): Record<string, boolean> =>
  Object.fromEntries(BUILTIN_CAPABILITIES.map(({ key }) => [key, Boolean(caps[key])]))

/**
 * Plugins the CLI knows whose handler is not generated, with the capability
 * that enables each. The shell uses it to say how to fix a call to one.
 */
export const disabledPlugins = (caps: ShellCapabilities): [string, string][] =>
  BUILTIN_PLUGINS.filter(plugin => !caps[pluginCapability(plugin)]).map(plugin => [
    plugin.descriptor.name,
    pluginCapability(plugin),
  ])
