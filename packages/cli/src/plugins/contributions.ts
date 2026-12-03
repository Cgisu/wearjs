import { ConfigError, type WearConfig } from '../config'
import type { ShellCapabilities } from '../platforms/capabilities'
import { BUILTIN_PLUGINS, pluginCapability, pluginSlug, type BuiltinPlugin } from './builtin'
import type { ConfigRef, HostFeatureRequest, WearPluginDescriptor, When } from './descriptor'
import { LIST_ORDER, type ListName } from './order'

/**
 * What a generator reads from the descriptors: the entries of the enabled
 * plugins whose `when` holds, in the order of each list (order.ts).
 */

/** What a `When` is evaluated against. */
export interface WhenContext {
  capabilities: ShellCapabilities
  config: WearConfig
  /** Wear OS: the target API level the project builds for. */
  targetSdk?: number
}

/** The value at a dotted path of the configuration, e.g. `watchos.sessionType`. */
export const configValue = (config: WearConfig, dotted: string): unknown =>
  dotted
    .split('.')
    .reduce<unknown>(
      (value, key) =>
        typeof value === 'object' && value !== null
          ? (value as Record<string, unknown>)[key]
          : undefined,
      config,
    )

const capabilityOn = (context: WhenContext, key: string): boolean =>
  Boolean((context.capabilities as Record<string, boolean>)[key])

export const holds = (when: When | undefined, context: WhenContext): boolean => {
  if (when === undefined) return true
  if ('capability' in when) return capabilityOn(context, when.capability)
  if ('platformCapability' in when) return capabilityOn(context, when.platformCapability)
  if ('config' in when) {
    const value = configValue(context.config, when.config)
    return when.equals === undefined
      ? value !== undefined && value !== false
      : value === when.equals
  }
  if ('targetSdkAtLeast' in when) {
    if (context.targetSdk === undefined) throw new Error('targetSdkAtLeast outside Wear OS')
    return context.targetSdk >= when.targetSdkAtLeast
  }
  if ('not' in when) return !holds(when.not, context)
  if ('all' in when) return when.all.every(part => holds(part, context))
  return when.any.some(part => holds(part, context))
}

/** The capability a condition names first, if any. */
const namedCapability = (when: When): string | undefined => {
  if ('capability' in when) return when.capability
  if ('all' in when && when.all.length > 0) return namedCapability(when.all[0])
  return undefined
}

/** The capability an entry is listed under: the one its `when` names first, else the plugin's own. */
export const entryGroup = (descriptor: WearPluginDescriptor, when: When | undefined): string =>
  (when && namedCapability(when)) ?? descriptor.capabilities[0].key

/** The built-in plugins whose own capability is on, in table order. */
export const enabledPlugins = (capabilities: ShellCapabilities): readonly BuiltinPlugin[] =>
  BUILTIN_PLUGINS.filter(plugin => capabilities[pluginCapability(plugin)])

export interface Contribution<T> {
  plugin: BuiltinPlugin
  /** The capability the entry is listed under. */
  group: string
  entry: T
}

/** An entry's condition; entries of a kind without one always apply. */
const whenOf = (entry: object): When | undefined => (entry as { readonly when?: When }).when

/**
 * The entries one list takes from the enabled plugins, ordered by the list's
 * table and, within a capability, as the descriptor lists them.
 */
export const contributions = <T extends object>(
  list: ListName,
  context: WhenContext,
  pick: (descriptor: WearPluginDescriptor) => readonly T[] | undefined,
): Contribution<T>[] => {
  const found: Contribution<T>[] = enabledPlugins(context.capabilities).flatMap(plugin =>
    (pick(plugin.descriptor) ?? [])
      .filter(entry => holds(whenOf(entry), context))
      .map(entry => ({ plugin, group: entryGroup(plugin.descriptor, whenOf(entry)), entry })),
  )
  return inListOrder(list, found)
}

/**
 * Items ordered by the list's table; items of one capability keep their
 * order (Array.prototype.sort is stable), and capabilities the table does
 * not name come last.
 */
export const inListOrder = <I extends { group: string }>(list: ListName, items: I[]): I[] => {
  const order: readonly string[] = LIST_ORDER[list]
  const rank = (group: string): number => {
    const index = order.indexOf(group)
    return index === -1 ? order.length : index
  }
  return [...items].sort((a, b) => rank(a.group) - rank(b.group))
}

