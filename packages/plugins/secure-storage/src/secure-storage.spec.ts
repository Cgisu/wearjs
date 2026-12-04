import {
  BridgeGlobals,
  REDACTED,
  WearError,
  resetBridge,
  resetPlatform,
  setPlatform,
} from '@wearjs/core'
import { fakeHost } from '../../../../test-support/fake-host'
import {
  BridgeSecureStorage,
  DevSecureStorage,
  MAX_KEY_LENGTH,
  MAX_VALUE_LENGTH,
  SecureStorageError,
  SecureStorage,
} from './index'

afterEach(() => {
  resetPlatform()
  resetBridge()
  delete (globalThis as BridgeGlobals).WearAndroidBridge
  delete (globalThis as BridgeGlobals).WearWatchosBridge
})

const rejection = async (promise: Promise<unknown>): Promise<SecureStorageError> => {
  try {
    await promise
  } catch (error) {
    return error as SecureStorageError
  }
  throw new Error('expected a rejection')
}

/** A fake native side that records requests and answers them in order. */
function fakeAndroid(): { messages: any[]; answer: (data: unknown) => void } {
  const messages: any[] = []
  ;(globalThis as BridgeGlobals).WearAndroidBridge = fakeHost(request => messages.push(request))
  setPlatform('wearos')
  return {
    messages,
    answer: data =>
      (globalThis as BridgeGlobals).__wearNativeResponse?.(
        messages[messages.length - 1].callbackId,
        data === undefined ? undefined : JSON.stringify(data),
      ),
  }
}

// The registry caches its first resolution, so tests use the classes directly.
const bridgeStorage = () => new BridgeSecureStorage()
const tick = () => new Promise(resolve => setTimeout(resolve, 0))

describe('limits', () => {
  const both = (): [
    string,
    () => { call: (fn: (s: any) => Promise<unknown>) => Promise<any> },
  ][] => [
    [
      'dev fallback',
      () => {
        const dev = new DevSecureStorage()
        return { call: fn => fn(dev) }
      },
    ],
    [
      'bridge',
      () => {
        const native = fakeAndroid()
        return {
          call: async fn => {
            const pending = fn(bridgeStorage())
            pending.catch(() => undefined) // a rejection is checked by the caller
            await tick()
            if (native.messages.length > 0) native.answer({ value: null })
            return pending
          },
        }
      },
    ],
  ]

  describe.each(both())('%s', (_name, make) => {
    it.each([
      ['empty key', ''],
      ['key of 129 characters', 'k'.repeat(MAX_KEY_LENGTH + 1)],
      ['non-string key', 5],
      ['missing key', undefined],
    ])('rejects %s on get, set and remove', async (_label, key) => {
      const { call } = make()
      for (const run of [
        (s: any) => s.get({ key }),
        (s: any) => s.set({ key, value: 'v' }),
        (s: any) => s.remove({ key }),
      ]) {
        const error = await rejection(call(run))
        expect(error).toBeInstanceOf(SecureStorageError)
        expect(error.code).toBe('INVALID_ARGUMENT')
        expect(error.name).toBe('SecureStorageError')
        expect(error.message).toMatch(/^SecureStorage\.(get|set|remove): key /)
      }
    })

    it.each([
      ['value of 4097 characters', 'v'.repeat(MAX_VALUE_LENGTH + 1)],
      ['value of surrogate pairs counting 4098 units', '\u{1F600}'.repeat(2049)],
      ['non-string value', 5],
      ['missing value', undefined],
    ])('rejects %s on set', async (_label, value) => {
      const { call } = make()
      const error = await rejection(call((s: any) => s.set({ key: 'k', value })))
      expect(error.code).toBe('INVALID_ARGUMENT')
      expect(error.message).toMatch(/^SecureStorage\.set: value /)
    })

    it('rejects a missing options object', async () => {
      const { call } = make()
      expect((await rejection(call((s: any) => s.get()))).code).toBe('INVALID_ARGUMENT')
      expect((await rejection(call((s: any) => s.set(null)))).code).toBe('INVALID_ARGUMENT')
    })

    it('accepts the boundary lengths', async () => {
      const { call } = make()
      await expect(
        call((s: any) => s.get({ key: 'k'.repeat(MAX_KEY_LENGTH) })),
      ).resolves.not.toThrow()
      await expect(call((s: any) => s.get({ key: 'k' }))).resolves.not.toThrow()
      await expect(
        call((s: any) => s.set({ key: 'k', value: 'v'.repeat(MAX_VALUE_LENGTH) })),
      ).resolves.not.toThrow()
      await expect(
        call((s: any) => s.set({ key: 'k', value: '\u{1F600}'.repeat(2048) })),
      ).resolves.not.toThrow()
    })

    it('accepts an empty value', async () => {
      const { call } = make()
      await expect(call((s: any) => s.set({ key: 'k', value: '' }))).resolves.not.toThrow()
    })
  })

  it('never posts an invalid call to the bridge', async () => {
    const native = fakeAndroid()
    const storage = bridgeStorage()
    await rejection(storage.get({ key: '' }))
    await rejection(storage.set({ key: 'k', value: 'v'.repeat(MAX_VALUE_LENGTH + 1) }))
    await rejection(storage.remove({ key: 'k'.repeat(MAX_KEY_LENGTH + 1) }))
    await tick()
    expect(native.messages).toEqual([])
  })
})

