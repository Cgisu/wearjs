import type { PluginImplementation, PluginImplementations, RegisterPluginOptions } from './types'
import { UnimplementedError, WearError } from './errors'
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
  const pick = (): PluginImplementation<T> | undefined =>
    implementations[getPlatform()] ?? options.fallback ?? implementations.dev

  // Rhino (Wear OS) has no ES2015 Proxy. When it is unavailable, resolve the
  // platform implementation eagerly and return it directly — the watch
  // factories are synchronous (`() => new BridgeX()`), so a plain instance
  // with real async methods preserves the promise-returning API. Async
  // factories (lazy dev imports) only run where Proxy exists.
  if (typeof Proxy === 'undefined') {
    const candidate = pick()
    if (candidate === undefined) {
      throw new UnimplementedError(name, getPlatform())
    }
    const impl = typeof candidate === 'function' ? (candidate as () => T)() : candidate
    if (impl instanceof Promise) {
      throw new WearError(
        `Plugin "${name}" needs a synchronous implementation on ${getPlatform()} (no Proxy)`,
        'ASYNC_IMPL',
      )
    }
    return impl
  }

  let resolved: Promise<T> | undefined
  const resolve = (): Promise<T> => {
    if (!resolved) {
      const candidate = pick()
      if (candidate === undefined) {
        return Promise.reject(new UnimplementedError(name, getPlatform()))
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
