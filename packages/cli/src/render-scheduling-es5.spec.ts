import { buildSync } from 'esbuild'
import * as path from 'path'
import * as vm from 'vm'
import { fakeHost } from '../../../test-support/fake-host'
import { lowerToEs5 } from './commands/sync'
import { WEAR_LOWERING_HELPERS } from './lowering'

/**
 * The UI runtime coalesces the renders of writes made outside an action into
 * one promise job. This bundles a small app the way `wear sync` makes the
 * device bundle (esbuild, then the same ES5 lowering) and runs it in a `vm`
 * context shaped like the Wear OS engine: no `Proxy`, the platform's bridge,
 * timers that never fire, and promise jobs that run when an evaluation ends
 * (`microtaskMode: 'afterEvaluate'`), within its time limit, as the shells
 * run them.
 */
const root = path.resolve(__dirname, '../../..')

const APP = `
import { defineApp, WScreen, WText, WButton } from '@wearjs/ui'
import { createStore } from '@wearjs/wearx'

const sensor = createStore({ state: { hr: 60, ticks: 0 } })
let laps = 0
const app = defineApp({
  state: { n: 0, spin: false, signedIn: true },
  screens: {
    home: ({ state, navigate }) => {
      if (state.spin) {
        for (;;) {}
      }
      if (!state.signedIn) {
        navigate('login')
      }
      return WScreen({
        title: 'n ' + state.n + ' hr ' + sensor.select(s => s.hr),
        body: [
          WButton({ label: 'Lap', onTap: () => { laps++ } }),
          WButton({ label: 'Spin', onTap: () => app.setState({ spin: true }) }),
        ],
      })
    },
    login: () => WScreen({ title: 'Login', body: [WText('Sign in on the phone')] }),
  },
})
globalThis.__burst = count => {
  for (let i = 1; i <= count; i++) {
    app.setState({ n: i })
    sensor.setState({ hr: 60 + i })
  }
}
globalThis.__tick = () => sensor.setState(s => ({ ticks: s.ticks + 1 }))
globalThis.__set = partial => app.setState(partial)
globalThis.__laps = () => laps
globalThis.__screen = () => app.currentScreen()
globalThis.__proxy = typeof Proxy
app.start()
`

const bundle = (): string =>
  buildSync({
    stdin: { contents: APP, resolveDir: root, loader: 'js' },
    bundle: true,
    format: 'iife',
    write: false,
    target: 'es2017',
    // As in the device bundle: the helpers of the class transform.
    banner: { js: WEAR_LOWERING_HELPERS },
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
  depth: number
  screen: { title: string; body: { label?: string; onTap?: string }[] }
}

const lowered = lowerToEs5(bundle()).outputText

/**
 * `jobs: 'afterEvaluate'` runs promise jobs at the end of each evaluation, as
 * the shells do. A context stopped at its time limit while it runs those jobs
 * takes the test process down, so the test of a stopped render leaves the
 * jobs to the test's own turns (`'host'`).
 */
const boot = (jobs: 'afterEvaluate' | 'host' = 'afterEvaluate') => {
  const payloads: Payload[] = []
  const errors: string[] = []
  const sandbox: Record<string, unknown> = {
    WEAR_PLATFORM: 'wearos',
    WearAndroidBridge: fakeHost(request => {
      if (request.plugin === 'Ui' && request.method === 'render') {
        payloads.push(request.args as Payload)
      }
    }),
    console: {
      log: () => undefined,
      info: () => undefined,
      warn: () => undefined,
      error: (...args: unknown[]) => errors.push(args.map(String).join(' ')),
    },
    // The host runs no timer during these tests.
    setTimeout: () => 0,
    clearTimeout: () => undefined,
    Proxy: undefined,
  }
  sandbox.globalThis = sandbox
  const context = vm.createContext(
    sandbox,
    jobs === 'afterEvaluate' ? { microtaskMode: 'afterEvaluate' } : {},
  )
  /** One evaluation of the shell; its promise jobs run before it returns. */
  const evaluate = (code: string, timeout?: number): unknown =>
    vm.runInContext(code, context, timeout === undefined ? {} : { timeout })
  evaluate(lowered)
  const last = (): Payload => payloads[payloads.length - 1]
  const tap = (label: string, renderId: number, timeout?: number): void => {
    const handlerId = last().screen.body.find(node => node.label === label)?.onTap
    const action = JSON.stringify({ handlerId, renderId })
    evaluate(`__wearNativeEvent('Ui', 'action', ${JSON.stringify(action)})`, timeout)
  }
  return { payloads, errors, evaluate, last, tap }
}

describe('render scheduling in the ES5 device bundle', () => {
  it('is lowered to ES5 and runs where Proxy is missing', () => {
    expect(lowered).not.toMatch(/\bclass\s+[A-Za-z]/)
    const app = boot()
    expect(app.evaluate('__proxy')).toBe('undefined')
    expect(app.payloads.map(p => p.screen.title)).toEqual(['n 0 hr 60'])
  })

  it('sends one payload for a burst of writes in one evaluation', () => {
    const app = boot()
    app.evaluate('__burst(10)')
    expect(app.payloads.map(p => [p.renderId, p.screen.title])).toEqual([
      [1, 'n 0 hr 60'],
      [2, 'n 10 hr 70'],
    ])
    expect(app.errors).toEqual([])
  })

  it('sends nothing for ticks that change nothing on screen, and a tap on the first tree runs', () => {
    const app = boot()
    for (let i = 0; i < 12; i++) {
      app.evaluate('__tick()')
    }
    expect(app.payloads).toHaveLength(1)
    app.tap('Lap', 1)
    expect(app.evaluate('__laps()')).toBe(1)
  })

  it('sends only the screen a navigate inside a render went to', () => {
    const app = boot()
    app.evaluate('__set({ signedIn: false })')
    expect(app.evaluate('__screen()')).toBe('login')
    expect(app.payloads.map(p => [p.renderId, p.depth, p.screen.title])).toEqual([
      [1, 0, 'n 0 hr 60'],
      [2, 1, 'Login'],
    ])
  })

  it('renders again after the engine stopped a render at its time limit', async () => {
    const app = boot('host')
    // The handler's write is drawn at the end of the action, which loops.
    expect(() => app.tap('Spin', 1, 200)).toThrow(/timed out/i)
    expect(app.payloads).toHaveLength(1)

    app.evaluate('__set({ spin: false, n: 3 })')
    await new Promise(resolve => setImmediate(resolve))
    expect(app.payloads.map(p => p.screen.title)).toEqual(['n 0 hr 60', 'n 3 hr 60'])
    expect(app.errors.join('\n')).toContain('a render did not return')
  })
})
