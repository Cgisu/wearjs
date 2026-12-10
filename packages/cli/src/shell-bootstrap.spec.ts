import * as vm from 'vm'
import { WEAR_VERSIONS, createNativeBridge, type BridgeGlobals } from '@wearjs/core'
import { readNativeFile } from './platforms/native-files'
import { BOOTSTRAP_BRIDGE_VERSION, makeBootstrapJs } from './platforms/shell-bootstrap'

type HostCall = [string, ...string[]]

/**
 * bootstrap.js run in a fresh context whose `__wearHost` records every call;
 * `engine` is evaluated in the context first, to stand in for the engine.
 */
const boot = (platform: 'watchos' | 'wearos', engine = '') => {
  const calls: HostCall[] = []
  const context = vm.createContext({
    __wearHost: (...args: HostCall) => {
      calls.push(args)
      return null
    },
  }) as BridgeGlobals & Record<string, unknown>
  vm.runInContext(engine, context)
  vm.runInContext(makeBootstrapJs(platform), context)
  return { context, calls }
}

const PLATFORMS = [
  ['watchos', 'WearWatchosBridge'],
  ['wearos', 'WearAndroidBridge'],
] as const

describe('bootstrap.js', () => {
  it('declares the bridge version of @wearjs/core on the bridge object, and no global for it', () => {
    expect(BOOTSTRAP_BRIDGE_VERSION).toBe(WEAR_VERSIONS.bridge)
    for (const [platform, name] of PLATFORMS) {
      const { context } = boot(platform)
      expect((context[name] as { version: unknown }).version).toBe(WEAR_VERSIONS.bridge)
      expect(context.WEAR_PLATFORM).toBe(platform)
      expect('__wearBridgeVersion' in context).toBe(false)
    }
  })

  it('sends a request as four strings through the host funnel', () => {
    for (const [platform, name] of PLATFORMS) {
      const { context, calls } = boot(platform)
      const bridge = context[name] as {
        postMessage(id: string, plugin: string, method: string, args: string): void
      }
      bridge.postMessage('Ui.render.1', 'Ui', 'render', '{"version":1}')
      expect(calls).toEqual([['bridge', 'Ui.render.1', 'Ui', 'render', '{"version":1}']])
    }
  })

  it('reports a protocol mismatch through the incompatible operation', () => {
    const { context, calls } = boot('watchos')
    const bridge = context.WearWatchosBridge as { incompatible(p: string, v: string): void }
    bridge.incompatible('bridge', '3')
    expect(calls).toEqual([['incompatible', 'bridge', '3']])
  })

  it('lets @wearjs/core call the shell and settle the call from four answer arguments', async () => {
    for (const [platform] of PLATFORMS) {
      const { context, calls } = boot(platform)
      const bridge = createNativeBridge(context, platform)
      const ok = bridge.call('Storage', 'get', { key: 'a\u2028b' })
      const failed = bridge.call('Motion', 'startUpdates', { sensor: 'altitude' })
      expect(calls).toEqual([
        ['bridge', 'Storage.get.1', 'Storage', 'get', JSON.stringify({ key: 'a\u2028b' })],
        ['bridge', 'Motion.startUpdates.2', 'Motion', 'startUpdates', '{"sensor":"altitude"}'],
      ])
      context.__wearNativeResponse?.('Storage.get.1', '{"value":"\u2029"}')
      context.__wearNativeResponse?.(
        'Motion.startUpdates.2',
        undefined,
        'UNAVAILABLE',
        'Motion.startUpdates failed: this watch has no altitude sensor',
      )
      await expect(ok).resolves.toEqual({ value: '\u2029' })
      await expect(failed).rejects.toMatchObject({
        code: 'UNAVAILABLE',
        plugin: 'Motion',
        method: 'startUpdates',
      })
    }
  })

  it('takes a snapshot as a string value, and ignores text that is not JSON', () => {
    const { context } = boot('wearos')
    const restore = context.__wearRestore as (text: string) => void
    restore('{"v":1,"note":"a\u2028b\u2029c"}')
    expect(JSON.stringify(context.__WEAR_RESTORE__)).toBe('{"v":1,"note":"a\u2028b\u2029c"}')
    delete context.__WEAR_RESTORE__
    restore('{nope')
    expect('__WEAR_RESTORE__' in context).toBe(false)
  })

  it('keeps an open request as the text the shell offered, which the app checks', () => {
    for (const platform of ['watchos', 'wearos'] as const) {
      const { context } = boot(platform)
      const open = context.__wearOpen as (text: string) => void
      open('{"v":1,"source":"notification","route":"a b"}')
      expect(context.__WEAR_OPEN__).toBe('{"v":1,"source":"notification","route":"a b"}')
      // Not JSON is kept as well: the app drops it with its warning line.
      open('{nope')
      expect(context.__WEAR_OPEN__).toBe('{nope')
    }
  })

  it('takes a fetch result as values, the body passed once', async () => {
    const { context, calls } = boot('watchos')
    const fetch = context.fetch as (url: string) => Promise<{
      ok: boolean
      status: number
      text(): Promise<string>
      json(): Promise<unknown>
    }>
    const done = context.__wearFetchDone as (
      id: number,
      status: number,
      body: string,
      error: string,
    ) => void
    const first = fetch('https://api.example.com/a')
    const second = fetch('https://api.example.com/b')
    expect(calls.map(call => call[0])).toEqual(['fetch', 'fetch'])
    const body = '{"text":"\u2028 \\u0000 \ud83d\ude00 </script>"}'
    done(1, 200, body, '')
    const offline = expect(second).rejects.toThrow('the network is offline')
    done(2, 0, '', 'the network is offline')
    const response = await first
    expect(response.ok).toBe(true)
    expect(await response.text()).toBe(body)
    expect(await response.json()).toEqual({ text: '\u2028 \u0000 \ud83d\ude00 </script>' })
    await offline
  })

  it('fires a timer by its numeric id', () => {
    const { context } = boot('wearos')
    const fired: number[] = []
    const set = context.setTimeout as (fn: () => void, ms: number) => number
    const fire = context.__wearTimerFire as (id: number) => void
    const id = set(() => fired.push(1), 10)
    fire(id)
    fire(id)
    expect(fired).toEqual([1])
  })

  it('uses no `this` in the functions the shell calls, only as the receiver of Promise.allSettled', () => {
    const uses = readNativeFile('shared/bootstrap.js')
      .split('\n')
      .filter(line => /\bthis\b/.test(line))
      .map(line => line.trim())
    expect(uses).toEqual(['return engineAllSettled.call(this, iterable).then(fixStatuses)'])
  })
})

