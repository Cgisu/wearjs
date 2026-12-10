import {
  WearError,
  createBridgePlugin,
  describePlugin,
  registerPlugin,
  sourceOfMessage,
} from '@wearjs/core'
import { SECURE_STORAGE_FAILURES } from './failures'

/** Longest key, in UTF-16 code units. */
export const MAX_KEY_LENGTH = 128
/** Longest value, in UTF-16 code units (`String.length`). */
export const MAX_VALUE_LENGTH = 4096

/**
 * String values kept by the platform keystore: Keychain Services on watchOS,
 * an Android Keystore key protecting the values on Wear OS, and memory only
 * in development. The call shapes match `@wearjs/plugin-storage`, plus `keys`.
 */
export interface SecureStoragePlugin {
  get(options: { key: string }): Promise<{ value: string | null }>
  set(options: { key: string; value: string }): Promise<void>
  remove(options: { key: string }): Promise<void>
  clear(): Promise<void>
  /** Every stored key, sorted by UTF-16 code unit order. */
  keys(): Promise<{ keys: string[] }>
}

/**
 * Rejection of an argument outside the documented limits: a
 * {@link WearError} whose `code` is `INVALID_ARGUMENT`.
 */
export class SecureStorageError extends WearError {
  constructor(message: string) {
    // WearError keeps the prototype after the ES5 lowering of the bundle.
    super(message, 'INVALID_ARGUMENT', sourceOfMessage(message))
    this.name = 'SecureStorageError'
  }
}

function checkKey(key: unknown, method: string): void {
  if (typeof key !== 'string') {
    throw new SecureStorageError(`SecureStorage.${method}: key must be a string`)
  }
  if (key.length === 0) {
    throw new SecureStorageError(`SecureStorage.${method}: key must not be empty`)
  }
  if (key.length > MAX_KEY_LENGTH) {
    throw new SecureStorageError(
      `SecureStorage.${method}: key is ${key.length} characters, the limit is ${MAX_KEY_LENGTH}`,
    )
  }
}

function checkValue(value: unknown, method: string): void {
  if (typeof value !== 'string') {
    throw new SecureStorageError(`SecureStorage.${method}: value must be a string`)
  }
  if (value.length > MAX_VALUE_LENGTH) {
    throw new SecureStorageError(
      `SecureStorage.${method}: value is ${value.length} characters, the limit is ${MAX_VALUE_LENGTH}`,
    )
  }
}

/** Reads `key` (and `value`) from an options object, rejecting a missing object. */
function options(raw: unknown, method: string): { key?: unknown; value?: unknown } {
  if (typeof raw !== 'object' || raw === null) {
    throw new SecureStorageError(`SecureStorage.${method}: options must be an object`)
  }
  return raw as { key?: unknown; value?: unknown }
}

const sortKeys = (keys: string[]): string[] => keys.slice().sort()

/** Watch implementation: bridge calls handled by the shell. */
class BridgeSecureStorage implements SecureStoragePlugin {
  /**
   * `secret` keeps the arguments and the result out of developer-tools
   * events: `set` carries the value and `get` returns it.
   */
  private native = createBridgePlugin('SecureStorage')

  private call<R>(method: string, args: unknown = {}, secret = false): Promise<R> {
    return this.native.call<R>(method, args, { redact: secret })
  }

  async get(raw: { key: string }): Promise<{ value: string | null }> {
    const { key } = options(raw, 'get')
    checkKey(key, 'get')
    return this.call('get', { key }, true)
  }

  async set(raw: { key: string; value: string }): Promise<void> {
    const { key, value } = options(raw, 'set')
    checkKey(key, 'set')
    checkValue(value, 'set')
    await this.call('set', { key, value }, true)
  }

  async remove(raw: { key: string }): Promise<void> {
    const { key } = options(raw, 'remove')
    checkKey(key, 'remove')
    await this.call('remove', { key })
  }

  async clear(): Promise<void> {
    await this.call('clear')
  }

  async keys(): Promise<{ keys: string[] }> {
    const result = await this.call<{ keys?: string[] }>('keys')
    return { keys: sortKeys(Array.isArray(result?.keys) ? result.keys : []) }
  }
}

/**
 * Development fallback. Values live in this object's memory only: nothing is
 * written to disk or `localStorage`, and a reload forgets them. It enforces the
 * same limits as a watch.
 */
export class DevSecureStorage implements SecureStoragePlugin {
  private values = new Map<string, string>()

  async get(raw: { key: string }): Promise<{ value: string | null }> {
    const { key } = options(raw, 'get')
    checkKey(key, 'get')
    return { value: this.values.get(key as string) ?? null }
  }

  async set(raw: { key: string; value: string }): Promise<void> {
    const { key, value } = options(raw, 'set')
    checkKey(key, 'set')
    checkValue(value, 'set')
    this.values.set(key as string, value as string)
  }

  async remove(raw: { key: string }): Promise<void> {
    const { key } = options(raw, 'remove')
    checkKey(key, 'remove')
    this.values.delete(key as string)
  }

  async clear(): Promise<void> {
    this.values.clear()
  }

  async keys(): Promise<{ keys: string[] }> {
    const keys: string[] = []
    this.values.forEach((_value, key) => keys.push(key))
    return { keys: sortKeys(keys) }
  }
}

export { BridgeSecureStorage }

/** Defined by the CLI: `true` in development bundles, `false` in release bundles. */
declare const __WEAR_DEV__: unknown

/** The `SecureStorage` plugin: {@link BridgeSecureStorage} on watchOS and Wear OS, {@link DevSecureStorage} in development. */
export const SecureStorage = registerPlugin<SecureStoragePlugin>(
  'SecureStorage',
  {
    watchos: () => new BridgeSecureStorage(),
    wearos: () => new BridgeSecureStorage(),
    // A release bundle defines `__WEAR_DEV__` false and leaves the fallback out.
    dev:
      typeof __WEAR_DEV__ === 'undefined' || __WEAR_DEV__ !== false
        ? () => new DevSecureStorage()
        : undefined,
  },
  // Stored values stay out of the developer tools, as `redact` keeps them out on a watch.
  { redact: ['get', 'set'] },
)

// A development build describes the plugin to the developer tools, which can
// then answer its calls as a shell would; a release bundle leaves this out.
if (typeof __WEAR_DEV__ !== 'undefined' && __WEAR_DEV__ === true) {
  describePlugin({
    failures: SECURE_STORAGE_FAILURES,
    capability: 'secureStorage',
  })
}

export { SECURE_STORAGE_FAILURES }
