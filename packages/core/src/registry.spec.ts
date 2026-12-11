import { registerPlugin } from './registry'
import { resetPlatform, setPlatform } from './platform'
import { UnimplementedError, WearError } from './errors'
import { REDACTED } from './bridge'
import { resetPluginAnswers } from './devtools/answers'
import { resetDevtools } from './devtools/hook'
import type { BridgeEvent, DevtoolsEvent } from './devtools/protocol'

interface EchoPlugin {
  echo(value: string): Promise<string>
}

afterEach(() => {
  resetPlatform()
})

describe('registerPlugin', () => {
  it('resolves the implementation of the detected platform', async () => {
    setPlatform('watchos')
    const plugin = registerPlugin<EchoPlugin>('Echo', {
      watchos: { echo: async value => `watchos:${value}` },
      dev: { echo: async value => `dev:${value}` },
    })
    await expect(plugin.echo('hi')).resolves.toBe('watchos:hi')
  })

  it.each(['watchos', 'wearos'] as const)(
    'refuses a plugin that only has a dev implementation at registration on %s',
    platform => {
      setPlatform(platform)
      const register = (): EchoPlugin =>
        registerPlugin<EchoPlugin>('Echo', { dev: { echo: async value => `dev:${value}` } })
      expect(register).toThrow(UnimplementedError)
      expect(register).toThrow(
        `"Echo" has no implementation for platform "${platform}"; it only has a development implementation, which does not run on a watch. ` +
          `Add a "${platform}" entry, or pass { fallback } to run JavaScript there on purpose.`,
      )
      try {
        register()
      } catch (error) {
        expect((error as UnimplementedError).code).toBe('NOT_IMPLEMENTED')
      }
    },
  )

  it('uses the dev implementation, then the fallback, in development', async () => {
    setPlatform('dev')
    const both = registerPlugin<EchoPlugin>(
      'Echo',
      { dev: { echo: async () => 'dev' } },
      { fallback: { echo: async () => 'fallback' } },
    )
    await expect(both.echo('x')).resolves.toBe('dev')
    const fallbackOnly = registerPlugin<EchoPlugin>(
      'Echo',
      { watchos: { echo: async () => 'watchos' } },
      { fallback: { echo: async () => 'fallback' } },
    )
    await expect(fallbackOnly.echo('x')).resolves.toBe('fallback')
  })

  it('prefers the explicit fallback over dev', async () => {
    setPlatform('wearos')
    const plugin = registerPlugin<EchoPlugin>(
      'Echo',
      { dev: { echo: async () => 'dev' } },
      { fallback: { echo: async () => 'fallback' } },
    )
    await expect(plugin.echo('x')).resolves.toBe('fallback')
  })

  it('supports async factories in development, resolved lazily and once', async () => {
    setPlatform('dev')
    const factory = jest.fn(async () => ({ echo: async (value: string) => `lazy:${value}` }))
    const plugin = registerPlugin<EchoPlugin>('Echo', { dev: factory })

    expect(factory).not.toHaveBeenCalled()
    await expect(plugin.echo('a')).resolves.toBe('lazy:a')
    await expect(plugin.echo('b')).resolves.toBe('lazy:b')
    expect(factory).toHaveBeenCalledTimes(1)
  })

  it('rejects with UnimplementedError at the call in development when no implementation exists', async () => {
    setPlatform('dev')
    const plugin = registerPlugin<EchoPlugin>('Echo', {
      wearos: { echo: async value => value },
    })
    await expect(plugin.echo('hi')).rejects.toBeInstanceOf(UnimplementedError)
  })

  it.each(['watchos', 'wearos'] as const)(
    'throws UnimplementedError at registration on %s when no implementation exists',
    platform => {
      setPlatform(platform)
      expect(() => registerPlugin<EchoPlugin>('Echo', {})).toThrow(UnimplementedError)
    },
  )

  it.each(['dev', 'watchos', 'wearos'] as const)('can be awaited on %s', async platform => {
    setPlatform(platform)
    const plugin = registerPlugin<EchoPlugin>('Echo', {
      [platform]: { echo: async (value: string) => value },
    })
    expect((plugin as unknown as { then?: unknown }).then).toBeUndefined()
    const settled = await Promise.race([
      (async () => plugin)().then(() => 'settled'),
      new Promise(resolve => setTimeout(() => resolve('pending'), 50)),
    ])
    expect(settled).toBe('settled')
    await expect((await plugin).echo('hi')).resolves.toBe('hi')
  })

  it.each(['dev', 'watchos', 'wearos'] as const)(
    'turns a synchronous throw into a rejection on %s',
    async platform => {
      setPlatform(platform)
      const plugin = registerPlugin<EchoPlugin>('Echo', {
        [platform]: () => ({
          echo: (value: string): Promise<string> => {
            throw new Error(`bad ${value}`)
          },
        }),
      })
      let call: Promise<string> | undefined
      expect(() => {
        call = plugin.echo('input')
      }).not.toThrow()
      await expect(call).rejects.toThrow('bad input')
    },
  )

  it('rejects an async factory at registration on a watch', () => {
    setPlatform('watchos')
    expect(() =>
      registerPlugin<EchoPlugin>('Echo', {
        watchos: async () => ({ echo: async value => value }),
      }),
    ).toThrow('Plugin "Echo" needs a synchronous implementation on watchos')
  })

  it('calls class methods on the instance and returns a promise for each', async () => {
    setPlatform('watchos')
    class Base {
      protected prefix = 'base'
      tag(value: string): string {
        return `${this.prefix}:${value}`
      }
    }
    class Echo extends Base implements EchoPlugin {
      async echo(value: string): Promise<string> {
        return this.tag(value)
      }
    }
    const plugin = registerPlugin<EchoPlugin & { tag(value: string): Promise<string> }>('Echo', {
      watchos: () => new Echo() as unknown as EchoPlugin & { tag(value: string): Promise<string> },
    })
    await expect(plugin.echo('a')).resolves.toBe('base:a')
    await expect(plugin.tag('b')).resolves.toBe('base:b')
  })

  it('rejects when the implementation is missing the method', async () => {
    setPlatform('dev')
    const plugin = registerPlugin<EchoPlugin>('Echo', { dev: {} as EchoPlugin })
    await expect(plugin.echo('hi')).rejects.toBeInstanceOf(UnimplementedError)
  })

  describe('without Proxy (Rhino / Wear OS)', () => {
    const RealProxy = globalThis.Proxy
    beforeEach(() => {
      // Rhino 1.7.15 has no ES2015 Proxy; simulate that environment. The
      // tests assert on awaited values: `.resolves` and `.rejects` of the
      // test runner's matchers are built on Proxy.
      ;(globalThis as { Proxy?: unknown }).Proxy = undefined
    })
    afterEach(() => {
      globalThis.Proxy = RealProxy
    })

    it('resolves a synchronous factory eagerly and returns a real instance', async () => {
      setPlatform('wearos')
      const plugin = registerPlugin<EchoPlugin>('Echo', {
        wearos: () => ({ echo: async value => `wearos:${value}` }),
      })
      expect(await plugin.echo('hi')).toBe('wearos:hi')
    })

    it('throws UnimplementedError at registration when no implementation exists', () => {
      setPlatform('wearos')
      expect(() => registerPlugin<EchoPlugin>('Echo', {})).toThrow(UnimplementedError)
      expect(() => registerPlugin<EchoPlugin>('Echo', { dev: { echo: async v => v } })).toThrow(
        'only has a development implementation',
      )
    })

    it('rejects an async factory at registration, since it cannot be awaited', () => {
      setPlatform('wearos')
      expect(() =>
        registerPlugin<EchoPlugin>('Echo', {
          wearos: async () => ({ echo: async value => value }),
        }),
      ).toThrow(/synchronous implementation/)
    })

    it.each(['watchos', 'wearos', 'dev'] as const)(
      'runs a registered plugin on %s: methods, sync throws and await',
      async platform => {
        setPlatform(platform)
        class Counter {
          private count = 0
          async increment(): Promise<number> {
            this.count += 1
            return this.count
          }
          fail(): Promise<void> {
            throw new Error('failed at once')
          }
        }
        const plugin = registerPlugin<Counter>('Counter', { [platform]: () => new Counter() })
        expect(await plugin.increment()).toBe(1)
        expect(await plugin.increment()).toBe(2)
        let call: Promise<void> | undefined
        expect(() => {
          call = plugin.fail()
        }).not.toThrow()
        const failure = await (call as Promise<void>).then(
          () => undefined,
          (error: unknown) => error,
        )
        expect(failure).toBeInstanceOf(Error)
        expect((failure as Error).message).toBe('failed at once')
        expect(await (async () => plugin)()).toBe(plugin)
      },
    )
  })
})

