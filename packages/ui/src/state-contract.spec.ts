import * as fs from 'fs'
import * as path from 'path'
import {
  onDevtoolsCommand,
  resetPlatform,
  setErrorReporter,
  setPlatform,
  stateSlot,
  trackRead,
  type RenderRead,
  type WearStateSlot,
} from '@wearjs/core'
import type { DevtoolsEvent } from '@wearjs/core/devtools'
import { createStore } from '@wearjs/wearx'
import { metric, screen } from './builders'
import { defineApp, type UiHost } from './app'
import type { RenderPayload } from './schema/nodes'

// The UI runtime reaches state only through the read contract of
// @wearjs/core; wearx is one source of it, and any other source can be.

const makeHost = () => {
  const payloads: RenderPayload[] = []
  const host: UiHost = {
    render: payload => payloads.push(payload),
    onAction: () => () => undefined,
  }
  return { host, payloads }
}

const flush = () => new Promise(resolve => setTimeout(resolve, 0))

const scope = globalThis as { __WEAR_STATE__?: unknown }

afterEach(() => {
  resetPlatform()
  setErrorReporter()
})

/** The files under `dir`, recursively. */
const filesUnder = (dir: string): string[] =>
  fs
    .readdirSync(dir, { withFileTypes: true })
    .flatMap(entry =>
      entry.isDirectory() ? filesUnder(path.join(dir, entry.name)) : [path.join(dir, entry.name)],
    )

