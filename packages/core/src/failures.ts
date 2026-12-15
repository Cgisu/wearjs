import { WearError, sourceOfMessage, type BridgeErrorCode } from './errors'
import type { WearPlatform } from './types'

/** Defined by the CLI: `true` in development bundles, `false` in release bundles. */
declare const __WEAR_DEV__: unknown

/**
 * Where a failure is raised: the Swift handler (`watchos`), the Kotlin
 * handler (`wearos`), the development fallback (`dev`), JavaScript before
 * the call crosses the bridge (`js`), or the phone side of a plugin that
 * has one, in the iPhone app (`ios`) or the Android phone app (`android`).
 */
export type FailureSite = 'watchos' | 'wearos' | 'ios' | 'android' | 'dev' | 'js'

/** One failure of a plugin: its code, its message and where it is raised. */
export interface FailureSpec {
  readonly code: BridgeErrorCode
  /** The message, with `{name}` placeholders. `{method}` is the bridge method. */
  readonly message: string
  /**
   * Where the failure is raised: the Swift handler, the Kotlin handler, the
   * development fallback, JavaScript before the call crosses the bridge, or
   * the phone side of the plugin on an iPhone or an Android phone.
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

const CALL_PREFIX = /^([A-Z][A-Za-z0-9]*)\.([A-Za-z][A-Za-z0-9]*)\b/

const PLATFORM_NAMES: Record<string, string> = { watchos: 'watchOS', wearos: 'Wear OS' }

/** The placeholders of `message` that `params` has no value for. */
const missingParams = (
  message: string,
  params: Readonly<Record<string, string | number>>,
): string[] => {
  const missing: string[] = []
  message.replace(PLACEHOLDER, (whole: string, name: string) => {
    if (!Object.prototype.hasOwnProperty.call(params, name) && missing.indexOf(name) < 0) {
      missing.push(name)
    }
    return whole
  })
  return missing
}

/** A call that a failure of a table is to answer; see {@link failureAnswer}. */
export interface AnsweredCall {
  /** The plugin name on the bridge (`Health`). */
  plugin: string
  /** The bridge method (`readHeartRate`). */
  method: string
  /** The platform whose shell answers; `dev` for the browser preview, which accepts every shell. */
  platform: WearPlatform
  /** Values of the message's placeholders; `{method}` is the call's method. */
  params?: Readonly<Record<string, string | number>>
}

/**
 * The failure `id` of `table` as the answer of a call, as a shell would give
 * it: the error the call rejects with, or the reason no shell answers the
 * call so. The entry must be in the table, of the call's plugin, raised by a
 * shell (not only by the plugin's JavaScript or its development fallback),
 * by the shell of `platform`, and of the call's method when its message names
 * one; each placeholder of its message needs a value. The developer tools
 * check the answers they are asked to give with it, and so does a testing
 * kit that answers plugin calls from failure tables.
 */
export function failureAnswer(
  table: FailureTable<string>,
  id: string,
  call: AnsweredCall,
): { error: WearError } | { refused: string } {
  const { plugin, method, platform } = call
  if (table.plugin !== plugin) {
    return { refused: `${table.plugin}.${id} is a failure of ${table.plugin}, not of ${plugin}.` }
  }
  if (!Object.prototype.hasOwnProperty.call(table.specs, id)) {
    return { refused: `${plugin} has no failure "${id}" in its failure table.` }
  }
  const spec = table.specs[id]
  const shells = spec.sites.filter(site => site === 'watchos' || site === 'wearos')
  if (shells.length === 0 && spec.sites.some(site => site === 'ios' || site === 'android')) {
    return {
      refused: `${plugin}.${id} is raised by the phone side of ${plugin}, not by a watch's shell, so it cannot answer a call.`,
    }
  }
  if (shells.length === 0) {
    return {
      refused: `${plugin}.${id} is raised by the plugin's JavaScript, not by a shell, so it cannot answer a call.`,
    }
  }
  if (platform !== 'dev' && shells.indexOf(platform) < 0) {
    return { refused: `${plugin}.${id} is not raised on ${PLATFORM_NAMES[platform] ?? platform}.` }
  }
  const fixed = CALL_PREFIX.exec(spec.message)
  if (fixed !== null && fixed[1] === plugin && fixed[2] !== method) {
    return {
      refused: `${plugin}.${id} is a failure of ${plugin}.${fixed[2]}, not of ${plugin}.${method}.`,
    }
  }
  const params: Record<string, string | number> = { ...(call.params ?? {}), method }
  const missing = missingParams(spec.message, params)
  if (missing.length > 0) {
    return {
      refused: `${plugin}.${id} needs a value for ${missing.map(name => `{${name}}`).join(', ')}.`,
    }
  }
  return { error: table.error(id, params) }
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
