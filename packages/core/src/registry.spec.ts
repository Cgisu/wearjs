import { registerPlugin } from './registry'
import { resetPlatform, setPlatform } from './platform'
import { UnimplementedError } from './errors'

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

  it('falls back to the dev implementation', async () => {
    setPlatform('wearos')
    const plugin = registerPlugin<EchoPlugin>('Echo', {
      dev: { echo: async value => `dev:${value}` },
    })
    await expect(plugin.echo('hi')).resolves.toBe('dev:hi')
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

  it('supports async factories, resolved lazily and once', async () => {
    setPlatform('wearos')
    const factory = jest.fn(async () => ({ echo: async (value: string) => `lazy:${value}` }))
    const plugin = registerPlugin<EchoPlugin>('Echo', { wearos: factory })

    expect(factory).not.toHaveBeenCalled()
    await expect(plugin.echo('a')).resolves.toBe('lazy:a')
    await expect(plugin.echo('b')).resolves.toBe('lazy:b')
    expect(factory).toHaveBeenCalledTimes(1)
  })

  it('rejects with UnimplementedError when no implementation exists', async () => {
    setPlatform('watchos')
    const plugin = registerPlugin<EchoPlugin>('Echo', {
      wearos: { echo: async value => value },
    })
    await expect(plugin.echo('hi')).rejects.toBeInstanceOf(UnimplementedError)
  })

  it('rejects when the implementation is missing the method', async () => {
    setPlatform('dev')
    const plugin = registerPlugin<EchoPlugin>('Echo', { dev: {} as EchoPlugin })
    await expect(plugin.echo('hi')).rejects.toBeInstanceOf(UnimplementedError)
  })
})
