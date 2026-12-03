import type { WearPlatform } from './types'

/**
 * Why a wear.js call failed. Apps branch on `error.code`; the message is for
 * people and may change.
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
 * - `INVALID_RESPONSE` — the shell's answer could not be read
 * - `BRIDGE_NOT_FOUND` — no host bridge exists for the platform
 * - `ASYNC_IMPL` — a watch implementation was registered with an async factory
 */
export type WearErrorCode =
  | 'CANCELLED'
  | 'PERMISSION_DENIED'
  | 'UNAVAILABLE'
  | 'DISABLED'
  | 'NOT_IMPLEMENTED'
  | 'INVALID_ARGUMENT'
  | 'TIMEOUT'
  | 'NATIVE_ERROR'
  | 'INVALID_RESPONSE'
  | 'BRIDGE_NOT_FOUND'
  | 'ASYNC_IMPL'

/** Every {@link WearErrorCode}. */
export const WEAR_ERROR_CODES: readonly WearErrorCode[] = [
  'CANCELLED',
  'PERMISSION_DENIED',
  'UNAVAILABLE',
  'DISABLED',
  'NOT_IMPLEMENTED',
  'INVALID_ARGUMENT',
  'TIMEOUT',
  'NATIVE_ERROR',
  'INVALID_RESPONSE',
  'BRIDGE_NOT_FOUND',
  'ASYNC_IMPL',
]

/** Whether `value` is one of {@link WEAR_ERROR_CODES}. */
export const isWearErrorCode = (value: unknown): value is WearErrorCode =>
  typeof value === 'string' && (WEAR_ERROR_CODES as string[]).indexOf(value) >= 0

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
    // `wear sync` lowers the bundle to ES5, where a subclass of Error gets a
    // plain Error back from the super call; restoring the prototype keeps
    // `instanceof WearError` (and of its subclasses) true on the watch.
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
 * The code a shell's failure message tells, for shells older than bridge
 * version 1 that send a message without a code (internal to the runtime). The shells word the common reasons the same way on every
 * platforms; anything else stays `NATIVE_ERROR`.
 */
export function codeOfMessage(message: string): WearErrorCode {
  if (/ is disabled: set /.test(message) || / is not set up for this app/.test(message)) {
    return 'DISABLED'
  }
  if (/ failed: cancelled$/.test(message)) return 'CANCELLED'
  if (/ is not implemented on (watchos|wearos)$/.test(message)) return 'NOT_IMPLEMENTED'
  if (
    /call requestPermissions\b/.test(message) ||
    /permission\b.* is not granted/.test(message) ||
    /no sensor permission is granted/.test(message)
  ) {
    return 'PERMISSION_DENIED'
  }
  if (/ failed: no (position|answer from the push service) within /.test(message)) {
    return 'TIMEOUT'
  }
  if (
    / failed: (location is off|not supported on this watch|this watch has no |this watch cannot |this watch does not support )/.test(
      message,
    ) ||
    / failed: not available on (watchOS|Wear OS)$/.test(message) ||
    / is not available on this (device|watch)$/.test(message) ||
    / failed: the (phone|watch) is not reachable$/.test(message) ||
    / failed: the attestation service is not reachable/.test(message) ||
    / failed: too many requests/.test(message) ||
    / failed: Google Play (Store|services) is missing or out of date$/.test(message) ||
    / failed: the phone cannot open the sign-in page$/.test(message) ||
    / failed: no saved credential$/.test(message) ||
    / failed: (no voice for |no audio output$|this watch has no text-to-speech engine$|the text-to-speech engine is not ready$)/.test(
      message,
    )
  ) {
    return 'UNAVAILABLE'
  }
  if (
    CALL_PREFIX.test(message) &&
    (/^\S+ (needs|takes) /.test(message) ||
      / failed: invalid arguments$/.test(message) ||
      / failed: the cloud project number is not valid$/.test(message) ||
      / failed: at most \d+ notifications can be pending$/.test(message) ||
      /; the limit is \d+$/.test(message))
  ) {
    return 'INVALID_ARGUMENT'
  }
  return 'NATIVE_ERROR'
}

/**
 * A {@link WearError} for a plugin failure described by `message`: the code
 * is `code` when given, else the one the message tells (the wording the
 * shells share for common reasons, else `NATIVE_ERROR`), and the source is the `Plugin.method` the message starts with. The
 * development fallbacks reject with it, so `error.code` reads the same as on
 * a watch.
 */
export function pluginError(message: string, code?: WearErrorCode): WearError {
  return new WearError(message, code ?? codeOfMessage(message), sourceOfMessage(message))
}
