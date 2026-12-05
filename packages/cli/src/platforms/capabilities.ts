import { ConfigError, type WearConfig } from '../config'
import { BUILTIN_CAPABILITIES, type CapabilityKey } from '../plugins/builtin'
import { holds, isBlank, ownCapability, pluginConfigValue } from '../plugins/contributions'
import type { ConfigKeySpec } from '../plugins/descriptor'
import type { ResolvedPlugin } from '../plugins/resolved'

/**
 * Whether each capability is on, by key: the native plugins the shells
 * generate a handler for. The keys are those of the built-in plugin table
 * (plugins/builtin.ts) and the package names of the project's plugins from
 * other packages.
 */
export type ShellCapabilities = Record<CapabilityKey, boolean> & Record<string, boolean>

/** Each capability's value when the configuration does not say: haptics and storage on, the rest opt-in. */
export const DEFAULT_CAPABILITIES: ShellCapabilities = Object.fromEntries(
  BUILTIN_CAPABILITIES.map(capability => [capability.key, capability.default]),
) as ShellCapabilities

/**
 * The configuration's flags over the defaults, with each capability's
 * `enables` applied: push arrives through the notifications handler, so it
 * turns that on too. A default holds only for a plugin the project has
 * (`plugins`, the platform context's); a flag the configuration sets is
 * taken as it is. A plugin from another package is on only with
 * `plugins["<package>"].enabled` set to true.
 */
export const resolveCapabilities = (
  config: WearConfig,
  plugins: readonly (Pick<ResolvedPlugin, 'package'> &
    Partial<Pick<ResolvedPlugin, 'firstParty'>>)[],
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
  for (const plugin of plugins) {
    if (plugin.firstParty === false) {
      resolved[plugin.package] = config.plugins?.[plugin.package]?.enabled === true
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

/** Whether a setting's value has the type and form its descriptor declares. */
const settingProblem = (key: ConfigKeySpec, value: unknown): string | undefined => {
  const strings = (v: unknown): v is string[] =>
    Array.isArray(v) && v.every(item => typeof item === 'string')
  const fits =
    key.type === 'string'
      ? typeof value === 'string'
      : key.type === 'integer'
        ? Number.isInteger(value)
        : key.type === 'boolean'
          ? typeof value === 'boolean'
          : strings(value)
  if (!fits) return `must be ${key.type === 'string[]' ? 'a list of strings' : `a ${key.type}`}`
  const texts = typeof value === 'string' ? [value] : strings(value) ? value : []
  for (const text of texts) {
    if (key.pattern !== undefined && !new RegExp(key.pattern).test(text)) {
      return `does not match ${key.pattern}`
    }
    if (key.enum !== undefined && !key.enum.includes(text)) {
      return `must be one of ${key.enum.join(', ')}`
    }
  }
  if (key.minimum !== undefined && typeof value === 'number' && value < key.minimum) {
    return `must be at least ${key.minimum}`
  }
  return undefined
}

/**
 * The checks of a project's plugins against its configuration, before a
 * shell is generated: a built-in capability set to true needs its package
 * (`version` is the CLI's, the version to install); an entry of `plugins`
 * set to `enabled` needs a plugin package of that name in the dependencies;
 * its settings are the keys its descriptor declares, of their types, and the
 * ones it requires are set; and no two plugins that are on register one name.
 */
export const requirePluginPackages = (
  config: WearConfig,
  plugins: readonly ResolvedPlugin[],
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
  const others = plugins.filter(plugin => !plugin.firstParty)
  const capabilities = resolveCapabilities(config, plugins)
  for (const [name, entry] of Object.entries(config.plugins ?? {})) {
    const plugin = others.find(other => other.package === name)
    if (plugin === undefined) {
      if (entry.enabled) {
        throw new ConfigError(
          `plugins["${name}"] is enabled, but no plugin package of that name is in the project's dependencies: npm install ${name}`,
          ['plugins', name, 'enabled'],
        )
      }
      continue
    }
    if (!entry.enabled) continue
    const declared = plugin.descriptor.config ?? []
    for (const [setting, value] of Object.entries(entry)) {
      if (setting === 'enabled') continue
      const key = declared.find(candidate => candidate.path === setting)
      if (key === undefined) {
        throw new ConfigError(
          `plugins["${name}"].${setting} is not a setting of ${name}${declared.length > 0 ? ` (its settings: ${declared.map(k => k.path).join(', ')})` : ''}`,
          ['plugins', name, setting],
        )
      }
      const problem = settingProblem(key, value)
      if (problem !== undefined) {
        throw new ConfigError(`plugins["${name}"].${setting} ${problem}`, [
          'plugins',
          name,
          setting,
        ])
      }
    }
    for (const key of declared) {
      if (
        key.requiredWhen !== undefined &&
        holds(key.requiredWhen, { capabilities, config, plugins }, plugin) &&
        isBlank(pluginConfigValue(config, plugin, key.path))
      ) {
        throw new ConfigError(
          key.requiredMessage ?? `plugins["${name}"].${key.path} is required: ${key.description}`,
          ['plugins', name, key.path],
        )
      }
    }
  }
  const names = new Map<string, string>()
  for (const plugin of plugins.filter(candidate => capabilities[ownCapability(candidate)])) {
    const other = names.get(plugin.descriptor.name)
    if (other !== undefined) {
      throw new Error(
        `${other} and ${plugin.package} both register the plugin "${plugin.descriptor.name}"; turn one of them off.`,
      )
    }
    names.set(plugin.descriptor.name, plugin.package)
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