describe('the sources of @wearjs/ui', () => {
  it('import nothing from @wearjs/wearx outside the specs', () => {
    const offenders = filesUnder(__dirname)
      .filter(file => /\.ts$/.test(file) && !/\.(spec|type-test)\.ts$/.test(file))
      .filter(file => /['"]@wearjs\/wearx['"]/.test(fs.readFileSync(file, 'utf8')))
      .map(file => path.relative(__dirname, file))
    expect(offenders).toEqual([])
  })

  it('do not name @wearjs/wearx among the dependencies of the package', () => {
    const manifest = JSON.parse(
      fs.readFileSync(path.join(__dirname, '..', 'package.json'), 'utf8'),
    ) as Record<string, Record<string, string> | undefined>
    expect(manifest.dependencies?.['@wearjs/wearx']).toBeUndefined()
    expect(manifest.peerDependencies?.['@wearjs/wearx']).toBeUndefined()
  })
})

/** The keys of a slot and the kind of each value. */
const formOf = (slot: object) =>
  Object.entries(slot)
    .map(([key, value]) => [
      key,
      value instanceof Map ? 'Map' : value instanceof Set ? 'Set' : String(value),
    ])
    .sort()

describe('the slot', () => {
  it('has the same form whether wearx or core makes it, and each takes the other one', () => {
    delete scope.__WEAR_STATE__
    createStore({ name: 'made-by-wearx', state: { n: 1 } })
    const byWearx = scope.__WEAR_STATE__ as WearStateSlot
    expect(stateSlot()).toBe(byWearx)
    expect(byWearx.s.has('made-by-wearx')).toBe(true)

    delete scope.__WEAR_STATE__
    const byCore = stateSlot()
    expect(formOf(byCore)).toEqual(formOf(byWearx))
    expect(formOf(byCore)).toEqual([
      ['o', 'Set'],
      ['r', 'undefined'],
      ['s', 'Map'],
      ['v', '1'],
    ])
    createStore({ name: 'made-by-core', state: { n: 1 } })
    expect(scope.__WEAR_STATE__).toBe(byCore)
    expect(byCore.s.has('made-by-core')).toBe(true)
  })
})

/**
 * A source of the kind a signal library has: a value set at any time and
 * committed on the source's own schedule (here a timer), which tells its
 * listeners only when it commits.
 */
const makeSignal = <T>(initial: T) => {
  let committed = initial
  let pending = initial
  const listeners = new Set<() => void>()
  const key = {}
  type SignalRead = RenderRead & { values: T[] }
  return {
    read(): T {
      const read = trackRead<SignalRead>(key, () => {
        const values: T[] = []
        return {
          values,
          subscribe: listener => {
            listeners.add(listener)
            return () => {
              listeners.delete(listener)
            }
          },
          changed: () => values.some(value => !Object.is(value, committed)),
        }
      })
      read?.values.push(committed)
      return committed
    },
    set(value: T): void {
      pending = value
      setTimeout(() => {
        committed = pending
        for (const listener of Array.from(listeners)) listener()
      }, 0)
    },
    listenerCount: () => listeners.size,
  }
}

describe('another state source', () => {
  it('renders a screen when it commits a value the screen read (rule 6), and only then', async () => {
    const pace = makeSignal(5)
    const cadence = makeSignal(170)
    let calls = 0
    const app = defineApp<{ x: number }>({
      state: { x: 0 },
      screens: {
        home: () => {
          calls++
          return screen({
            title: `pace ${pace.read()}`,
            body: [metric({ label: 'Pace again', value: pace.read() })],
          })
        },
      },
    })
    const { host, payloads } = makeHost()
    app.start(host)
    // Two reads of one source: one subscription.
    expect(pace.listenerCount()).toBe(1)
    expect(cadence.listenerCount()).toBe(0)

    pace.set(6)
    // Nothing renders before the source commits.
    expect(calls).toBe(1)
    await flush()
    await flush()
    expect(calls).toBe(2)
    expect(payloads.map(p => p.screen.title)).toEqual(['pace 5', 'pace 6'])

    // A commit of the value already read: changed() is false, no render.
    pace.set(6)
    await flush()
    await flush()
    expect(calls).toBe(2)
    app.stop()
    expect(pace.listenerCount()).toBe(0)
  })

  it('records nothing when read outside a render', () => {
    const signal = makeSignal(1)
    expect(signal.read()).toBe(1)
    expect(trackRead({}, () => ({ subscribe: () => () => undefined, changed: () => true }))).toBe(
      undefined,
    )
  })

  it('renders when its changed() throws (rule 2)', async () => {
    const reporter = jest.fn()
    setErrorReporter(reporter)
    const listeners = new Set<() => void>()
    let throwing = false
    const key = {}
    let calls = 0
    const app = defineApp<{ x: number }>({
      state: { x: 0 },
      screens: {
        home: () => {
          calls++
          trackRead(key, () => ({
            subscribe: (listener: () => void) => {
              listeners.add(listener)
              return () => listeners.delete(listener)
            },
            changed: () => {
              if (throwing) throw new Error('cannot compare')
              return false
            },
          }))
          return screen({ title: 'Source', body: [] })
        },
      },
    })
    const { host } = makeHost()
    app.start(host)
    for (const listener of Array.from(listeners)) listener()
    await flush()
    expect(calls).toBe(1)

    throwing = true
    for (const listener of Array.from(listeners)) listener()
    await flush()
    expect(calls).toBe(2)
    expect(reporter).not.toHaveBeenCalled()
    app.stop()
  })

  it('is shown and patched by the developer tools when it is named', async () => {
    const g = globalThis as { __WEAR_DEV__?: boolean; __WEAR_DEVTOOLS__?: unknown }
    g.__WEAR_DEV__ = true
    setPlatform('dev')
    onDevtoolsCommand('requestSnapshot', () => undefined)
    const hook = g.__WEAR_DEVTOOLS__ as {
      subscribe(listener: (event: DevtoolsEvent) => void): () => void
      send(command: unknown): void
    }
    const events: DevtoolsEvent[] = []
    const off = hook.subscribe(event => events.push(event))

    let state: Readonly<object> = { lap: 1 }
    const slot = stateSlot()
    slot.s.set('laps-signal', {
      getState: () => state,
      setState: partial => {
        state = { ...state, ...partial }
        for (const observer of Array.from(slot.o)) {
          observer({ name: 'laps-signal', state, changedKeys: Object.keys(partial) })
        }
      },
    })
    const app = defineApp<{ x: number }>({
      state: { x: 0 },
      screens: { home: () => screen({ title: 'Laps', body: [] }) },
    })
    const { host } = makeHost()
    app.start(host)
    hook.send({ type: 'patchStore', store: 'laps-signal', partial: { lap: 2 } })
    await flush()

    expect(state).toEqual({ lap: 2 })
    const stored = events.filter(
      event => event.type === 'state' && event.scope === 'store' && event.store === 'laps-signal',
    )
    expect(stored).toEqual([
      expect.objectContaining({ state: { lap: 1 }, changedKeys: ['lap'] }),
      expect.objectContaining({ state: { lap: 2 }, changedKeys: ['lap'] }),
    ])
    app.stop()
    off()
    slot.s.delete('laps-signal')
    delete g.__WEAR_DEV__
  })
})

describe('two copies of wearx in one bundle', () => {
  it('share one collection, so a screen follows the stores of both', async () => {
    let copy: typeof import('@wearjs/wearx') | undefined
    jest.isolateModules(() => {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      copy = require('@wearjs/wearx')
    })
    if (!copy || copy.createStore === createStore) {
      throw new Error('precondition: a second copy of the module')
    }
    const first = createStore({ state: { a: 1 } })
    const second = copy.createStore({ state: { b: 1 } })
    let calls = 0
    const app = defineApp<{ x: number }>({
      state: { x: 0 },
      screens: {
        home: () => {
          calls++
          return screen({
            title: `${first.select(s => s.a)} ${second.select(s => s.b)}`,
            body: [],
          })
        },
      },
    })
    const { host, payloads } = makeHost()
    app.start(host)
    second.setState({ b: 2 })
    await flush()
    first.setState({ a: 2 })
    await flush()
    expect(calls).toBe(3)
    expect(payloads.map(p => p.screen.title)).toEqual(['1 1', '1 2', '2 2'])
    app.stop()
  })
})
