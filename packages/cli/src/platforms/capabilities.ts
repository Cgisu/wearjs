import { ConfigError, type WearConfig } from '../config'
import { BUILTIN_CAPABILITIES, type CapabilityKey } from '../plugins/builtin'
import type { ResolvedPlugin } from '../plugins/resolved'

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
 * turns that on too. A default holds only for a plugin the project has
 * (`plugins`, the platform context's); a flag the configuration sets is
 * taken as it is.
 */
export const resolveCapabilities = (
  config: WearConfig,
  plugins: readonly Pick<ResolvedPlugin, 'package'>[],
): ShellCapabilities => {
  const present = new Set(plugins.map(plugin => plugin.package))
  const resolved = Object.fromEntries(
    BUILTIN_CAPABILITIES.map(({ key, plugin }) => [
      key,
      config.capabilities?.[key] ??
        (present.has(plugin.package) ? DEFAULT_CAPABILITIES[key] : false),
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
 * The message when the configuration turns a built-in capability on and the
 * project does not have its plugin package, whose native code the shell needs.
 */
export const missingPluginMessage = (key: string, pkg: string, version: string): string =>
  `capabilities.${key} needs ${pkg} in the project's dependencies: npm install ${pkg}@${version}`

/**
 * Stops when the configuration sets a built-in capability to true and the
 * project's plugins (the platform context's) do not include its package.
 * `version` is the CLI's, the version of the package to install.
 */
export const requirePluginPackages = (
  config: WearConfig,
  plugins: readonly Pick<ResolvedPlugin, 'package'>[],
  version: string,
): void => {
  const present = new Set(plugins.map(plugin => plugin.package))
  for (const { key, plugin } of BUILTIN_CAPABILITIES) {
    if (config.capabilities?.[key] === true && !present.has(plugin.package)) {
      throw new ConfigError(
        missingPluginMessage(key, plugin.package, version),
        ['capabilities', key],
        {
          fix: `Add ${plugin.package} to the dependencies in package.json and install it, or set "capabilities.${key}" to false in wear.config.json.`,
        },
      )
    }
  }
}

/**
 * The capabilities of one plugin as the line directives of its sources read
 * them (native-files.ts): each key its descriptor declares, a missing one as
 * off.
 */
export const pluginFlags = (
  caps: Readonly<Record<string, boolean>>,
  plugin: Pick<ResolvedPlugin, 'descriptor'>,
): Record<string, boolean> =>
  Object.fromEntries(plugin.descriptor.capabilities.map(({ key }) => [key, Boolean(caps[key])]))

/**
 * The project's plugins whose handler is not generated, with the capability
 * that enables each. The shell uses it to say how to fix a call to one.
 */
export const disabledPlugins = (
  caps: Readonly<Record<string, boolean>>,
  plugins: readonly Pick<ResolvedPlugin, 'descriptor'>[],
): [string, string][] =>
  plugins
    .filter(plugin => !caps[plugin.descriptor.capabilities[0].key])
    .map(plugin => [plugin.descriptor.name, plugin.descriptor.capabilities[0].key])
