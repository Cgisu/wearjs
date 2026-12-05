import type {
  PluginImplementation,
  PluginImplementations,
  RegisterPluginOptions,
  WearPlatform,
} from './types'
import { REDACTED } from './bridge'
import { notePlugin, takeAnswer } from './devtools/answers'
import { emitDevtools } from './devtools/hook'
import { UnimplementedError, WearError } from './errors'
import { getPlatform } from './platform'

/** Defined by the CLI: `true` in development bundles, `false` in release bundles. */
declare const __WEAR_DEV__: unknown

let previewCalls = 0

/**
 * A call of the plugin's API in the browser preview, traced as the bridge
 * traces a call on a watch: a request, then a response with the result, or
 * the error and its code. The development fallback answers it (`fallback`),
 * unless the developer tools set an answer for the method
 * (`setPluginAnswer`), which answers it instead (`simulated`): a failure
 * rejects the call, and permissions denied resolves it with what the plugin's
 * description makes of the fallback (`preview`). The arguments
 * and the result of a method the plugin lists in `redact` are shown as
 * {@link REDACTED}, as on a watch. The trace is on the returned promise, so a
 * rejection reaches the caller as it is.
 */
function previewCall(
  plugin: string,
  method: string,
  args: unknown[],
  redact: boolean,
  run: () => Promise<unknown>,
  fallback: () => Promise<unknown>,
): Promise<unknown> {
  const callbackId = `${plugin}.${method}.preview-${++previewCalls}`
  const startedAt = Date.now()
  const answer = takeAnswer(plugin, method)
  const via = answer === undefined ? { fallback: true } : { simulated: true }
  const shown = args.length === 0 ? undefined : args.length === 1 ? args[0] : args
  emitDevtools({
    type: 'bridge',
    phase: 'request',
    plugin,
    method,
    callbackId,
    args: redact && shown !== undefined ? REDACTED : shown,
    ...(redact ? { redacted: true } : {}),
    ...via,
  })
  const respond = (outcome: { data?: unknown; error?: string; code?: string }): void =>
    emitDevtools({
      type: 'bridge',
      phase: 'response',
      plugin,
      method,
      callbackId,
      ...outcome,
      ...(redact ? { redacted: true } : {}),
      durationMs: Date.now() - startedAt,
      ...via,
    })
  const settled =
    answer === undefined
      ? run()
      : answer.kind === 'reject'
        ? Promise.reject(answer.error)
        : fallback().then(impl => answer.denial.preview(impl, args[0]))
  return settled.then(
    result => {
      respond({ data: redact && result !== undefined ? REDACTED : result })
      return result
    },
    (error: unknown) => {
      const code = (error as { code?: unknown } | null)?.code
      respond({
        error: error instanceof Error ? error.message : String(error),
        code: typeof code === 'string' ? code : undefined,
      })
      throw error
    },
  )
}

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
 * option is used; in development the `dev` entry comes first and `fallback`
 * after it. A watch never runs the `dev` entry: a simulated implementation
 * there would answer with invented data. If none exists, registration throws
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
  if (typeof __WEAR_DEV__ !== 'undefined' && __WEAR_DEV__ === true) {
    notePlugin(name)
  }

  const pick = (): PluginImplementation<T> | undefined => {
    const platform = getPlatform()
    if (platform === 'dev') return implementations.dev ?? options.fallback
    // A watch never runs a simulated implementation: only its own entry or an
    // explicit fallback.
    return implementations[platform] ?? options.fallback
  }

  // Rhino (Wear OS) has no ES2015 Proxy. In development, where Proxy exists,
  // the implementation is resolved lazily, so an async factory (a lazy dev
  // import) can be awaited. The use of Proxy stays inside the branch that
  // tests for it, so `wear sync` does not report it for a Wear OS bundle.
  // eslint-disable-next-line no-restricted-globals -- feature test for the lazy path
  if (getPlatform() === 'dev' && typeof Proxy !== 'undefined') {
    const redacted = options.redact ?? []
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

    // eslint-disable-next-line no-restricted-globals -- guarded by the typeof test above
    return new Proxy({} as T, {
      get(_target, prop) {
        // Without a `then`, `await Plugin` resolves to the API instead of
        // waiting on a call that never settles.
        if (typeof prop === 'symbol' || prop === 'then') {
          return undefined
        }
        return (...args: unknown[]) => {
          const run = (): Promise<unknown> =>
            resolve().then(impl => {
              const method = (impl as Record<string, unknown>)[prop]
              if (typeof method !== 'function') {
                throw new UnimplementedError(`${name}.${prop}`, getPlatform())
              }
              return method.apply(impl, args)
            })
          if (typeof __WEAR_DEV__ !== 'undefined' && __WEAR_DEV__ === true) {
            return previewCall(name, prop, args, redacted.indexOf(prop) >= 0, run, resolve)
          }
          return run()
        }
      },
    })
  }

  // On a watch, and wherever Proxy is missing, the platform
  // implementation is resolved eagerly, so every watch behaves the same. The
  // watch factories are synchronous (`() => new BridgeX()`).
  const candidate = pick()
  if (candidate === undefined) {
    throw unimplemented(name, getPlatform(), implementations.dev !== undefined)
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

/**
 * The error for a plugin with no implementation for `platform`. On a watch,
 * when the plugin has a `dev` entry, the message says why that entry is not
 * used and what to do.
 */
const unimplemented = (
  name: string,
  platform: WearPlatform,
  hasDev: boolean,
): UnimplementedError => {
  const error = new UnimplementedError(name, platform)
  if (hasDev && platform !== 'dev') {
    error.message =
      `"${name}" has no implementation for platform "${platform}"; it only has a development implementation, which does not run on a watch. ` +
      `Add a "${platform}" entry, or pass { fallback } to run JavaScript there on purpose.`
  }
  return error
}
