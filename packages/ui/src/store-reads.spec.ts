import { resetPlatform, setErrorReporter } from '@wearjs/core'
import { createStore, shallowEqual } from '@wearjs/wearx'
import { button, metric, screen } from './builders'
import { defineApp, type UiHost } from './app'
import type { ActionPayload, RenderPayload } from './schema/nodes'

// A screen's render runs again only when a value it read from a wearx store
// changed. These specs count the calls of the screen function, not only the
// payloads sent: a payload equal to the one on screen is never sent anyway.

const makeHost = () => {
  const payloads: RenderPayload[] = []
  let actionListener: ((action: ActionPayload) => void) | undefined
  const host: UiHost = {
    render: payload => payloads.push(payload),
    onAction: listener => {
      actionListener = listener
      return () => {
        actionListener = undefined
      }
    },
  }
  const tap = (index: number) => {
    const last = payloads[payloads.length - 1]
    const node = last.screen.body[index] as { onTap: string }
    actionListener?.({ handlerId: node.onTap, renderId: last.renderId })
  }
  return { host, payloads, tap }
}

const flush = () => new Promise(resolve => setTimeout(resolve, 0))

afterEach(() => {
  resetPlatform()
  setErrorReporter()
})

// A store with a busy sensor slice beside the UI state a screen shows.
const makeWatchStore = () =>
  createStore({
    state: { hr: 60, samples: 0, mode: 'run', laps: [] as number[] },
    computed: {
      lapCount: (s: { laps: number[] }) => s.laps.length,
      label: (s: { mode: string }) => s.mode.toUpperCase(),
    },
  })

