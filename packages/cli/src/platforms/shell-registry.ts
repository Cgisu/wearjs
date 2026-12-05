/**
 * The plugin registry of a shell: one generated source that registers the
 * native half of every enabled plugin with the runtime, in the order of the
 * project's plugins (the built-in table's). `WearRuntime` calls
 * `registerWearPlugins` before the app-owned `registerAppPlugins`, so neither
 * the runtime, the app entry nor the activity names a plugin.
 *
 * A plugin takes part on a platform when its descriptor names its native
 * type there (`watchos.plugin`, `wearos.plugin`).
 */
import type { WearPluginDescriptor } from '../plugins/descriptor'
import type { ResolvedPlugin } from '../plugins/resolved'

/** A Swift type name: `WearHapticsPlugin`. */
const SWIFT_TYPE = /^[A-Za-z_][A-Za-z0-9_]*$/

/** A fully qualified Kotlin object: `wearjs.shell.WearHapticsPlugin`. */
const KOTLIN_OBJECT = /^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)*\.[A-Z][A-Za-z0-9_]*$/

/** The plugins the registry of a shell lists. */
type RegistryPlugin = Pick<ResolvedPlugin, 'package'> & {
  readonly descriptor: Pick<WearPluginDescriptor, 'name'> & {
    readonly watchos?: Partial<Pick<WearPluginDescriptor['watchos'], 'plugin' | 'launch'>>
    readonly wearos?: Partial<Pick<WearPluginDescriptor['wearos'], 'plugin'>>
  }
}

const checked = (pattern: RegExp, value: string, owner: RegistryPlugin, field: string): string => {
  if (!pattern.test(value)) {
    throw new Error(`${owner.package}: ${field} "${value}" is not a type name the shell can call`)
  }
  return value
}

/** The watchOS registry, `Sources/WearPlugins.swift`, for the enabled plugins in table order. */
export const wearPluginsSwift = (plugins: readonly RegistryPlugin[]): string => {
  const found = plugins.flatMap(plugin => {
    const watchos = plugin.descriptor.watchos
    if (watchos?.plugin === undefined) return []
    return [
      {
        type: checked(SWIFT_TYPE, watchos.plugin, plugin, 'watchos.plugin'),
        launch: watchos.launch === true,
      },
    ]
  })
  const lines = (calls: string[]): string => calls.map(call => `  ${call}\n`).join('')
  return `import Foundation

/// Registers the native half of every enabled plugin with the runtime, in the
/// order of the built-in plugin table. WearRuntime.init calls it before the
/// app-owned handlers (Native/AppPlugins.swift).
func registerWearPlugins(_ runtime: WearRuntime) {
${lines(found.map(({ type }) => `${type}.register(runtime)`))}}

/// Called once when the app process starts, before any view exists: the
/// plugins that receive what the system hands the app outside the views add
/// their hooks to WearAppEvents here.
func launchWearPlugins() {
${lines(found.filter(({ launch }) => launch).map(({ type }) => `${type}.launch()`))}}
`
}

/** The Wear OS registry, `wearjs/shell/WearPlugins.kt`, for the enabled plugins in table order. */
export const wearPluginsKt = (plugins: readonly RegistryPlugin[]): string => {
  const calls = plugins.flatMap(plugin => {
    const wearos = plugin.descriptor.wearos
    if (wearos?.plugin === undefined) return []
    return [
      `  ${checked(KOTLIN_OBJECT, wearos.plugin, plugin, 'wearos.plugin')}.register(runtime)\n`,
    ]
  })
  return `package wearjs.shell

/**
 * Registers the native half of every enabled plugin with the runtime, in the
 * order of the built-in plugin table. WearRuntime calls it before the
 * app-owned handlers (wearjs/app/AppPlugins.kt).
 */
internal fun registerWearPlugins(runtime: WearRuntime) {
${calls.join('')}}
`
}
