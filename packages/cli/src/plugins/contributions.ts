import { ConfigError, phoneAppGenerated, type WearConfig } from '../config'
import type { ShellCapabilities } from '../platforms/capabilities'
import type {
  ConfigRef,
  HostFeatureRequest,
  WatchosHostFeature,
  WearosHostFeature,
  WearPluginDescriptor,
  When,
} from './descriptor'
import { LIST_ORDER, type ListName } from './order'
import { pluginFilePath, type ResolvedPlugin } from './resolved'

/**
 * What a generator reads from the descriptors: the entries of the enabled
 * plugins whose `when` holds, in the order of each list (order.ts).
 */

/** What a `When` is evaluated against. */
export interface WhenContext {
  capabilities: ShellCapabilities
  config: WearConfig
  /** The project's plugins (the platform context's), in the order of the built-in table. */
  plugins: readonly ResolvedPlugin[]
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

const capabilityOn = (context: Pick<WhenContext, 'capabilities'>, key: string): boolean =>
  Boolean((context.capabilities as Record<string, boolean>)[key])

/**
 * The value of a configuration key a plugin's descriptor names: a dotted path
 * from the top for a built-in plugin, a key of its entry under `plugins` for
 * a plugin from another package.
 */
export const pluginConfigValue = (
  config: WearConfig,
  plugin: Pick<ResolvedPlugin, 'package' | 'firstParty'> | undefined,
  key: string,
): unknown =>
  plugin !== undefined && !plugin.firstParty
    ? config.plugins?.[plugin.package]?.[key]
    : configValue(config, key)

/**
 * Whether a condition holds; `plugin` is the plugin whose descriptor holds it,
 * whose configuration keys its `config` conditions name.
 */
export const holds = (
  when: When | undefined,
  context: WhenContext,
  plugin?: Pick<ResolvedPlugin, 'package' | 'firstParty'>,
): boolean => {
  if (when === undefined) return true
  if ('capability' in when) return capabilityOn(context, when.capability)
  if ('platformCapability' in when) return capabilityOn(context, when.platformCapability)
  if ('config' in when) {
    const value = pluginConfigValue(context.config, plugin, when.config)
    return when.equals === undefined
      ? value !== undefined && value !== false
      : value === when.equals
  }
  if ('targetSdkAtLeast' in when) {
    if (context.targetSdk === undefined) throw new Error('targetSdkAtLeast outside Wear OS')
    return context.targetSdk >= when.targetSdkAtLeast
  }
  if ('not' in when) return !holds(when.not, context, plugin)
  if ('all' in when) return when.all.every(part => holds(part, context, plugin))
  return when.any.some(part => holds(part, context, plugin))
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

/** The capability that turns a plugin on: the first its descriptor declares. */
export const ownCapability = (plugin: Pick<ResolvedPlugin, 'descriptor'>): string =>
  plugin.descriptor.capabilities[0].key

/** The project's plugins whose own capability is on, in the order of the context. */
export const enabledPlugins = (
  context: Pick<WhenContext, 'capabilities' | 'plugins'>,
): readonly ResolvedPlugin[] =>
  context.plugins.filter(plugin => capabilityOn(context, ownCapability(plugin)))

export interface Contribution<T> {
  plugin: ResolvedPlugin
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
  const found: Contribution<T>[] = enabledPlugins(context).flatMap(plugin =>
    (pick(plugin.descriptor) ?? [])
      .filter(entry => holds(whenOf(entry), context, plugin))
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
): { plugin: ResolvedPlugin; group: string; feature: F }[] =>
  enabledPlugins(context).flatMap(plugin =>
    (pick(plugin.descriptor) ?? []).flatMap(request => {
      const { feature, when } =
        typeof request === 'string' ? { feature: request, when: undefined } : request
      return holds(when, context, plugin)
        ? [{ plugin, group: entryGroup(plugin.descriptor, when), feature }]
        : []
    }),
  )

/** The host features that are a phone app, which `phoneLink.phoneApp: "external"` leaves to the developer. */
const PHONE_APP_FEATURES: readonly string[] = ['companionApp', 'phoneModule']

/** The requests without the phone app when the project's phone app is its own. */
const withoutExternalPhoneApp = <R extends { feature: string }>(
  context: WhenContext,
  requests: R[],
): R[] =>
  phoneAppGenerated(context.config)
    ? requests
    : requests.filter(request => !PHONE_APP_FEATURES.includes(request.feature))

/** The watchOS host features the enabled plugins ask for. */
export const watchosHostFeatures = (context: WhenContext) =>
  withoutExternalPhoneApp(
    context,
    hostFeatureRequests(context, descriptor => descriptor.watchos?.hostFeatures),
  )

/** The Wear OS host features the enabled plugins ask for. */
export const wearosHostFeatures = (context: WhenContext) =>
  withoutExternalPhoneApp(
    context,
    hostFeatureRequests(context, descriptor => descriptor.wearos?.hostFeatures),
  )

/** Whether a watchOS host feature is on. */
export const hasWatchosFeature = (context: WhenContext, feature: WatchosHostFeature): boolean =>
  watchosHostFeatures(context).some(request => request.feature === feature)

/** Whether a Wear OS host feature is on. */
export const hasWearosFeature = (context: WhenContext, feature: WearosHostFeature): boolean =>
  wearosHostFeatures(context).some(request => request.feature === feature)

/** A configuration value a plugin's descriptor entry names, as text (absent: empty). */
export const configText = (
  config: WearConfig,
  ref: ConfigRef,
  plugin?: Pick<ResolvedPlugin, 'package' | 'firstParty'>,
): string => {
  const value = pluginConfigValue(config, plugin, ref.config)
  return value === undefined ? '' : String(value)
}

/** Every file a plugin's descriptor names, as paths on disk. */
export const descriptorNativeFiles = (plugin: ResolvedPlugin): string[] => {
  const { watchos, wearos } = plugin.descriptor
  return [
    ...(watchos?.sources ?? []),
    ...(watchos?.tests ?? []),
    ...(wearos?.sources ?? []),
    ...(wearos?.tests ?? []),
    ...(wearos?.resources ?? []),
  ].map(file => pluginFilePath(plugin, file.from))
}

/** Not a text with something in it. */
export const isBlank = (value: unknown): boolean => typeof value !== 'string' || value.trim() === ''

/**
 * Stops with the descriptor's message when an enabled plugin needs a key of
 * this platform's section (`watchos.` or `wearos.`) that is not set. Keys
 * without a message are checked by the CLI's own code (health's two texts,
 * the Google services file).
 */
export const requireConfigKeys = (context: WhenContext, section: 'watchos' | 'wearos'): void => {
  for (const plugin of enabledPlugins(context)) {
    for (const key of plugin.descriptor.config ?? []) {
      if (
        key.requiredMessage !== undefined &&
        key.requiredWhen !== undefined &&
        key.path.startsWith(`${section}.`) &&
        holds(key.requiredWhen, context, plugin) &&
        isBlank(configValue(context.config, key.path))
      ) {
        throw new ConfigError(key.requiredMessage)
      }
    }
  }
}
