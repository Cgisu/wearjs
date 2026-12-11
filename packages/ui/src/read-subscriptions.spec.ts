import { resetPlatform, setErrorReporter } from '@wearjs/core'
import { createStore } from '@wearjs/wearx'
import { metric, screen } from './builders'
import { defineApp, type UiHost } from './app'
import type { RenderPayload } from './schema/nodes'

// When a screen subscribes to what its render read, and what a render that
// fails keeps. The specs see the runtime only through stores and the screen
// function: each store's `subscribe` is wrapped to log when a subscription
// starts and ends.

const makeHost = () => {
  const payloads: RenderPayload[] = []
  const host: UiHost = {
    render: payload => payloads.push(payload),
    onAction: () => () => undefined,
  }
  return { host, payloads }
}

const flush = () => new Promise(resolve => setTimeout(resolve, 0))

afterEach(() => {
  resetPlatform()
  setErrorReporter()
})

/** A store whose subscriptions are logged as `start <name><n>` and `end <name><n>`. */
const loggedStore = <S extends object>(name: string, state: S, log: string[]) => {
  const store = createStore({ state })
  const subscribe = store.subscribe
  let count = 0
  store.subscribe = listener => {
    const id = `${name}${++count}`
    log.push(`start ${id}`)
    const unsubscribe = subscribe(listener)
    return () => {
      log.push(`end ${id}`)
      unsubscribe()
    }
  }
  return store
}

describe('the subscriptions of a screen', () => {
  it('are renewed when a render is committed: the old ones end, then the new ones start', async () => {
    const log: string[] = []
    const a = loggedStore('a', { v: 1 }, log)
    const b = loggedStore('b', { v: 1 }, log)
    const app = defineApp<{ useB: boolean }>({
      state: { useB: false },
      screens: {
        home: ({ state }) =>
          screen({
            title: String(state.useB ? b.select(s => s.v) : a.select(s => s.v)),
            body: [],
          }),
      },
    })
    const { host } = makeHost()
    app.start(host)
    expect(log).toEqual(['start a1'])

    // The same store read again: its subscription is renewed.
    a.setState({ v: 2 })
    await flush()
    expect(log).toEqual(['start a1', 'end a1', 'start a2'])

    // Another store read: the old subscription ends before the new one starts.
    app.setState({ useB: true })
    await flush()
    expect(log).toEqual(['start a1', 'end a1', 'start a2', 'end a2', 'start b1'])

    // A store the committed render did not read no longer renders the screen.
    a.setState({ v: 3 })
    await flush()
    expect(log).toHaveLength(5)
    app.stop()
    expect(log[log.length - 1]).toBe('end b1')
  })

  it('come from the last pass of a render, once, when the screen function ran again', async () => {
    const log: string[] = []
    const a = loggedStore('a', { v: 1 }, log)
    const b = loggedStore('b', { v: 1 }, log)
    let passes = 0
    const app = defineApp<{ tick: number }>({
      state: { tick: 0 },
      screens: {
        home: ({ state, set }) => {
          passes++
          // The first pass of the second render asks for another pass.
          if (state.tick === 1) {
            set({ tick: 2 })
            return screen({ title: String(a.select(s => s.v)), body: [] })
          }
          return screen({ title: String(b.select(s => s.v)), body: [] })
        },
      },
    })
    const { host } = makeHost()
    app.start(host)
    expect(log).toEqual(['start b1'])

    app.setState({ tick: 1 })
    await flush()
    expect(passes).toBe(3)
    // The pass that read `a` was not committed: `a` was never subscribed.
    expect(log).toEqual(['start b1', 'end b1', 'start b2'])
    app.stop()
  })

  it('hold one subscription per store, however many values the render read from it', async () => {
    const log: string[] = []
    const watch = createStore({
      state: { hr: 60, mode: 'run', laps: [] as number[] },
      computed: { lapCount: (s: { laps: number[] }) => s.laps.length },
    })
    const subscribe = jest.fn(watch.subscribe)
    watch.subscribe = subscribe
    const other = loggedStore('o', { v: 1 }, log)
    const app = defineApp<{ x: number }>({
      state: { x: 0 },
      screens: {
        home: () =>
          screen({
            title: watch.select(s => s.mode),
            body: [
              metric({ label: 'HR', value: watch.select(s => s.hr) }),
              metric({ label: 'Mode', value: watch.select(s => s.mode) }),
              metric({ label: 'Laps', value: watch.computed.lapCount }),
              metric({ label: 'Other', value: other.select(s => s.v) }),
            ],
          }),
      },
    })
    const { host } = makeHost()
    app.start(host)
    expect(subscribe).toHaveBeenCalledTimes(1)
    expect(log).toEqual(['start o1'])

    watch.setState({ hr: 61 })
    await flush()
    expect(subscribe).toHaveBeenCalledTimes(2)
    expect(log).toEqual(['start o1', 'end o1', 'start o2'])
    app.stop()
  })
})