/**
 * A stand-in for the Wear OS engine's Promise.allSettled: it settles a
 * rejected entry with the status ' rejected', and records each receiver.
 */
const FAULTY_ALL_SETTLED = `
  var own = Promise.allSettled
  globalThis.receivers = []
  Object.defineProperty(Promise, 'allSettled', {
    value: function allSettled(iterable) {
      receivers.push(this)
      return own.call(this, iterable).then(function (entries) {
        return entries.map(function (entry) {
          return entry.status === 'rejected' ? { status: ' rejected', reason: entry.reason } : entry
        })
      })
    },
    writable: true,
    enumerable: false,
    configurable: true,
  })
  globalThis.engineAllSettled = Promise.allSettled
`

/** Settles a fulfilled and a rejected promise in the context; returns the statuses and the reason. */
const settle = async (context: Record<string, unknown>) =>
  (await vm.runInContext(
    `Promise.allSettled(new Set([Promise.resolve('ok'), Promise.reject(new Error('no'))]))
      .then(function (entries) {
        return {
          statuses: entries.map(function (entry) { return entry.status }).join(','),
          value: entries[0].value,
          reason: entries[1].reason.message,
        }
      })`,
    context,
  )) as { statuses: string; value: string; reason: string }

describe('bootstrap.js and Promise.allSettled', () => {
  it('gives a rejected entry the status "rejected" on Wear OS', async () => {
    const { context } = boot('wearos', FAULTY_ALL_SETTLED)
    expect(vm.runInContext('Promise.allSettled !== engineAllSettled', context)).toBe(true)
    expect({ ...(await settle(context)) }).toEqual({
      statuses: 'fulfilled,rejected',
      value: 'ok',
      reason: 'no',
    })
  })

  it('keeps the property attributes, the name, the length, the receiver and the rejection of the engine function', async () => {
    const { context } = boot('wearos', FAULTY_ALL_SETTLED)
    const property = vm.runInContext(
      `var d = Object.getOwnPropertyDescriptor(Promise, 'allSettled')
       ;({ writable: d.writable, enumerable: d.enumerable, configurable: d.configurable,
           name: d.value.name, length: d.value.length, keys: Object.keys(Promise).join(',') })`,
      context,
    ) as Record<string, unknown>
    expect({ ...property }).toEqual({
      writable: true,
      enumerable: false,
      configurable: true,
      name: 'allSettled',
      length: 1,
      keys: '',
    })
    const receiver = (await vm.runInContext(
      `class Sub extends Promise {}
       var result = Promise.allSettled.call(Sub, [Promise.reject(new Error('no'))])
       result.then(function (entries) {
         return {
           sub: result instanceof Sub,
           seen: receivers[receivers.length - 1] === Sub,
           status: entries[0].status,
         }
       })`,
      context,
    )) as Record<string, unknown>
    expect({ ...receiver }).toEqual({ sub: true, seen: true, status: 'rejected' })
    const refused = (await vm.runInContext(
      `var returned = false
       try {
         var pending = Promise.allSettled(5)
         returned = pending instanceof Promise
       } catch (error) {}
       pending.then(
         function () { return { returned: returned, rejected: false } },
         function (error) { return { returned: returned, rejected: error instanceof TypeError } })`,
      context,
    )) as Record<string, unknown>
    expect({ ...refused }).toEqual({ returned: true, rejected: true })
  })

  it('wraps an engine function without the fault on Wear OS, which gives the same statuses', async () => {
    const { context } = boot('wearos', 'globalThis.engineAllSettled = Promise.allSettled')
    expect(vm.runInContext('Promise.allSettled !== engineAllSettled', context)).toBe(true)
    expect({ ...(await settle(context)) }).toEqual({
      statuses: 'fulfilled,rejected',
      value: 'ok',
      reason: 'no',
    })
  })

  it('leaves the function as it is on watchOS', async () => {
    const faulty = boot('watchos', FAULTY_ALL_SETTLED).context
    expect(vm.runInContext('Promise.allSettled === engineAllSettled', faulty)).toBe(true)
    expect((await settle(faulty)).statuses).toBe('fulfilled, rejected')
    const own = boot('watchos', 'globalThis.engineAllSettled = Promise.allSettled').context
    expect(vm.runInContext('Promise.allSettled === engineAllSettled', own)).toBe(true)
  })
})
