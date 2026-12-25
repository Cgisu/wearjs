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

  it('uses no `this` in the functions the shell calls', () => {
    expect(readNativeFile('shared/bootstrap.js')).not.toMatch(/\bthis\b/)
  })
})
