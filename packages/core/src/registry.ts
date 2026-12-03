import type { PluginImplementation, PluginImplementations, RegisterPluginOptions } from './types'
import { UnimplementedError, WearError } from './errors'
import { getPlatform } from './platform'

const resolveImplementation = async <T>(candidate: PluginImplementation<T>): Promise<T> => {
  if (typeof candidate === 'function') {
    return await (candidate as () => T | Promise<T>)()
  }
  return candidate
}

// The methods of an implementation, own and inherited (class methods are on
// the prototype chain), each returning a promise: a synchronous throw becomes
// a rejection, as on the lazy path. `then` is left out so the API can be
// awaited, and the implementation itself is not changed.
const wrapMethods = <T extends object>(impl: T): T => {
  const api: Record<string, unknown> = {}
  let source: object | null = impl
  while (source !== null && source !== Object.prototype) {
    for (const key of Object.getOwnPropertyNames(source)) {
      const method = (impl as Record<string, unknown>)[key]
      if (key === 'constructor' || key === 'then' || key in api || typeof method !== 'function') {
        continue
      }
      api[key] = (...args: unknown[]): Promise<unknown> => {
        try {
          return Promise.resolve(method.apply(impl, args))
        } catch (error) {
          return Promise.reject(error)
        }
      }
    }
    source = Object.getPrototypeOf(source) as object | null
  }
  return api as T
}

/**
 * Register a cross-platform plugin.
 *
 * Returns the plugin API, whose every method returns a promise; a method
 * that throws synchronously rejects instead. The API can be awaited and
 * returned from an async function. On a watch (`watchos` and `wearos`) the
 * implementation is resolved at registration, so its factory must be
 * synchronous: keep the `watchos` and `wearos` factories synchronous and
 * reserve async factories for `dev`. In development (`dev`, where `Proxy`
 * exists) it is resolved lazily on the first method call, and its factory
 * may be async. When the platform has no implementation the `fallback`
 * option is used, then `dev`. If none exists, registration throws
 * {@link UnimplementedError} on a watch, and the first call rejects with it
 * in development. A method the implementation lacks is `undefined` on a
 * watch, so calling it throws a `TypeError`; in development the call
 * rejects with {@link UnimplementedError}.
 *
 * ```ts
 * const Haptics = registerPlugin<HapticsPlugin>('Haptics', {
 *   watchos: () => new BridgeHaptics(),
 *   wearos: () => new BridgeHaptics(),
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

  // Rhino (Wear OS) has no ES2015 Proxy. On every watch, and wherever Proxy
  // is missing, the platform implementation is resolved eagerly, so both
  // watches behave the same. The watch factories are synchronous
  // (`() => new BridgeX()`); async factories (lazy dev imports) only run on
  // the lazy path below.
  if (getPlatform() !== 'dev' || typeof Proxy === 'undefined') {
    const candidate = pick()
    if (candidate === undefined) {
      throw new UnimplementedError(name, getPlatform())
    }
    const impl = typeof candidate === 'function' ? (candidate as () => T)() : candidate
    if (impl instanceof Promise) {
      throw new WearError(
        `Plugin "${name}" needs a synchronous implementation on ${getPlatform()}`,
        'ASYNC_IMPL',
      )
    }
    return wrapMethods(impl)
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
      // Without a `then`, `await Plugin` resolves to the API instead of
      // waiting on a call that never settles.
      if (typeof prop === 'symbol' || prop === 'then') {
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