describe('bridge implementation', () => {
  it('keeps stored values out of the recorded developer-tools events', async () => {
    const dev = globalThis as { __WEAR_DEV__?: boolean; __WEAR_DEVTOOLS__?: unknown }
    dev.__WEAR_DEV__ = true
    try {
      const native = fakeAndroid()
      const storage = bridgeStorage()
      const set = storage.set({ key: 'token', value: 's3cret-value' })
      await tick()
      native.answer({})
      await set
      const get = storage.get({ key: 'token' })
      await tick()
      native.answer({ value: 's3cret-value' })
      await expect(get).resolves.toEqual({ value: 's3cret-value' })
      const keys = storage.keys()
      await tick()
      native.answer({ keys: ['token'] })
      await keys
      const hook = dev.__WEAR_DEVTOOLS__ as { buffered(): { type: string; [k: string]: unknown }[] }
      const events = hook.buffered().filter(event => event.type === 'bridge')
      expect(JSON.stringify(events)).not.toContain('s3cret-value')
      expect(events.filter(event => event.args === REDACTED).map(event => event.method)).toEqual([
        'set',
        'get',
      ])
      // The list of key names stays readable.
      expect(JSON.stringify(events)).toContain('"keys":["token"]')
    } finally {
      delete dev.__WEAR_DEV__
    }
  })

  it('sends the plugin name, method and arguments for every method', async () => {
    const native = fakeAndroid()
    const storage = bridgeStorage()

    const get = storage.get({ key: 'token' })
    await tick()
    expect(native.messages[0]).toMatchObject({
      plugin: 'SecureStorage',
      method: 'get',
      args: { key: 'token' },
    })
    native.answer({ value: 'abc' })
    await expect(get).resolves.toEqual({ value: 'abc' })

    const set = storage.set({ key: 'token', value: 'abc' })
    await tick()
    expect(native.messages[1]).toMatchObject({
      plugin: 'SecureStorage',
      method: 'set',
      args: { key: 'token', value: 'abc' },
    })
    native.answer(undefined)
    await expect(set).resolves.toBeUndefined()

    const remove = storage.remove({ key: 'token' })
    await tick()
    expect(native.messages[2]).toMatchObject({ method: 'remove', args: { key: 'token' } })
    native.answer(undefined)
    await remove

    const clear = storage.clear()
    await tick()
    expect(native.messages[3]).toMatchObject({ method: 'clear', args: {} })
    native.answer(undefined)
    await clear
  })

  it('sends only the documented arguments', async () => {
    const native = fakeAndroid()
    const storage = bridgeStorage()
    const set = storage.set({ key: 'a', value: 'b', extra: 1 } as any)
    await tick()
    expect(native.messages[0].args).toEqual({ key: 'a', value: 'b' })
    native.answer(undefined)
    await set
  })

  it('returns the native key list sorted', async () => {
    const native = fakeAndroid()
    const storage = bridgeStorage()
    const keys = storage.keys()
    await tick()
    expect(native.messages[0]).toMatchObject({ plugin: 'SecureStorage', method: 'keys', args: {} })
    native.answer({ keys: ['b', 'a', 'B'] })
    await expect(keys).resolves.toEqual({ keys: ['B', 'a', 'b'] })
  })

  it('treats a result without a key list as empty', async () => {
    const native = fakeAndroid()
    const storage = bridgeStorage()
    const keys = storage.keys()
    await tick()
    native.answer({})
    await expect(keys).resolves.toEqual({ keys: [] })
  })

  it('uses the same bridge on watchOS', async () => {
    const storage = bridgeStorage()
    const messages: any[] = []
    ;(globalThis as BridgeGlobals).WearWatchosBridge = fakeHost(request => messages.push(request))
    setPlatform('watchos')
    void storage.get({ key: 'k' })
    await tick()
    expect(messages[0]).toMatchObject({ plugin: 'SecureStorage', method: 'get' })
  })

  it('rejects with the native error message', async () => {
    const native = fakeAndroid()
    const storage = bridgeStorage()
    const get = storage.get({ key: 'k' })
    await tick()
    ;(globalThis as BridgeGlobals).__wearNativeResponse?.(
      native.messages[0].callbackId,
      undefined,
      'NATIVE_ERROR',
      'storage.get: the stored value for "k" could not be decrypted',
    )
    await expect(get).rejects.toThrow('could not be decrypted')
  })
})

