import { createBridgePlugin, describePlugin, registerPlugin } from '@wearjs/core'
import { STORAGE_FAILURES } from './failures'

/**
 * Key-value storage: UserDefaults on watchOS,
 * SharedPreferences on Wear OS, in-memory in dev.
 */
export interface StoragePlugin {
  get(options: { key: string }): Promise<{ value: string | null }>
  set(options: { key: string; value: string }): Promise<void>
  remove(options: { key: string }): Promise<void>
  clear(): Promise<void>
}

/** Watch implementation: bridge calls handled by the shell. */
class BridgeStorage implements StoragePlugin {
  private native = createBridgePlugin('Storage')

  private call<R>(method: string, args: unknown = {}): Promise<R> {
    return this.native.call<R>(method, args)
  }

  get(options: { key: string }): Promise<{ value: string | null }> {
    return this.call('get', options)
  }

  async set(options: { key: string; value: string }): Promise<void> {
    await this.call('set', options)
  }

  async remove(options: { key: string }): Promise<void> {
    await this.call('remove', options)
  }

  async clear(): Promise<void> {
    await this.call('clear')
  }
}

/** Dev fallback so app code and tests run without a watch. */
export class DevStorage implements StoragePlugin {
  private values = new Map<string, string>()

  async get(options: { key: string }): Promise<{ value: string | null }> {
    return { value: this.values.get(options.key) ?? null }
  }

  async set(options: { key: string; value: string }): Promise<void> {
    this.values.set(options.key, options.value)
  }

  async remove(options: { key: string }): Promise<void> {
    this.values.delete(options.key)
  }

  async clear(): Promise<void> {
    this.values.clear()
  }
}

/** Defined by the CLI: `true` in development bundles, `false` in release bundles. */
declare const __WEAR_DEV__: unknown

/** The `Storage` plugin: `BridgeStorage` on watchOS and Wear OS, {@link DevStorage} in development. */
export const Storage = registerPlugin<StoragePlugin>('Storage', {
  watchos: () => new BridgeStorage(),
  wearos: () => new BridgeStorage(),
  // A release bundle defines `__WEAR_DEV__` false and leaves the fallback out.
  dev:
    typeof __WEAR_DEV__ === 'undefined' || __WEAR_DEV__ !== false
      ? () => new DevStorage()
      : undefined,
})

// A development build describes the plugin to the developer tools, which can
// then answer its calls as a shell would; a release bundle leaves this out.
if (typeof __WEAR_DEV__ !== 'undefined' && __WEAR_DEV__ === true) {
  describePlugin({
    failures: STORAGE_FAILURES,
    capability: 'storage',
  })
}

export { STORAGE_FAILURES }