/** The entries alone, for a list whose renderer does not need the plugin. */
export const entries = <T extends object>(
  list: ListName,
  context: WhenContext,
  pick: (descriptor: WearPluginDescriptor) => readonly T[] | undefined,
): T[] => contributions(list, context, pick).map(found => found.entry)

/**
 * The shell features (implemented in the CLI) the enabled plugins ask for,
 * each with the capability it is listed under.
 */
export const hostFeatureRequests = <F extends string>(
  context: WhenContext,
  pick: (descriptor: WearPluginDescriptor) => readonly HostFeatureRequest<F>[] | undefined,
): { plugin: BuiltinPlugin; group: string; feature: F }[] =>
  enabledPlugins(context.capabilities).flatMap(plugin =>
    (pick(plugin.descriptor) ?? []).flatMap(request => {
      const { feature, when } =
        typeof request === 'string' ? { feature: request, when: undefined } : request
      return holds(when, context)
        ? [{ plugin, group: entryGroup(plugin.descriptor, when), feature }]
        : []
    }),
  )

/** The watchOS host features the enabled plugins ask for. */
export const watchosHostFeatures = (context: WhenContext) =>
  hostFeatureRequests(context, descriptor => descriptor.watchos?.hostFeatures)

/** The Wear OS host features the enabled plugins ask for. */
export const wearosHostFeatures = (context: WhenContext) =>
  hostFeatureRequests(context, descriptor => descriptor.wearos?.hostFeatures)

/** Whether a watchOS host feature is on. */
export const hasWatchosFeature = (context: WhenContext, feature: 'companionApp'): boolean =>
  watchosHostFeatures(context).some(request => request.feature === feature)

/** Whether a Wear OS host feature is on. */
export const hasWearosFeature = (
  context: WhenContext,
  feature: 'phoneModule' | 'googleServices' | 'backupExclusion',
): boolean => wearosHostFeatures(context).some(request => request.feature === feature)

/** A configuration value a descriptor entry names, as text (absent: empty). */
export const configText = (config: WearConfig, ref: ConfigRef): string => {
  const value = configValue(config, ref.config)
  return value === undefined ? '' : String(value)
}

/**
 * The file a descriptor names (`native/watchos/WearHealth.swift`), relative to
 * the CLI's `native/` folder, where a built-in plugin's `native/` folder is
 * `plugins/<slug>/` for now.
 */
export const nativeSourcePath = (plugin: BuiltinPlugin, from: string): string => {
  if (!from.startsWith('native/')) {
    throw new Error(`${plugin.package}: "${from}" is not under the plugin's native/ folder`)
  }
  return `plugins/${pluginSlug(plugin)}/${from.slice('native/'.length)}`
}

/** Every file a built-in plugin's descriptor names, relative to the CLI's `native/` folder. */
export const descriptorNativeFiles = (plugin: BuiltinPlugin): string[] => {
  const { watchos, wearos } = plugin.descriptor
  return [
    ...(watchos?.sources ?? []),
    ...(watchos?.tests ?? []),
    ...(wearos?.sources ?? []),
    ...(wearos?.tests ?? []),
    ...(wearos?.resources ?? []),
  ].map(file => nativeSourcePath(plugin, file.from))
}

const isBlank = (value: unknown): boolean => typeof value !== 'string' || value.trim() === ''

/**
 * Stops with the descriptor's message when an enabled plugin needs a key of
 * this platform's section (`watchos.` or `wearos.`) that is not set. Keys
 * without a message are checked by the CLI's own code (health's two texts,
 * the Google services file).
 */
export const requireConfigKeys = (context: WhenContext, section: 'watchos' | 'wearos'): void => {
  for (const plugin of enabledPlugins(context.capabilities)) {
    for (const key of plugin.descriptor.config ?? []) {
      if (
        key.requiredMessage !== undefined &&
        key.requiredWhen !== undefined &&
        key.path.startsWith(`${section}.`) &&
        holds(key.requiredWhen, context) &&
        isBlank(configValue(context.config, key.path))
      ) {
        throw new ConfigError(key.requiredMessage)
      }
    }
  }
}