describe('dev fallback', () => {
  it('keeps keys apart, removes, clears and lists', async () => {
    const dev = new DevSecureStorage()
    await dev.set({ key: 'b', value: '2' })
    await dev.set({ key: 'a', value: '1' })
    await expect(dev.get({ key: 'a' })).resolves.toEqual({ value: '1' })
    await expect(dev.get({ key: 'b' })).resolves.toEqual({ value: '2' })
    await expect(dev.get({ key: 'c' })).resolves.toEqual({ value: null })
    await expect(dev.keys()).resolves.toEqual({ keys: ['a', 'b'] })
    await dev.set({ key: 'a', value: '3' })
    await expect(dev.get({ key: 'a' })).resolves.toEqual({ value: '3' })
    await dev.remove({ key: 'a' })
    await expect(dev.keys()).resolves.toEqual({ keys: ['b'] })
    await dev.set({ key: 'e', value: '' })
    await expect(dev.get({ key: 'e' })).resolves.toEqual({ value: '' })
    await dev.clear()
    await expect(dev.keys()).resolves.toEqual({ keys: [] })
    await expect(dev.get({ key: 'b' })).resolves.toEqual({ value: null })
  })

  it('is isolated per instance', async () => {
    const one = new DevSecureStorage()
    const two = new DevSecureStorage()
    await one.set({ key: 'k', value: 'v' })
    await expect(two.get({ key: 'k' })).resolves.toEqual({ value: null })
  })

  it('keeps values in memory only', async () => {
    const storage = { setItem: jest.fn(), getItem: jest.fn(() => null), removeItem: jest.fn() }
    ;(globalThis as any).localStorage = storage
    try {
      const dev = new DevSecureStorage()
      await dev.set({ key: 'k', value: 'secret' })
      await dev.get({ key: 'k' })
      expect(storage.setItem).not.toHaveBeenCalled()
      expect(storage.getItem).not.toHaveBeenCalled()
    } finally {
      delete (globalThis as any).localStorage
    }
  })

  it('is what the registry resolves in development', async () => {
    jest.resetModules()
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { SecureStorage } = require('./index')
    await SecureStorage.set({ key: 'k', value: 'v' })
    await expect(SecureStorage.get({ key: 'k' })).resolves.toEqual({ value: 'v' })
    await expect(SecureStorage.keys()).resolves.toEqual({ keys: ['k'] })
  })

  it('is what the registry resolves on a watch', async () => {
    jest.resetModules()
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const core = require('@wearjs/core')
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { SecureStorage } = require('./index')
    const messages: any[] = []
    ;(globalThis as BridgeGlobals).WearAndroidBridge = fakeHost(request => messages.push(request))
    core.setPlatform('wearos')
    void SecureStorage.get({ key: 'k' })
    await tick()
    expect(messages[0]).toMatchObject({
      plugin: 'SecureStorage',
      method: 'get',
      args: { key: 'k' },
    })
    core.resetBridge()
    core.resetPlatform()
  })
})

describe('SecureStorageError', () => {
  it('is a WearError with INVALID_ARGUMENT', () => {
    const error = new SecureStorageError('SecureStorage.get: key must be a string')
    expect(error).toBeInstanceOf(WearError)
    expect(error).toBeInstanceOf(SecureStorageError)
    expect(error).toMatchObject({
      code: 'INVALID_ARGUMENT',
      plugin: 'SecureStorage',
      method: 'get',
    })
    expect(error.name).toBe('SecureStorageError')
  })
})

describe('in the browser preview', () => {
  it('keeps stored values out of the developer-tools events, as on a watch', async () => {
    const dev = globalThis as { __WEAR_DEV__?: boolean; __WEAR_DEVTOOLS__?: unknown }
    dev.__WEAR_DEV__ = true
    try {
      // A copy of the plugin and of the runtime of its own, resolved in the
      // preview whatever the tests before it resolved the exported one to.
      let fresh: typeof SecureStorage | undefined
      jest.isolateModules(() => {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        fresh = (require('./index') as { SecureStorage: typeof SecureStorage }).SecureStorage
      })
      const preview = fresh as typeof SecureStorage
      await preview.set({ key: 'token', value: 'canary-preview-value' })
      await expect(preview.get({ key: 'token' })).resolves.toEqual({
        value: 'canary-preview-value',
      })
      const hook = dev.__WEAR_DEVTOOLS__ as {
        buffered(): { type: string; fallback?: boolean; [key: string]: unknown }[]
      }
      const events = hook.buffered().filter(event => event.type === 'bridge' && event.fallback)
      expect(events.map(event => [event.phase, event.method])).toEqual([
        ['request', 'set'],
        ['response', 'set'],
        ['request', 'get'],
        ['response', 'get'],
      ])
      // A value is shown as REDACTED; a call without arguments or a result shows none.
      const shown = events.map(event => (event.phase === 'request' ? event.args : event.data))
      expect(shown.filter(value => value !== undefined && value !== REDACTED)).toEqual([])
      expect(shown).toContain(REDACTED)
      for (const secret of ['canary-preview-value']) {
        expect(JSON.stringify(events)).not.toContain(secret)
      }
    } finally {
      delete dev.__WEAR_DEV__
    }
  })
})
