import type { WearPlatform } from './types'

/**
 * The codes a shell may answer a bridge call with, in the order of the
 * generated Swift and Kotlin enums (`WearErrorCode`), which are written from
 * this list.
 *
 * - `CANCELLED` — the user dismissed a prompt or a sheet
 * - `PERMISSION_DENIED` — a permission the call needs is not granted
 * - `UNAVAILABLE` — the watch, the platform or a paired device cannot do it
 *   right now (no sensor, no network, phone not reachable, not on this platform)
 * - `DISABLED` — the plugin's capability is off in `wear.config.json`, or the
 *   feature is not set up for this app
 * - `NOT_IMPLEMENTED` — the plugin has no implementation for this platform
 * - `INVALID_ARGUMENT` — an argument is outside the documented limits
 * - `TIMEOUT` — no answer within the time the call allows
 * - `NATIVE_ERROR` — the shell reported a failure with no more specific code
 */
export const BRIDGE_ERROR_CODES = [
  'CANCELLED',
  'PERMISSION_DENIED',
  'UNAVAILABLE',
  'DISABLED',
  'NOT_IMPLEMENTED',
  'INVALID_ARGUMENT',
  'TIMEOUT',
  'NATIVE_ERROR',
] as const

/** A code a shell may answer a bridge call with; see {@link BRIDGE_ERROR_CODES}. */
export type BridgeErrorCode = (typeof BRIDGE_ERROR_CODES)[number]

/**
 * Codes only the JavaScript runtime raises.
 *
 * - `INVALID_RESPONSE` — the shell's answer could not be read, or it named a
 *   code that is not in {@link BRIDGE_ERROR_CODES}
 * - `BRIDGE_NOT_FOUND` — no host bridge exists for the platform
 * - `ASYNC_IMPL` — a watch implementation was registered with an async factory
 * - `INCOMPATIBLE_SHELL` — the native shell speaks another bridge protocol
 *   version than the script
 */
export const LOCAL_ERROR_CODES = [
  'INVALID_RESPONSE',
  'BRIDGE_NOT_FOUND',
  'ASYNC_IMPL',
  'INCOMPATIBLE_SHELL',
] as const

/**
 * Why a wear.js call failed: a {@link BridgeErrorCode} or one of the
 * {@link LOCAL_ERROR_CODES}. Apps branch on `error.code`; the message is for
 * people and may change.
 */
export type WearErrorCode = BridgeErrorCode | (typeof LOCAL_ERROR_CODES)[number]

/** Every {@link WearErrorCode}: the bridge codes, then the local ones. */
export const WEAR_ERROR_CODES: readonly WearErrorCode[] = [
  ...BRIDGE_ERROR_CODES,
  ...LOCAL_ERROR_CODES,
]

/** Whether `value` is one of {@link BRIDGE_ERROR_CODES}. */
export const isBridgeErrorCode = (value: unknown): value is BridgeErrorCode =>
  typeof value === 'string' && (BRIDGE_ERROR_CODES as readonly string[]).indexOf(value) >= 0

/** Whether `value` is one of {@link WEAR_ERROR_CODES}. */
export const isWearErrorCode = (value: unknown): value is WearErrorCode =>
  typeof value === 'string' && (WEAR_ERROR_CODES as readonly string[]).indexOf(value) >= 0

/** Where an error came from, when a plugin call raised it. */
export interface WearErrorSource {
  /** The plugin name on the bridge, e.g. `Health`. */
  plugin?: string
  /** The method that failed, e.g. `startWorkout`. */
  method?: string
}

/**
 * Base error for everything thrown by wear.js. `code` tells the reason (see
 * {@link WearErrorCode}); `plugin` and `method` name the call when a plugin
 * raised it.
 */
export class WearError extends Error {
  readonly code: WearErrorCode
  readonly plugin?: string
  readonly method?: string

  constructor(message: string, code: WearErrorCode, source: WearErrorSource = {}) {
    super(message)
    // Lowered to ES5, a subclass of Error gets a plain Error back from the
    // super call. `wear sync` corrects that for every class it lowers; this
    // keeps `instanceof WearError` (and of its subclasses) true in a bundle
    // lowered by another tool as well.
    const prototype = new.target.prototype
    if (typeof Object.setPrototypeOf === 'function') {
      Object.setPrototypeOf(this, prototype)
    } else {
      ;(this as { __proto__?: object }).__proto__ = prototype
    }
    this.name = 'WearError'
    this.code = code
    if (source.plugin !== undefined) this.plugin = source.plugin
    if (source.method !== undefined) this.method = source.method
  }
}

/** Thrown when a plugin method is called on a platform with no implementation. */
export class UnimplementedError extends WearError {
  constructor(pluginName: string, platform: WearPlatform) {
    super(`"${pluginName}" has no implementation for platform "${platform}"`, 'NOT_IMPLEMENTED')
    this.name = 'UnimplementedError'
  }
}

/** Thrown when the native bridge for the current platform is missing. */
export class BridgeNotFoundError extends WearError {
  constructor(platform: WearPlatform) {
    super(`No native bridge available on platform "${platform}"`, 'BRIDGE_NOT_FOUND')
    this.name = 'BridgeNotFoundError'
  }
}

// `Plugin.method …` at the start of a message names the call.
const CALL_PREFIX = /^([A-Z][A-Za-z0-9]*)\.([A-Za-z][A-Za-z0-9]*)\b/

/** The plugin and method a message starts with (`Health.startWorkout failed: …`), if any. */
export function sourceOfMessage(message: string): WearErrorSource {
  const match = CALL_PREFIX.exec(message)
  return match ? { plugin: match[1], method: match[2] } : {}
}

/**
 * Throw a {@link WearError} with code `INVALID_ARGUMENT`. The plugins check
 * their arguments with it before anything crosses the bridge. `source`
 * defaults to the `Plugin.method` the message starts with.
 */
export function invalidArgument(message: string, source?: WearErrorSource): never {
  throw new WearError(message, 'INVALID_ARGUMENT', source ?? sourceOfMessage(message))
}

/**
 * The {@link WearError} of a failure that a native side answered outside the
 * wear.js bridge, such as the plugin bridge of a phone app: its message, its
 * code when that is one of {@link BRIDGE_ERROR_CODES} and `NATIVE_ERROR`
 * otherwise, and `source`, which defaults to the `Plugin.method` the message
 * starts with.
 */
export function answeredError(message: string, code: unknown, source?: WearErrorSource): WearError {
  return new WearError(
    message,
    isBridgeErrorCode(code) ? code : 'NATIVE_ERROR',
    source ?? sourceOfMessage(message),
  )
}