describe('a screen that reads a store', () => {
  it('does not run its render for a write to a slice it did not read', async () => {
    const watch = makeWatchStore()
    let calls = 0
    const app = defineApp<{ x: number }>({
      state: { x: 0 },
      screens: {
        home: () => {
          calls++
          return screen({ title: watch.select(s => s.mode), body: [] })
        },
      },
    })
    const { host, payloads } = makeHost()
    app.start(host)
    expect(calls).toBe(1)

    watch.setState({ hr: 61 })
    await flush()
    watch.setState({ samples: 1 })
    await flush()
    expect(calls).toBe(1)
    expect(payloads).toHaveLength(1)
    app.stop()
  })

  it('runs its render once for a write to a slice it read', async () => {
    const watch = makeWatchStore()
    let calls = 0
    const app = defineApp<{ x: number }>({
      state: { x: 0 },
      screens: {
        home: () => {
          calls++
          return screen({ title: watch.select(s => s.mode), body: [] })
        },
      },
    })
    const { host, payloads } = makeHost()
    app.start(host)

    watch.setState({ mode: 'swim' })
    await flush()
    expect(calls).toBe(2)
    expect(payloads.map(p => p.screen.title)).toEqual(['run', 'swim'])

    // The value read is compared with the one the last render read, not with
    // the first: writing it back renders again.
    watch.setState({ mode: 'run' })
    await flush()
    expect(calls).toBe(3)
    expect(payloads.map(p => p.screen.title)).toEqual(['run', 'swim', 'run'])
    app.stop()
  })

  it('does not run its render for an unrelated write when select compares with shallowEqual', async () => {
    const watch = makeWatchStore()
    let calls = 0
    const app = defineApp<{ x: number }>({
      state: { x: 0 },
      screens: {
        home: () => {
          calls++
          const big = watch.select(s => s.laps.filter(lap => lap > 10), shallowEqual)
          return screen({ title: String(big.length), body: [] })
        },
      },
    })
    const { host, payloads } = makeHost()
    app.start(host)
    expect(calls).toBe(1)

    watch.setState({ hr: 61 })
    await flush()
    watch.setState({ laps: [1, 2] })
    await flush()
    expect(calls).toBe(1)

    watch.setState({ laps: [1, 2, 30] })
    await flush()
    expect(calls).toBe(2)
    expect(payloads.map(p => p.screen.title)).toEqual(['0', '1'])
    app.stop()
  })

  it('runs its render when a computed value it read changes, and not otherwise', async () => {
    const watch = makeWatchStore()
    let calls = 0
    const app = defineApp<{ x: number }>({
      state: { x: 0 },
      screens: {
        home: () => {
          calls++
          return screen({
            title: watch.computed.label,
            body: [metric({ label: 'Laps', value: watch.computed.lapCount })],
          })
        },
      },
    })
    const { host, payloads } = makeHost()
    app.start(host)

    // A new laps array of the same length: the computed count is equal.
    watch.setState({ laps: [] })
    watch.setState({ hr: 70 })
    await flush()
    expect(calls).toBe(1)

    watch.setState({ laps: [1] })
    await flush()
    expect(calls).toBe(2)
    watch.setState({ mode: 'swim' })
    await flush()
    expect(calls).toBe(3)
    expect(payloads.map(p => p.screen.title)).toEqual(['RUN', 'RUN', 'SWIM'])
    app.stop()
  })

  it('compares a nested selector path, and reads from several stores apart', async () => {
    const profile = createStore({
      state: { user: { name: 'Ana', zones: { max: 190 } }, synced: 0 },
    })
    const watch = makeWatchStore()
    let calls = 0
    const app = defineApp<{ x: number }>({
      state: { x: 0 },
      screens: {
        home: () => {
          calls++
          return screen({
            title: profile.select(s => s.user.name),
            body: [
              metric({ label: 'Max', value: profile.select(s => s.user.zones.max) }),
              metric({ label: 'HR', value: watch.select(s => s.hr) }),
            ],
          })
        },
      },
    })
    const { host } = makeHost()
    app.start(host)

    // A new user object with the same name and maximum: nothing read changed.
    profile.setState(s => ({ user: { ...s.user, zones: { max: 190 } }, synced: 1 }))
    watch.setState({ samples: 5 })
    await flush()
    expect(calls).toBe(1)

    profile.setState(s => ({ user: { ...s.user, zones: { max: 185 } } }))
    await flush()
    expect(calls).toBe(2)
    watch.setState({ hr: 99 })
    await flush()
    expect(calls).toBe(3)
    app.stop()
  })

  it('runs its render on every write when it read the whole state', async () => {
    const watch = makeWatchStore()
    let calls = 0
    const app = defineApp<{ x: number }>({
      state: { x: 0 },
      screens: {
        home: () => {
          calls++
          const all = watch.select(s => s)
          return screen({ title: all.mode, body: [] })
        },
      },
    })
    const { host, payloads } = makeHost()
    app.start(host)

    watch.setState({ samples: 1 })
    await flush()
    watch.setState({ samples: 2 })
    await flush()
    // Each write makes a new state object, so the screen renders each time;
    // the payload is the same, so nothing more is sent.
    expect(calls).toBe(3)
    expect(payloads).toHaveLength(1)
    app.stop()
  })

  it('runs its render on every write when a selector builds a new object', async () => {
    const watch = makeWatchStore()
    let calls = 0
    const app = defineApp<{ x: number }>({
      state: { x: 0 },
      screens: {
        home: () => {
          calls++
          const view = watch.select(s => ({ mode: s.mode }))
          return screen({ title: view.mode, body: [] })
        },
      },
    })
    const { host } = makeHost()
    app.start(host)
    watch.setState({ samples: 1 })
    await flush()
    expect(calls).toBe(2)
    app.stop()
  })

  it('draws the writes of one turn with one render', async () => {
    const watch = makeWatchStore()
    let calls = 0
    const app = defineApp<{ x: number }>({
      state: { x: 0 },
      screens: {
        home: () => {
          calls++
          return screen({
            title: watch.select(s => s.mode),
            body: [
              metric({ label: 'HR', value: watch.select(s => s.hr) }),
              button({
                label: 'Swim',
                onTap: () => {
                  watch.setState({ mode: 'swim' })
                  watch.setState({ hr: 90 })
                  watch.setState({ samples: 9 })
                },
              }),
            ],
          })
        },
      },
    })
    const { host, payloads, tap } = makeHost()
    app.start(host)

    // Outside an action: three writes in one callback, one render.
    watch.setState({ hr: 70 })
    watch.setState({ hr: 71 })
    watch.setState({ samples: 3 })
    await flush()
    expect(calls).toBe(2)
    expect(payloads).toHaveLength(2)

    // Inside an action: one render when the handler returns.
    tap(1)
    expect(calls).toBe(3)
    expect(payloads).toHaveLength(3)
    expect(payloads[2].screen.title).toBe('swim')
    await flush()
    expect(calls).toBe(3)
    app.stop()
  })

  it('runs its render again when the screen function writes a store it read', async () => {
    const reporter = vi.fn()
    setErrorReporter(reporter)
    const watch = makeWatchStore()
    let calls = 0
    const app = defineApp<{ x: number }>({
      state: { x: 0 },
      screens: {
        home: () => {
          calls++
          const mode = watch.select(s => s.mode)
          // Puts back the value the last render read: the pass that ran is
          // outdated although the value equals the one read before it.
          if (mode === 'swim') {
            watch.setState({ mode: 'run' })
          }
          return screen({ title: mode, body: [] })
        },
      },
    })
    const { host, payloads } = makeHost()
    app.start(host)
    watch.setState({ mode: 'swim' })
    await flush()
    // The pass that wrote, then one that reads the settled state.
    expect(calls).toBe(3)
    expect(payloads.map(p => p.screen.title)).toEqual(['run'])
    watch.setState({ mode: 'swim' })
    await flush()
    expect(calls).toBe(5)
    expect(reporter).not.toHaveBeenCalled()
    app.stop()
  })

  it('renders when a selector that read the store now throws, and reports the error', async () => {
    const reporter = vi.fn()
    setErrorReporter(reporter)
    const items = createStore({ state: { list: [{ name: 'a' }] as { name: string }[], other: 0 } })
    const app = defineApp<{ x: number }>({
      state: { x: 0 },
      screens: {
        home: () => screen({ title: items.select(s => s.list[0].name), body: [] }),
      },
    })
    const { host, payloads } = makeHost()
    app.start(host)

    // The selector throws when it is compared: the write itself does not.
    expect(() => items.setState({ list: [] })).not.toThrow()
    await flush()
    expect(reporter).toHaveBeenCalledTimes(1)
    expect(reporter.mock.calls[0][1]).toContain('"home"')
    expect(payloads).toHaveLength(1)
    app.stop()
  })

  it('reads the values of the last render, also when its payload was not sent', async () => {
    const watch = makeWatchStore()
    let calls = 0
    const app = defineApp<{ x: number }>({
      state: { x: 0 },
      screens: {
        home: () => {
          calls++
          // The payload does not depend on hr, but the render read it.
          watch.select(s => s.hr)
          return screen({ title: 'Fixed', body: [] })
        },
      },
    })
    const { host, payloads } = makeHost()
    app.start(host)
    watch.setState({ hr: 61 })
    await flush()
    expect(calls).toBe(2)
    // Compared with 61 now, not with 60.
    watch.setState({ hr: 61, samples: 1 })
    await flush()
    expect(calls).toBe(2)
    expect(payloads).toHaveLength(1)
    app.stop()
  })
})

describe('measurement: a sensor stream beside the UI state of a screen', () => {
  it('runs the render function only for the writes the screen reads', async () => {
    // 10 samples a second for 6 seconds, each on its own turn as a sensor
    // callback is, and one change of the UI state a second.
    const watch = makeWatchStore()
    let calls = 0
    const app = defineApp<{ x: number }>({
      state: { x: 0 },
      screens: {
        home: () => {
          calls++
          return screen({
            title: watch.select(s => s.mode),
            body: [metric({ label: 'Laps', value: watch.computed.lapCount })],
          })
        },
      },
    })
    const { host, payloads } = makeHost()
    app.start(host)
    for (let sample = 1; sample <= 60; sample++) {
      watch.setState(s => ({ hr: 60 + (sample % 7), samples: s.samples + 1 }))
      if (sample % 10 === 0) {
        watch.setState(s => ({ laps: s.laps.concat(sample) }))
      }
      await flush()
    }
    // 1 first render + 6 lap changes. Each sample alone ran the render too
    // when every write to the store rendered the screen: 61 calls.
    expect(calls).toBe(7)
    expect(payloads).toHaveLength(7)
    app.stop()
  })
})
