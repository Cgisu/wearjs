import { buildSync } from 'esbuild'
import * as path from 'path'
import * as vm from 'vm'

/**
 * The shells stop a script that runs past its execution limit. Such a stop
 * unwinds without running `finally` blocks, which no ordinary test can
 * reproduce — but `vm` with a timeout does exactly that. These tests run the
 * real UI runtime in a `vm` context and stop a handler mid-flight.
 */
const root = path.resolve(__dirname, '../../..')

const APP = `
import { defineApp, WScreen, WText, WButton } from '@wearjs/ui'
const app = defineApp({
  state: { pings: 0, note: 'ready' },
  screens: {
    home: ({ state, set }) =>
      WScreen({
        title: 'Limits',
        body: [
          WText('pings ' + state.pings),
          WText(state.note),
          WButton({ label: 'Ping', onTap: () => set({ pings: state.pings + 1 }) }),
          WButton({
            label: 'Loop',
            onTap: () => {
              set({ note: 'looping' })
              for (;;) {}
            },
          }),
        ],
      }),
  },
})
app.start()
`

const bundle = (): string =>
  buildSync({
    stdin: { contents: APP, resolveDir: root, loader: 'js' },
    bundle: true,
    format: 'iife',
    write: false,
    define: { __WEAR_DEV__: 'false' },
    alias: {
      '@wearjs/ui': path.join(root, 'packages/ui/src/index.ts'),
      '@wearjs/core/devtools': path.join(root, 'packages/core/src/devtools/index.ts'),
      '@wearjs/core': path.join(root, 'packages/core/src/index.ts'),
      '@wearjs/wearx': path.join(root, 'packages/wearx/src/index.ts'),
    },
    logLevel: 'silent',
  }).outputFiles[0].text

interface Payload {
  renderId: number
  screen: { body: { type: string; value?: string; label?: string; onTap?: string }[] }
}

const boot = () => {
  const payloads: Payload[] = []
  const errors: string[] = []
  const timers: (() => void)[] = []
  const sandbox: Record<string, unknown> = {
    console: {
      log: () => undefined,
      info: () => undefined,
      warn: () => undefined,
      debug: () => undefined,
      error: (...args: unknown[]) => errors.push(args.map(String).join(' ')),
    },
    // Timers are run by the test, as a host would run them once the engine is free.
    setTimeout: (fn: () => void) => timers.push(fn),
    clearTimeout: (id: number) => {
      timers[id - 1] = () => undefined
    },
    __WEAR_HOST__: {
      render: (payload: unknown) => payloads.push(JSON.parse(JSON.stringify(payload)) as Payload),
      onAction: (listener: unknown) => {
        sandbox.__act = listener
        return () => undefined
      },
    },
  }
  const context = vm.createContext(sandbox)
  vm.runInContext(bundle(), context)
  const last = (): Payload => payloads[payloads.length - 1]
  const texts = (): string[] =>
    last()
      .screen.body.filter(node => node.type === 'text')
      .map(node => node.value ?? '')
  const handler = (label: string): string =>
    last().screen.body.find(node => node.label === label)?.onTap ?? ''
  const act = (label: string, timeout?: number): void => {
    const action = JSON.stringify({ handlerId: handler(label), renderId: last().renderId })
    vm.runInContext(`__act(${action})`, context, timeout === undefined ? {} : { timeout })
  }
  const runTimers = (): void => {
    for (const timer of timers.splice(0)) {
      timer()
    }
  }
  return { payloads, errors, texts, act, runTimers }
}

describe('a handler the engine stops at its execution limit', () => {
  it('is closed by the next timer tick, and the state it left is shown', () => {
    const app = boot()
    app.act('Ping')
    expect(app.texts()).toEqual(['pings 1', 'ready'])

    expect(() => app.act('Loop', 100)).toThrow(/timed out/i)
    // Nothing was rendered: the stop skipped the dispatch's cleanup.
    expect(app.texts()).toEqual(['pings 1', 'ready'])

    app.runTimers()
    expect(app.texts()).toEqual(['pings 1', 'looping'])
    expect(app.errors.join('\n')).toContain('a handler did not return')

    app.act('Ping')
    expect(app.texts()).toEqual(['pings 2', 'looping'])
  })

  it('is closed by the next action when no timer has run yet', () => {
    const app = boot()
    expect(() => app.act('Loop', 100)).toThrow(/timed out/i)

    app.act('Ping')
    expect(app.texts()).toEqual(['pings 1', 'looping'])
    expect(app.errors.join('\n')).toContain('a handler did not return')

    // The stale timer of the stopped dispatch must not disturb anything.
    const renders = app.payloads.length
    app.runTimers()
    expect(app.payloads).toHaveLength(renders)
    app.act('Ping')
    expect(app.texts()).toEqual(['pings 2', 'looping'])
  })

  it('leaves an ordinary dispatch untouched', () => {
    const app = boot()
    app.act('Ping')
    app.runTimers()
    app.act('Ping')
    expect(app.texts()).toEqual(['pings 2', 'ready'])
    expect(app.errors).toEqual([])
  })
})