describe('a render that throws', () => {
  it('keeps the subscriptions of the last good render and drops its own reads', async () => {
    const reporter = jest.fn()
    setErrorReporter(reporter)
    const log: string[] = []
    const a = loggedStore('a', { v: 1, other: 0 }, log)
    const b = loggedStore('b', { v: 1 }, log)
    let broken = false
    let calls = 0
    const app = defineApp<{ tick: number }>({
      state: { tick: 0 },
      screens: {
        home: () => {
          calls++
          const value = a.select(s => s.v)
          if (broken) {
            b.select(s => s.v)
            throw new Error('render failed')
          }
          return screen({ title: String(value), body: [] })
        },
      },
    })
    const { host, payloads } = makeHost()
    app.start(host)
    expect(log).toEqual(['start a1'])

    broken = true
    app.setState({ tick: 1 })
    await flush()
    expect(calls).toBe(2)
    expect(reporter).toHaveBeenCalledTimes(1)
    // Nothing committed: `a` stays subscribed and `b` was never subscribed.
    expect(log).toEqual(['start a1'])

    // A write to the store only the failed render read does not render.
    b.setState({ v: 2 })
    await flush()
    expect(calls).toBe(2)

    // A write to `a` renders (and fails again), still on the first subscription.
    a.setState({ v: 2 })
    await flush()
    expect(calls).toBe(3)
    expect(log).toEqual(['start a1'])

    // `a` is still compared with the value the last good render read (1),
    // not with the 2 the failed render read: a write that leaves v at 2
    // renders again.
    a.setState({ other: 1 })
    await flush()
    expect(calls).toBe(4)

    broken = false
    a.setState({ v: 3 })
    await flush()
    expect(calls).toBe(5)
    expect(log).toEqual(['start a1', 'end a1', 'start a2'])
    expect(payloads.map(p => p.screen.title)).toEqual(['1', '3'])
    app.stop()
  })
})

describe('a write during a render', () => {
  it('renders again, although no value the last render read changed', async () => {
    const watch = createStore({ state: { mode: 'run', samples: 0 } })
    let calls = 0
    let writeOnce = false
    const app = defineApp<{ tick: number }>({
      state: { tick: 0 },
      screens: {
        home: () => {
          calls++
          const mode = watch.select(s => s.mode)
          if (writeOnce) {
            writeOnce = false
            // A slice the screen does not read.
            watch.setState({ samples: 1 })
          }
          return screen({ title: mode, body: [] })
        },
      },
    })
    const { host } = makeHost()
    app.start(host)
    expect(calls).toBe(1)

    writeOnce = true
    app.setState({ tick: 1 })
    await flush()
    // The render that wrote, and the pass the write asked for.
    expect(calls).toBe(3)

    // Outside a render the same write does not render.
    watch.setState({ samples: 2 })
    await flush()
    expect(calls).toBe(3)
    app.stop()
  })
})
