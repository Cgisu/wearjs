import type { PluginImplementation, PluginImplementations, RegisterPluginOptions } from './types'
import { UnimplementedError } from './errors'
import { getPlatform } from './platform'

const resolveImplementation = async <T>(candidate: PluginImplementation<T>): Promise<T> => {
  if (typeof candidate === 'function') {
    return await (candidate as () => T | Promise<T>)()
  }
  return candidate
}

/**
 * Register a cross-platform plugin.
 *
 * Returns a proxy exposing the plugin API. On the first method call the
 * implementation for the detected platform is resolved (factories may be
 * async so platform code stays lazy). When the platform has no
 * implementation the `fallback` option is used, then `dev`; if none exists
 * the call rejects with {@link UnimplementedError}.
 *
 * ```ts
 * const Haptics = registerPlugin<HapticsPlugin>('Haptics', {
 *   watchos: () => import('./bridge.js').then(m => new m.BridgeHaptics()),
 *   wearos: () => import('./bridge.js').then(m => new m.BridgeHaptics()),
 *   dev: () => import('./dev.js').then(m => new m.DevHaptics()),
 * })
 * ```
 */
export function registerPlugin<T extends object>(
  name: string,
  implementations: PluginImplementations<T>,
  options: RegisterPluginOptions<T> = {},
): T {
  let resolved: Promise<T> | undefined

  const resolve = (): Promise<T> => {
    if (!resolved) {
      const platform = getPlatform()
      const candidate = implementations[platform] ?? options.fallback ?? implementations.dev
      if (candidate === undefined) {
        return Promise.reject(new UnimplementedError(name, platform))
      }
      resolved = resolveImplementation(candidate)
    }
    return resolved
  }

  return new Proxy({} as T, {
    get(_target, prop) {
      if (typeof prop === 'symbol') {
        return undefined
      }
      return (...args: unknown[]) =>
        resolve().then(impl => {
          const method = (impl as Record<string, unknown>)[prop]
          if (typeof method !== 'function') {
            throw new UnimplementedError(`${name}.${prop}`, getPlatform())
          }
          return method.apply(impl, args)
        })
    },
  })
}