describe('the calls of a plugin in the browser preview', () => {
  const g = globalThis as { __WEAR_DEV__?: boolean; __WEAR_DEVTOOLS__?: unknown }
  type Hook = { buffered(): DevtoolsEvent[] }
  const trace = (): BridgeEvent[] =>
    g.__WEAR_DEVTOOLS__ === undefined
      ? []
      : (g.__WEAR_DEVTOOLS__ as Hook)
          .buffered()
          .filter((event): event is BridgeEvent => event.type === 'bridge')

  interface Vault {
    read(options: { key: string }): Promise<{ value: string }>
    write(options: { key: string; value: string }): Promise<void>
    fail(): Promise<void>
    missing(): Promise<void>
  }
  const failure = new WearError('Vault.fail failed: locked', 'UNAVAILABLE', {
    plugin: 'Vault',
    method: 'fail',
  })
  const vault = () =>
    registerPlugin<Vault>(
      'Vault',
      {
        dev: {
          read: async () => ({ value: 'v1' }),
          write: async () => undefined,
          fail: async () => {
            throw failure
          },
        } as unknown as Vault,
      },
      { redact: ['write'] },
    )

  beforeEach(() => {
    g.__WEAR_DEV__ = true
    setPlatform('dev')
  })
  afterEach(() => {
    resetPluginAnswers()
    resetDevtools()
    delete g.__WEAR_DEV__
  })

  it('are traced as the bridge traces a call on a watch, answered by the fallback', async () => {
    await expect(vault().read({ key: 'goal' })).resolves.toEqual({ value: 'v1' })
    const [request, response] = trace()
    expect(request).toMatchObject({
      phase: 'request',
      plugin: 'Vault',
      method: 'read',
      args: { key: 'goal' },
      fallback: true,
    })
    expect(response).toMatchObject({
      phase: 'response',
      callbackId: request.callbackId,
      data: { value: 'v1' },
      fallback: true,
    })
    expect(typeof response.durationMs).toBe('number')
    expect(response).not.toHaveProperty('simulated')
  })

  it('trace a failure with its code and reject with the same error', async () => {
    const plugin = vault()
    await expect(plugin.fail()).rejects.toBe(failure)
    await expect(plugin.missing()).rejects.toBeInstanceOf(UnimplementedError)
    const responses = trace().filter(event => event.phase === 'response')
    expect(responses.map(event => [event.method, event.code, event.error])).toEqual([
      ['fail', 'UNAVAILABLE', 'Vault.fail failed: locked'],
      ['missing', 'NOT_IMPLEMENTED', '"Vault.missing" has no implementation for platform "dev"'],
    ])
  })

  it('keep the arguments and the result of a method the plugin redacts out of the trace', async () => {
    await vault().write({ key: 'token', value: 'canary-secret' })
    const events = trace()
    expect(events.map(event => [event.phase, event.args, event.redacted])).toEqual([
      ['request', REDACTED, true],
      ['response', undefined, true],
    ])
    expect(JSON.stringify(events)).not.toContain('canary-secret')
  })

  it('are not traced without developer tools', async () => {
    delete g.__WEAR_DEV__
    await vault().read({ key: 'goal' })
    expect(trace()).toEqual([])
  })
})
