import { WearError, sourceOfMessage, type BridgeErrorCode } from './errors'

/** Defined by the CLI: `true` in development bundles, `false` in release bundles. */
declare const __WEAR_DEV__: unknown

/**
 * Where a failure is raised: the Swift handler (`watchos`), the Kotlin
 * handler (`wearos`), the development fallback (`dev`), or JavaScript before
 * the call crosses the bridge (`js`).
 */
export type FailureSite = 'watchos' | 'wearos' | 'dev' | 'js'

/** One failure of a plugin: its code, its message and where it is raised. */
export interface FailureSpec {
  readonly code: BridgeErrorCode
  /** The message, with `{name}` placeholders. `{method}` is the bridge method. */
  readonly message: string
  /**
   * Where the failure is raised: the Swift handler, the Kotlin handler, the
   * development fallback, or JavaScript before the call crosses the bridge.
   */
  readonly sites: readonly FailureSite[]
}

/** The failures of one plugin; see {@link defineFailures}. */
export interface FailureTable<K extends string> {
  /** The plugin name on the bridge, e.g. `Motion`. */
  readonly plugin: string
  readonly specs: Readonly<Record<K, FailureSpec>>
  /**
   * A {@link WearError} of the entry `id`: the message with each `{name}`
   * replaced by `params[name]`, the entry's code, and `plugin` and `method`
   * set. `method` is `params.method` when given, else the method the message
   * starts with (`Motion.startUpdates failed: …`); `plugin` is
   * `params.plugin` when given, else the table's plugin.
   */
  error(id: K, params?: Readonly<Record<string, string | number>>): WearError
}

// A placeholder: `{name}`. A brace followed by a space (`{ daily: [...] }`)
// is message text.
const PLACEHOLDER = /\{([A-Za-z_][A-Za-z0-9_]*)\}/g

/**
 * The text of `message` with its placeholders replaced. A placeholder with
 * no parameter throws a `TypeError`, except in a release bundle, where the
 * placeholder is left as it is.
 */
export function formatFailure(
  message: string,
  params: Readonly<Record<string, string | number>> = {},
): string {
  return message.replace(PLACEHOLDER, (whole: string, name: string) => {
    if (Object.prototype.hasOwnProperty.call(params, name)) return String(params[name])
    if (typeof __WEAR_DEV__ !== 'undefined' && __WEAR_DEV__ === false) return whole
    throw new TypeError(`The failure message "${message}" needs the parameter "${name}"`)
  })
}

/**
 * The failure table of a plugin: every failure its handlers, its
 * development fallback and its JavaScript raise, with the code each one has.
 * The plugin's JavaScript builds its failures with {@link FailureTable.error};
 * the native sources write the same messages with the same codes, which a
 * spec checks against the table.
 *
 * ```ts
 * export const MOTION_FAILURES = defineFailures('Motion', {
 *   noSensor: {
 *     code: 'UNAVAILABLE',
 *     message: 'Motion.startUpdates failed: this watch has no {sensor} sensor',
 *     sites: ['watchos', 'wearos', 'dev'],
 *   },
 * })
 * throw MOTION_FAILURES.error('noSensor', { sensor: 'altitude' })
 * ```
 */
export function defineFailures<K extends string>(
  plugin: string,
  specs: Readonly<Record<K, FailureSpec>>,
): FailureTable<K> {
  return {
    plugin,
    specs,
    error(id: K, params: Readonly<Record<string, string | number>> = {}): WearError {
      if (!Object.prototype.hasOwnProperty.call(specs, id)) {
        throw new TypeError(`${plugin} has no failure "${id}"`)
      }
      const spec = specs[id]
      const message = formatFailure(spec.message, params)
      const method =
        params.method !== undefined ? String(params.method) : sourceOfMessage(message).method
      const source: { plugin: string; method?: string } = {
        plugin: params.plugin !== undefined ? String(params.plugin) : plugin,
      }
      if (method !== undefined) source.method = method
      return new WearError(message, spec.code, source)
    },
  }
}

/**
 * The failures the runtime of a shell raises itself, outside any plugin: a
 * plugin whose capability is off, a method the shell has no handler for, and
 * the render sink `Ui`. `{setting}` is what the generated disabled-plugin map
 * holds for the plugin: `"capabilities": { "<key>": true }` for a built-in
 * plugin.
 */
export const BRIDGE_FAILURES = defineFailures('Ui', {
  disabled: {
    code: 'DISABLED',
    message: '{plugin} is disabled: set {setting} in wear.config.json and run wear sync',
    sites: ['watchos', 'wearos'],
  },
  notImplemented: {
    code: 'NOT_IMPLEMENTED',
    message: '{plugin}.{method} is not implemented on {platform}',
    sites: ['watchos', 'wearos'],
  },
  unsupportedMethod: {
    code: 'NOT_IMPLEMENTED',
    message: 'Ui.{method} is not supported',
    sites: ['watchos', 'wearos'],
  },
  invalidRenderPayload: {
    code: 'INVALID_ARGUMENT',
    message: 'invalid render payload',
    sites: ['wearos'],
  },
  invalidRenderPayloadReason: {
    code: 'INVALID_ARGUMENT',
    message: 'invalid render payload: {reason}',
    sites: ['watchos'],
  },
  invalidSnapshot: {
    code: 'INVALID_ARGUMENT',
    message: 'invalid snapshot',
    sites: ['watchos', 'wearos'],
  },
  invalidLevels: {
    code: 'INVALID_ARGUMENT',
    message: 'invalid levels',
    sites: ['watchos', 'wearos'],
  },
  snapshotNotWritten: {
    code: 'NATIVE_ERROR',
    message: 'the snapshot could not be written',
    sites: ['watchos', 'wearos'],
  },
})
