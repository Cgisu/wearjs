import {
  endReads,
  onDevtoolsCommand,
  setPlatform,
  resetBridge,
  resetPlatform,
  setErrorReporter,
  type BridgeGlobals,
} from '@wearjs/core'
import {
  answer,
  answerJson,
  emit,
  fail,
  fakeHost,
  installFakeHost,
  removeFakeHosts,
} from '../../../test-support/fake-host'
import type { DevtoolsEvent } from '@wearjs/core/devtools'
import { createStore } from '@wearjs/wearx'
import { button, list, metric, screen } from './builders'
import { defineApp, UiHost } from './app'
import { resetTheme, defineTheme } from './theme'
import { BACK_ACTION, RenderPayload, ActionPayload } from './schema/nodes'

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
  return {
    host,
    payloads,
    // As a shell does, an action carries the renderId of the latest render
    // unless the spec gives one; `renderId: undefined` sends none.
    act: (action: ActionPayload) =>
      actionListener?.(
        'renderId' in action
          ? action
          : { ...action, renderId: payloads[payloads.length - 1]?.renderId },
      ),
    last: () => payloads[payloads.length - 1],
  }
}

interface State {
  hr: number
  selected?: string
}

const makeApp = () =>
  defineApp<State>({
    state: { hr: 60 },
    screens: {
      home: ({ state, set, navigate }) =>
        screen({
          title: 'Home',
          body: [
            metric({ label: 'HR', value: state.hr, unit: 'bpm' }),
            list({
              items: [{ id: 'run', label: 'Run' }],
              onSelect: id => set({ selected: id }),
            }),
            button({ label: 'Details', onTap: () => navigate('details') }),
          ],
        }),
      details: ({ state }) =>
        screen({
          title: 'Details',
          body: [metric({ label: 'Chosen', value: state.selected ?? '-' })],
        }),
    },
  })

// Outside a native action a render runs in a promise job; a timer runs after
// every job queued before it.
const flush = () => new Promise(resolve => setTimeout(resolve, 0))

afterEach(() => {
  resetPlatform()
  resetTheme()
  setErrorReporter()
})

describe('WearApp', () => {
  it('renders home on start with the schema version', () => {
    const { host, payloads } = makeHost()
    makeApp().start(host)

    expect(payloads).toHaveLength(1)
    expect(payloads[0].version).toBe(1)
    expect(payloads[0].screen.title).toBe('Home')
    expect(payloads[0].canGoBack).toBe(false)
  })

  it('re-renders when state changes through set()', () => {
    const app = defineApp<State>({
      state: { hr: 60 },
      screens: {
        home: ({ state, set }) =>
          screen({
            title: state.selected ?? 'none',
            body: [
              list({ items: [{ id: 'run', label: 'Run' }], onSelect: id => set({ selected: id }) }),
            ],
          }),
      },
    })
    const { host, payloads, act, last } = makeHost()
    app.start(host)

    const listNode = last().screen.body[0] as { onSelect?: string }
    act({ handlerId: listNode.onSelect!, value: 'run' })

    expect(payloads).toHaveLength(2)
    expect(last().screen.title).toBe('run')
    expect((last().screen.body[0] as { onSelect?: string }).onSelect).toBeDefined()
  })

  it('re-renders when state changes through setState (async sources)', async () => {
    const { host, payloads, last } = makeHost()
    const app = makeApp()
    app.start(host)

    // A sensor stream / timer would call this from outside any screen handler.
    app.setState({ hr: 88 })
    await flush()

    expect(payloads).toHaveLength(2)
    expect((last().screen.body[0] as { value: string }).value).toBe('88')
  })

  it('re-renders when a wearx store the screen reads changes', async () => {
    const vitals = createStore({
      state: { hr: 60 },
      actions: {
        setHr(set, hr: number) {
          set({ hr })
        },
      },
    })
    const app = defineApp<{ x: number }>({
      state: { x: 0 },
      screens: {
        home: () =>
          screen({
            title: 'Vitals',
            body: [metric({ label: 'HR', value: vitals.select(s => s.hr), unit: 'bpm' })],
          }),
      },
    })
    const { host, payloads, last } = makeHost()
    app.start(host)
    expect((last().screen.body[0] as { value: string }).value).toBe('60')

    // A wearx action from outside any screen handler updates the store.
    vitals.actions.setHr(91)
    await flush()
    expect(payloads).toHaveLength(2)
    expect((last().screen.body[0] as { value: string }).value).toBe('91')

    // After stop(), the store no longer drives renders.
    app.stop()
    vitals.actions.setHr(45)
    await flush()
    expect(payloads).toHaveLength(2)
  })

  it('re-renders when a wearx computed value the screen reads changes', async () => {
    const session = createStore({
      state: { workoutId: undefined as string | undefined },
      computed: {
        status: (s: { workoutId: string | undefined }) => (s.workoutId ? 'active' : 'idle'),
      },
    })
    const app = defineApp<{ x: number }>({
      state: { x: 0 },
      screens: {
        // Reads only the computed value — no select.
        home: () =>
          screen({
            title: 'Session',
            body: [metric({ label: 'Workout', value: session.computed.status })],
          }),
      },
    })
    const { host, payloads, last } = makeHost()
    app.start(host)
    expect((last().screen.body[0] as { value: string }).value).toBe('idle')

    session.setState({ workoutId: 'run' })
    await flush()
    expect(payloads).toHaveLength(2)
    expect((last().screen.body[0] as { value: string }).value).toBe('active')
    app.stop()
  })

  it('sends the stack depth with every render', () => {
    const { host, act, last } = makeHost()
    const app = makeApp()
    app.start(host)
    expect(last().depth).toBe(0)

    act({ handlerId: (last().screen.body[2] as { onTap: string }).onTap })
    expect(last().depth).toBe(1)

    act({ handlerId: BACK_ACTION })
    expect(last().depth).toBe(0)

    // Back at the root is a no-op and the depth stays 0.
    act({ handlerId: BACK_ACTION })
    expect(last().depth).toBe(0)
  })

  it('navigates on button tap and pops on the back action', () => {
    const { host, act, last } = makeHost()
    const app = makeApp()
    app.start(host)

    const buttonNode = last().screen.body[2] as { onTap: string }
    act({ handlerId: buttonNode.onTap })

    expect(app.currentScreen()).toBe('details')
    expect(last().screen.title).toBe('Details')
    expect(last().canGoBack).toBe(true)

    act({ handlerId: BACK_ACTION })
    expect(app.currentScreen()).toBe('home')
    expect(last().canGoBack).toBe(false)
  })

  it('passes route params to the navigated screen and restores them on back', () => {
    const app = defineApp<Record<string, never>>({
      state: {},
      screens: {
        home: ({ navigate }) =>
          screen({
            title: 'Home',
            body: [
              button({ label: 'Run', onTap: () => navigate('detail', { workout: 'run' }) }),
              button({ label: 'Swim', onTap: () => navigate('detail', { workout: 'swim' }) }),
            ],
          }),
        detail: ({ params }) =>
          screen({
            title: 'Detail',
            body: [metric({ label: 'Workout', value: String(params.workout ?? '-') })],
          }),
      },
    })
    const { host, act, last } = makeHost()
    app.start(host)

    // Navigate with params; the detail screen reads ctx.params, not global state.
    act({ handlerId: (last().screen.body[0] as { onTap: string }).onTap })
    expect(app.currentScreen()).toBe('detail')
    expect((last().screen.body[0] as { value: string }).value).toBe('run')

    // Back to home, then navigate the other row: params are per-frame.
    act({ handlerId: BACK_ACTION })
    act({ handlerId: (last().screen.body[1] as { onTap: string }).onTap })
    expect((last().screen.body[0] as { value: string }).value).toBe('swim')
  })

  it('defaults params to an empty object when navigating without them', () => {
    const app = defineApp<Record<string, never>>({
      state: {},
      screens: {
        home: ({ navigate }) =>
          screen({
            title: 'Home',
            body: [button({ label: 'Go', onTap: () => navigate('detail') })],
          }),
        detail: ({ params }) =>
          screen({
            title: 'Detail',
            body: [metric({ label: 'Workout', value: String(params.workout ?? '-') })],
          }),
      },
    })
    const { host, act, last } = makeHost()
    app.start(host)

    act({ handlerId: (last().screen.body[0] as { onTap: string }).onTap })
    expect((last().screen.body[0] as { value: string }).value).toBe('-')
  })

  it('fires screen lifecycle hooks on enter and leave, not on cover/reveal', () => {
    const events: string[] = []
    const app = defineApp<Record<string, never>>({
      state: {},
      screens: {
        home: {
          onEnter: () => events.push('home:enter'),
          onLeave: () => events.push('home:leave'),
          render: ({ navigate }) =>
            screen({
              title: 'Home',
              body: [button({ label: 'Go', onTap: () => navigate('detail', { id: 'run' }) })],
            }),
        },
        detail: {
          onEnter: ({ params }) => events.push(`detail:enter:${String(params.id)}`),
          onLeave: () => events.push('detail:leave'),
          render: () => screen({ title: 'Detail', body: [] }),
        },
      },
    })
    const { host, act, last } = makeHost()
    app.start(host)
    // home entered on start.
    expect(events).toEqual(['home:enter'])

    // Push detail: its onEnter fires with the route params; home is covered,
    // not left, so home:leave does NOT fire.
    act({ handlerId: (last().screen.body[0] as { onTap: string }).onTap })
    expect(events).toEqual(['home:enter', 'detail:enter:run'])

    // Back: detail is popped (onLeave), home is revealed but not re-entered.
    act({ handlerId: BACK_ACTION })
    expect(events).toEqual(['home:enter', 'detail:enter:run', 'detail:leave'])
  })

  it('lets onEnter load data that the screen renders after it shows', () => {
    const app = defineApp<{ label: string }>({
      state: { label: 'loading' },
      screens: {
        home: ({ navigate }) =>
          screen({
            title: 'Home',
            body: [button({ label: 'Go', onTap: () => navigate('detail') })],
          }),
        detail: {
          // A real screen would fetch here; set() re-renders via the store.
          onEnter: ({ set }) => set({ label: 'loaded' }),
          render: ({ state }) =>
            screen({ title: 'Detail', body: [metric({ label: 'X', value: state.label })] }),
        },
      },
    })
    const { host, act, last } = makeHost()
    app.start(host)

    act({ handlerId: (last().screen.body[0] as { onTap: string }).onTap })
    expect((last().screen.body[0] as { value: string }).value).toBe('loaded')
  })

  it('runs entry guards: block, redirect, and allow', async () => {
    const app = defineApp<{ unlocked: boolean }>({
      state: { unlocked: false },
      screens: {
        home: ({ navigate }) =>
          screen({
            title: 'Home',
            body: [
              button({ label: 'Vault', onTap: () => navigate('vault') }),
              button({ label: 'Settings', onTap: () => navigate('settings') }),
            ],
          }),
        // Blocked entirely while locked.
        vault: {
          canEnter: ({ state }) => state.unlocked,
          render: () => screen({ title: 'Vault', body: [] }),
        },
        // Redirected to the lock screen while locked.
        settings: {
          canEnter: ({ state }) => (state.unlocked ? true : { redirect: 'lock' }),
          render: () => screen({ title: 'Settings', body: [] }),
        },
        lock: () => screen({ title: 'Lock', body: [] }),
      },
    })
    const { host, act, last, payloads } = makeHost()
    app.start(host)
    const vaultTap = () => (last().screen.body[0] as { onTap: string }).onTap
    const settingsTap = () => (last().screen.body[1] as { onTap: string }).onTap

    // Locked: the vault guard returns false — navigation is blocked with no
    // push and no render.
    const before = payloads.length
    act({ handlerId: vaultTap() })
    expect(app.currentScreen()).toBe('home')
    expect(payloads.length).toBe(before)

    // Locked: the settings guard redirects to lock (settings is never pushed).
    act({ handlerId: settingsTap() })
    expect(app.currentScreen()).toBe('lock')
    expect(last().screen.title).toBe('Lock')

    // Unlock, return home, and the settings guard now allows entry.
    app.setState({ unlocked: true })
    app.back()
    await flush()
    act({ handlerId: settingsTap() })
    expect(app.currentScreen()).toBe('settings')
  })

  it('ignores stale handler ids from a previous render', () => {
    const { host, act, last, payloads } = makeHost()
    const app = makeApp()
    app.start(host)

    const staleTap = (last().screen.body[2] as { onTap: string }).onTap
    const listNode = last().screen.body[1] as { onSelect?: string }
    act({ handlerId: listNode.onSelect!, value: 'run' }) // re-renders

    const before = payloads.length
    // The stale id may collide with a new registration only if ids were
    // reused across renders per position — dispatching it must either hit
    // the CURRENT handler table or nothing, never a removed closure.
    act({ handlerId: staleTap })
    expect(app.currentScreen()).not.toBe('unknown')
    expect(payloads.length).toBeGreaterThanOrEqual(before)
  })

  it('back at the root is a no-op and unknown screens throw', () => {
    const { host, act, payloads } = makeHost()
    const app = makeApp()
    app.start(host)

    act({ handlerId: BACK_ACTION })
    expect(payloads).toHaveLength(1)
    expect(() => app.navigate('nope')).toThrow(/Unknown screen/)
  })

  it('start is idempotent and stop detaches', () => {
    const { host, payloads, act, last } = makeHost()
    const app = makeApp()
    app.start(host)
    app.start(host)
    expect(payloads).toHaveLength(1)

    const listNode = last().screen.body[1] as { onSelect?: string }
    app.stop()
    act({ handlerId: listNode.onSelect!, value: 'run' })
    expect(payloads).toHaveLength(1)
  })

  it('uses the dev console host off-watch without a bridge', () => {
    setPlatform('dev')
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined)
    const app = makeApp()
    app.start()
    expect(log).toHaveBeenCalled()
    app.stop()
    log.mockRestore()
  })

  describe('render ids', () => {
    it('numbers each render and sends the id and the depth with every payload', async () => {
      const { host, payloads, last } = makeHost()
      const app = makeApp()
      app.start(host)
      expect([payloads[0].renderId, payloads[0].depth]).toEqual([1, 0])
      app.setState({ hr: 70 })
      await flush()
      expect([last().renderId, last().depth]).toEqual([2, 0])
      const sent = JSON.parse(JSON.stringify(last()))
      expect([sent.renderId, sent.depth]).toEqual([2, 0])
    })

    it('runs an action against the render it came from, not the current one', async () => {
      const calls: string[] = []
      const app = defineApp<{ n: number }>({
        state: { n: 0 },
        screens: {
          home: ({ state }) =>
            screen({
              title: `Home ${state.n}`,
              // Which handler sits at position 1 depends on the state.
              body: [
                button({
                  label: 'A',
                  onTap: () => calls.push(state.n === 0 ? 'first' : 'second'),
                }),
              ],
            }),
        },
      })
      const { host, act, payloads } = makeHost()
      app.start(host)
      const oldTap = (payloads[0].screen.body[0] as { onTap: string }).onTap
      app.setState({ n: 1 })
      await flush()
      const newTap = (payloads[1].screen.body[0] as { onTap: string }).onTap
      expect(newTap).toBe(oldTap) // positional ids collide across renders

      act({ handlerId: oldTap, renderId: payloads[0].renderId })
      act({ handlerId: newTap, renderId: payloads[1].renderId })
      act({ handlerId: newTap, renderId: undefined }) // no renderId: dropped as stale
      expect(calls).toEqual(['first', 'second'])
    })

    it('drops an action from a screen that is no longer on top (double tap)', async () => {
      let pushes = 0
      const app = defineApp<{ n: number }>({
        state: { n: 0 },
        screens: {
          home: ({ navigate }) =>
            screen({
              title: 'Home',
              body: [
                list({ items: [{ id: 'run', label: 'Run' }], onSelect: () => navigate('detail') }),
              ],
            }),
          detail: {
            onEnter: () => {
              pushes++
            },
            render: () => screen({ title: 'Detail', body: [] }),
          },
        },
      })
      const { host, act, payloads } = makeHost()
      app.start(host)
      const row = (payloads[0].screen.body[0] as { onSelect: string }).onSelect
      const tap = { handlerId: row, value: 'run', renderId: payloads[0].renderId }

      act(tap)
      act(tap) // second tap of a double-tap, still carrying the home render's id
      expect(pushes).toBe(1)
      expect(app.currentScreen()).toBe('detail')

      // Back on home, the same row works again.
      app.back()
      await flush()
      act({ ...tap, renderId: payloads[payloads.length - 1].renderId })
      expect(pushes).toBe(2)
    })

    it('drops actions whose render has aged out of the last four', async () => {
      const tapped = vi.fn()
      const app = defineApp<{ n: number }>({
        state: { n: 0 },
        screens: {
          home: ({ state }) =>
            screen({ title: String(state.n), body: [button({ label: 'A', onTap: tapped })] }),
        },
      })
      const { host, act, payloads } = makeHost()
      app.start(host)
      // Each write in its own turn, as samples of a stream arrive.
      for (let n = 1; n <= 4; n++) {
        app.setState({ n })
        await flush()
      }
      // Renders 1..5 exist; render 1 is gone, render 2 is still held.
      act({ handlerId: 'h1', renderId: 1 })
      expect(tapped).not.toHaveBeenCalled()
      act({ handlerId: 'h1', renderId: 2 })
      expect(tapped).toHaveBeenCalledTimes(1)
      act({ handlerId: 'h1', renderId: 999 })
      expect(tapped).toHaveBeenCalledTimes(1)
      expect(payloads).toHaveLength(5)
    })

    it('routes a stable handler id by renderId like a positional one', async () => {
      const calls: number[] = []
      const app = defineApp<{ n: number }>({
        state: { n: 0 },
        screens: {
          home: ({ state }) =>
            screen({
              title: String(state.n),
              // A row is inserted above the keyed button on every render.
              body: [
                ...Array.from({ length: state.n }, (_, i) =>
                  button({ label: `Row ${i}`, onTap: () => undefined }),
                ),
                button({ label: 'Keep', onTap: () => calls.push(state.n), key: 'keep' }),
              ],
            }),
        },
      })
      const { host, act, payloads } = makeHost()
      app.start(host)
      for (let n = 1; n <= 4; n++) {
        app.setState({ n })
        await flush()
      }
      const ids = payloads.map(
        p => (p.screen.body[p.screen.body.length - 1] as { onTap: string }).onTap,
      )
      expect(new Set(ids)).toEqual(new Set(['k:keep#onTap']))
      // Render 1 has aged out: dropped. Render 2 runs its own handler.
      act({ handlerId: 'k:keep#onTap', renderId: 1 })
      expect(calls).toEqual([])
      act({ handlerId: 'k:keep#onTap', renderId: 2 })
      act({ handlerId: 'k:keep#onTap', renderId: 5 })
      expect(calls).toEqual([1, 4])
    })
  })

  describe('error reporting', () => {
    it('reports a throwing handler with the screen name and keeps running', () => {
      const reporter = vi.fn()
      setErrorReporter(reporter)
      const app = defineApp<State>({
        state: { hr: 1 },
        screens: {
          home: () =>
            screen({
              title: 'Home',
              body: [
                button({
                  label: 'Boom',
                  onTap: () => {
                    throw new Error('nope')
                  },
                }),
              ],
            }),
        },
      })
      const { host, act, last } = makeHost()
      app.start(host)
      expect(() => act({ handlerId: 'h1', renderId: last().renderId })).not.toThrow()
      expect(reporter).toHaveBeenCalledTimes(1)
      expect((reporter.mock.calls[0][0] as Error).message).toBe('nope')
      expect(reporter.mock.calls[0][1]).toContain('"home"')
    })

    it('still renders state set before a handler threw', () => {
      setErrorReporter(vi.fn())
      const app = defineApp<State>({
        state: { hr: 1 },
        screens: {
          home: ({ state, set }) =>
            screen({
              title: String(state.hr),
              body: [
                button({
                  label: 'Boom',
                  onTap: () => {
                    set({ hr: 2 })
                    throw new Error('late')
                  },
                }),
              ],
            }),
        },
      })
      const { host, act, last } = makeHost()
      app.start(host)
      act({ handlerId: 'h1' })
      expect(last().screen.title).toBe('2')
    })

    it('keeps the previous screen when render throws, and closes the collector', async () => {
      const reporter = vi.fn()
      setErrorReporter(reporter)
      const store = createStore({ state: { v: 1 } })
      const app = defineApp<{ broken: boolean }>({
        state: { broken: false },
        screens: {
          home: ({ state }) => {
            if (state.broken) {
              store.select(s => s.v) // registers with the collector, then throws
              throw new Error('render failed')
            }
            return screen({ title: 'Fine', body: [] })
          },
        },
      })
      const { host, payloads } = makeHost()
      app.start(host)
      app.setState({ broken: true })
      await flush()
      expect(payloads).toHaveLength(1)
      expect(reporter).toHaveBeenCalledTimes(1)
      expect(reporter.mock.calls[0][1]).toContain('"home"')

      // The collector was closed: a read outside a render is not tracked.
      store.select(s => s.v)
      expect(endReads()).toEqual([])
      // The screen renders again; the watch still shows the same tree, so
      // nothing is sent.
      app.setState({ broken: false })
      await flush()
      expect(payloads).toHaveLength(1)
      expect(payloads[0].screen.title).toBe('Fine')
    })
  })

  describe('guard redirect loops', () => {
    it('throws with the chain after 10 hops', () => {
      const app = defineApp<State>({
        state: { hr: 1 },
        screens: {
          home: ({ navigate }) =>
            screen({ title: 'Home', body: [button({ label: 'Go', onTap: () => navigate('a') })] }),
          a: { canEnter: () => ({ redirect: 'b' }), render: () => screen({ body: [] }) },
          b: { canEnter: () => ({ redirect: 'a' }), render: () => screen({ body: [] }) },
        },
      })
      const { host } = makeHost()
      app.start(host)
      expect(() => app.navigate('a')).toThrow(/a -> b -> a/)
      expect(app.currentScreen()).toBe('home')
    })

    it('reports a loop that starts from a tap instead of crashing the shell', () => {
      const reporter = vi.fn()
      setErrorReporter(reporter)
      const app = defineApp<State>({
        state: { hr: 1 },
        screens: {
          home: ({ navigate }) =>
            screen({ title: 'Home', body: [button({ label: 'Go', onTap: () => navigate('a') })] }),
          a: { canEnter: () => ({ redirect: 'b' }), render: () => screen({ body: [] }) },
          b: { canEnter: () => ({ redirect: 'a' }), render: () => screen({ body: [] }) },
        },
      })
      const { host, act } = makeHost()
      app.start(host)
      act({ handlerId: 'h1' })
      expect(reporter).toHaveBeenCalledTimes(1)
      expect((reporter.mock.calls[0][0] as Error).message).toContain('redirect loop')
    })
  })

  describe('render coalescing', () => {
    it('sends one payload for several writes inside one handler', () => {
      const store = createStore({ state: { v: 0 } })
      const app = defineApp<{ a: number; b: number }>({
        state: { a: 0, b: 0 },
        screens: {
          home: ({ state, set }) =>
            screen({
              title: `${state.a}-${state.b}-${store.select(s => s.v)}`,
              body: [
                button({
                  label: 'Go',
                  onTap: () => {
                    set({ a: 1 })
                    set({ b: 2 })
                    store.setState({ v: 3 })
                  },
                }),
              ],
            }),
        },
      })
      const { host, act, payloads, last } = makeHost()
      app.start(host)
      act({ handlerId: 'h1', renderId: last().renderId })
      expect(payloads).toHaveLength(2)
      expect(last().screen.title).toBe('1-2-3')
    })

    it('sends one payload for set plus navigate, and onEnter still runs after the push', () => {
      const order: string[] = []
      const app = defineApp<{ a: number }>({
        state: { a: 0 },
        screens: {
          home: ({ set, navigate }) =>
            screen({
              title: 'Home',
              body: [
                button({
                  label: 'Go',
                  onTap: () => {
                    set({ a: 1 })
                    navigate('next')
                    order.push('after-navigate')
                  },
                }),
              ],
            }),
          next: {
            onEnter: ({ set }) => {
              order.push('enter')
              set({ a: 2 })
            },
            render: ({ state }) => screen({ title: `Next ${state.a}`, body: [] }),
          },
        },
      })
      const { host, act, payloads, last } = makeHost()
      app.start(host)
      act({ handlerId: 'h1' })
      expect(payloads).toHaveLength(2)
      expect(last().screen.title).toBe('Next 2')
      expect(order).toEqual(['enter', 'after-navigate'])
    })

    it('sends one payload for a burst of writes outside a handler, after the writes', async () => {
      const vitals = createStore({ state: { hr: 60 } })
      const app = defineApp<{ n: number }>({
        state: { n: 0 },
        screens: {
          home: ({ state }) =>
            screen({
              title: `${state.n} ${vitals.select(s => s.hr)}`,
              body: [button({ label: 'Go', onTap: () => undefined })],
            }),
          next: ({ state }) => screen({ title: `next ${state.n}`, body: [] }),
        },
      })
      const { host, payloads, last } = makeHost()
      app.start(host)
      // A stream that delivers several samples at once, from outside a handler.
      for (let n = 1; n <= 10; n++) {
        app.setState({ n })
        vitals.setState({ hr: 60 + n })
      }
      expect(payloads).toHaveLength(1)
      await flush()
      expect(payloads).toHaveLength(2)
      expect(last().screen.title).toBe('10 70')
      expect(last().renderId).toBe(2)

      // State, theme and navigation in one turn are one payload too.
      app.setState({ n: 11 })
      defineTheme({ accent: '#00ff00' })
      app.navigate('next')
      await flush()
      expect(payloads).toHaveLength(3)
      expect(last()).toMatchObject({ screen: { title: 'next 11' }, depth: 1, renderId: 3 })
      expect(last().theme).toEqual({ accent: '#00ff00' })
      app.stop()
    })

    it('draws a write made before an action with the action, and the job then has nothing to do', async () => {
      const { host, payloads, act, last } = makeHost()
      const app = makeApp()
      app.start(host)
      app.setState({ hr: 70 })
      act({ handlerId: (last().screen.body[2] as { onTap: string }).onTap })
      expect(payloads).toHaveLength(2)
      expect(last().screen.title).toBe('Details')
      await flush()
      expect(payloads).toHaveLength(2)
      app.stop()
    })
  })

  describe('a render asked for during a render', () => {
    it('discards the outdated tree when the screen function sets state', async () => {
      const app = defineApp<{ loaded: boolean; n: number }>({
        state: { loaded: false, n: 0 },
        screens: {
          home: ({ state, set }) => {
            if (!state.loaded) {
              set({ loaded: true, n: 5 })
            }
            return screen({ title: `${state.n}/10`, body: [] })
          },
        },
      })
      const { host, payloads } = makeHost()
      app.start(host)
      // One payload, of the state the write left; the outdated "0/10" is
      // never sent, so no older tree arrives after a newer one.
      expect(payloads.map(p => [p.renderId, p.screen.title])).toEqual([[1, '5/10']])

      app.setState({ n: 6 })
      await flush()
      expect(payloads.map(p => [p.renderId, p.screen.title])).toEqual([
        [1, '5/10'],
        [2, '6/10'],
      ])
    })

    it('sends only the screen a navigate inside the screen function went to, with its handlers', () => {
      const app = defineApp<{ signedIn: boolean }>({
        state: { signedIn: false },
        screens: {
          home: ({ state, navigate }) => {
            if (!state.signedIn) {
              navigate('login')
            }
            return screen({ title: 'Home', body: [] })
          },
          login: ({ set, back }) =>
            screen({
              title: 'Login',
              body: [
                button({
                  label: 'Sign in',
                  onTap: () => {
                    set({ signedIn: true })
                    back()
                  },
                }),
              ],
            }),
        },
      })
      const { host, payloads, act } = makeHost()
      app.start(host)
      expect(app.currentScreen()).toBe('login')
      // Login at its own depth; home's tree, outdated by the push, is not sent.
      expect(payloads).toHaveLength(1)
      expect(payloads[0]).toMatchObject({
        screen: { title: 'Login' },
        depth: 1,
        canGoBack: true,
        renderId: 1,
      })

      // Its handlers are filed under Login's frame, so its tap runs.
      act({ handlerId: (payloads[0].screen.body[0] as { onTap: string }).onTap, renderId: 1 })
      expect(app.currentScreen()).toBe('home')
      expect(payloads).toHaveLength(2)
      expect(payloads[1]).toMatchObject({ screen: { title: 'Home' }, depth: 0, renderId: 2 })
    })

    it('keeps following the stores the screen reads', async () => {
      const vitals = createStore({ state: { hr: 60 } })
      const app = defineApp<{ seen: boolean }>({
        state: { seen: false },
        screens: {
          home: ({ state, set }) => {
            const hr = vitals.select(s => s.hr)
            if (!state.seen) {
              set({ seen: true })
            }
            return screen({ title: String(hr), body: [] })
          },
        },
      })
      const { host, payloads, last } = makeHost()
      app.start(host)
      vitals.setState({ hr: 72 })
      await flush()
      expect(payloads).toHaveLength(2)
      expect(last().screen.title).toBe('72')
      app.stop()
    })

    it('reports a screen function that asks for a render every time, and sends its last tree', async () => {
      const reporter = vi.fn()
      setErrorReporter(reporter)
      let calls = 0
      const app = defineApp<{ n: number }>({
        state: { n: 0 },
        screens: {
          home: ({ state, set }) => {
            calls++
            set({ n: state.n + 1 })
            return screen({ title: String(state.n), body: [] })
          },
        },
      })
      const { host, payloads } = makeHost()
      app.start(host)
      expect(calls).toBe(10)
      expect(reporter).toHaveBeenCalledTimes(1)
      expect((reporter.mock.calls[0][0] as Error).message).toBe(
        'a render was requested while rendering, 10 times in a row; a screen function must not set state, write a store or navigate',
      )
      expect(reporter.mock.calls[0][1]).toBe('render of screen "home"')
      expect(payloads.map(p => p.screen.title)).toEqual(['9'])
      // The loop is not carried into a later turn.
      await flush()
      expect(calls).toBe(10)
      expect(payloads).toHaveLength(1)
      app.stop()
    })
  })

  describe('a render that would send the payload already shown', () => {
    const ticking = () => {
      const tapped: number[] = []
      const sensor = createStore({ state: { hr: 60, ticks: 0 } })
      const app = defineApp<{ n: number }>({
        state: { n: 0 },
        screens: {
          home: ({ state }) =>
            screen({
              title: `HR ${sensor.select(s => s.hr)}`,
              body: [button({ label: 'Lap', onTap: () => tapped.push(state.n) })],
            }),
        },
      })
      return { app, sensor, tapped }
    }

    it('is not sent, and the renderId stays', async () => {
      const { app, sensor } = ticking()
      const { host, payloads } = makeHost()
      app.start(host)
      // Ten ticks of a slice the screen does not select, each on its own turn.
      for (let tick = 1; tick <= 10; tick++) {
        sensor.setState({ ticks: tick })
        await flush()
      }
      expect(payloads).toHaveLength(1)
      sensor.setState({ hr: 61 })
      await flush()
      expect(payloads.map(p => [p.renderId, p.screen.title])).toEqual([
        [1, 'HR 60'],
        [2, 'HR 61'],
      ])
      app.stop()
    })

    it('keeps a tap on the unchanged screen valid, and runs the newest handler', async () => {
      const { app, sensor, tapped } = ticking()
      const { host, payloads, act } = makeHost()
      app.start(host)
      const tap = { handlerId: (payloads[0].screen.body[0] as { onTap: string }).onTap }
      for (let tick = 1; tick <= 10; tick++) {
        sensor.setState({ ticks: tick })
        app.setState({ n: tick })
        await flush()
      }
      // The tree the user tapped is the one from the first render.
      act({ ...tap, renderId: 1 })
      expect(tapped).toEqual([10])
      app.stop()
    })

    it('is sent again after a stop and a new start', () => {
      const { host, payloads } = makeHost()
      const app = makeApp()
      app.start(host)
      app.stop()
      app.start(host)
      expect(payloads.map(p => p.renderId)).toEqual([1, 2])
      app.stop()
    })
  })

  describe('theme', () => {
    it('re-renders a running app when the theme changes, until stopped', async () => {
      const { host, payloads, last } = makeHost()
      const app = makeApp()
      app.start(host)
      defineTheme({ accent: '#FF0000' })
      await flush()
      expect(payloads).toHaveLength(2)
      expect(last().theme).toEqual({ accent: '#ff0000' })
      app.stop()
      defineTheme({ accent: '#00ff00' })
      await flush()
      expect(payloads).toHaveLength(2)
    })
  })
})

describe('developer tools', () => {
  const g = globalThis as { __WEAR_DEV__?: boolean; __WEAR_DEVTOOLS__?: unknown }
  type Hook = {
    subscribe(listener: (event: DevtoolsEvent) => void): () => void
    send(command: unknown): void
  }
  let events: DevtoolsEvent[] = []
  let unsubscribe: () => void = () => undefined
  const started: { stop(): void }[] = []
  // Apps register process-wide command handlers; stop each one after its test.
  const track = <T extends { stop(): void }>(app: T): T => {
    started.push(app)
    return app
  }

  const record = () => {
    events = []
    // Reading the global needs the hook attached, which any dev-build call does.
    onDevtoolsCommand('requestSnapshot', () => undefined)
    unsubscribe = (g.__WEAR_DEVTOOLS__ as Hook).subscribe(event => events.push(event))
  }
  const send = (command: unknown) => (g.__WEAR_DEVTOOLS__ as Hook).send(command)
  const types = () => events.map(event => event.type)
  const only = <T extends DevtoolsEvent['type']>(type: T) =>
    events.filter(event => event.type === type) as Extract<DevtoolsEvent, { type: T }>[]

  beforeEach(() => {
    g.__WEAR_DEV__ = true
    setPlatform('dev')
    record()
  })
  afterEach(() => {
    started.splice(0).forEach(app => app.stop())
    unsubscribe()
    delete g.__WEAR_DEV__
    delete g.__WEAR_DEVTOOLS__
  })

  const guarded = (verdict: 'block' | 'redirect') =>
    defineApp<State>({
      state: { hr: 60 },
      screens: {
        home: ({ navigate }) =>
          screen({
            title: 'Home',
            body: [button({ label: 'Go', onTap: () => navigate('locked') })],
          }),
        locked: {
          canEnter: () => (verdict === 'block' ? false : { redirect: 'details' }),
          render: () => screen({ title: 'Locked', body: [] }),
        },
        details: () => screen({ title: 'Details', body: [] }),
      },
    })

  it('records a session: start, tap that sets state and navigates, back', () => {
    const app = defineApp<State>({
      state: { hr: 60 },
      screens: {
        home: ({ set, navigate }) =>
          screen({
            title: 'Home',
            body: [
              button({
                label: 'Go',
                onTap: () => {
                  set({ hr: 90 })
                  navigate('details')
                },
              }),
            ],
          }),
        details: () => screen({ title: 'Details', body: [] }),
      },
    })
    const { host, act, last } = makeHost()
    track(app).start(host)
    const tap = (last().screen.body[0] as { onTap: string }).onTap
    act({ handlerId: tap, renderId: last().renderId })
    act({ handlerId: BACK_ACTION })

    // Start announces the whole picture: greeting, stack, and state.
    expect(types()).toEqual([
      'hello',
      'navigation',
      'state',
      'render',
      'state',
      'navigation',
      'action',
      'render',
      'action',
      'navigation',
      'render',
    ])
    expect(events[0]).toMatchObject({
      type: 'hello',
      platform: 'dev',
      protocolVersion: 1,
      schemaVersion: 1,
    })
    expect(only('render').map(e => [e.screenId, e.depth, e.renderId])).toEqual([
      ['home', 0, 1],
      ['details', 1, 2],
      ['home', 0, 3],
    ])
    expect(only('render')[0].bytes).toBe(JSON.stringify(only('render')[0].payload).length)
    expect(only('state')[0]).toMatchObject({ scope: 'app', changedKeys: ['hr'], state: { hr: 60 } })
    expect(only('state')[1]).toMatchObject({ scope: 'app', changedKeys: ['hr'], state: { hr: 90 } })
    expect(only('navigation').map(e => [e.reason, e.stack.map(f => f.screenId)])).toEqual([
      ['snapshot', ['home']],
      ['push', ['home', 'details']],
      ['back', ['home']],
    ])
    expect(only('action').map(e => e.outcome)).toEqual(['handled', 'back'])
    // The time the handler started, for tools that put the action before what it did.
    expect(only('action').map(e => typeof e.startedAt)).toEqual(['number', 'undefined'])
  })

  it('reports a render event for each payload sent, and none for a render that sends nothing', async () => {
    const vitals = createStore({ state: { hr: 60, ticks: 0 } })
    const app = defineApp<State>({
      state: { hr: 0 },
      screens: { home: () => screen({ title: `HR ${vitals.select(s => s.hr)}`, body: [] }) },
    })
    const { host, payloads } = makeHost()
    track(app).start(host)
    vitals.setState({ ticks: 1 })
    await flush()
    vitals.setState({ hr: 61 })
    await flush()
    expect(payloads).toHaveLength(2)
    expect(only('render').map(event => event.renderId)).toEqual([1, 2])
    expect(only('render').map(event => event.payload)).toEqual(payloads)
  })

  it('reports each action outcome', () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const app = defineApp<State>({
      state: { hr: 60 },
      screens: {
        home: ({ navigate }) =>
          screen({
            title: 'Home',
            body: [
              button({ label: 'Go', onTap: () => navigate('details') }),
              button({
                label: 'Fail',
                onTap: () => {
                  throw new Error('nope')
                },
              }),
            ],
          }),
        details: () => screen({ title: 'Details', body: [] }),
      },
    })
    const { host, act, payloads } = makeHost()
    track(app).start(host)
    const [go, fail] = (payloads[0].screen.body as { onTap: string }[]).map(b => b.onTap)
    const outcomes = () => only('action').map(e => e.outcome)

    act({ handlerId: fail })
    act({ handlerId: 'missing' })
    act({ handlerId: go }) // handled: pushes details
    act({ handlerId: go, renderId: 1 }) // the tree it was drawn on is no longer on top
    act({ handlerId: go, renderId: 999 }) // a render the app never made

    expect(outcomes()).toEqual([
      'error',
      'unknown-handler',
      'handled',
      'dropped-screen',
      'dropped-stale',
    ])
    expect(only('error')[0]).toMatchObject({ name: 'Error', message: 'nope' })
  })

  it('reports blocked and redirected navigation', () => {
    const blocked = guarded('block')
    const a = makeHost()
    track(blocked).start(a.host)
    a.act({ handlerId: (a.last().screen.body[0] as { onTap: string }).onTap })
    expect(only('navigation').map(e => e.reason)).toEqual(['snapshot', 'blocked'])
    blocked.stop()

    events.length = 0
    const redirected = guarded('redirect')
    const b = makeHost()
    track(redirected).start(b.host)
    b.act({ handlerId: (b.last().screen.body[0] as { onTap: string }).onTap })
    expect(only('navigation').map(e => e.reason)).toEqual(['snapshot', 'redirect', 'push'])
    expect(only('navigation')[2].stack.map(f => f.screenId)).toEqual(['home', 'details'])
  })

  it('opens a screen as an open request when navigate carries open, and reports the outcome', () => {
    const app = defineApp<State>({
      state: { hr: 60 },
      screens: {
        home: () => screen({ title: 'Home', body: [] }),
        details: {
          render: () => screen({ title: 'Details', body: [] }),
          open: raw => (typeof raw.a === 'number' ? { a: raw.a } : undefined),
        },
        closed: () => screen({ title: 'Closed', body: [] }),
      },
    })
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    try {
      track(app).start(makeHost().host)
      send({ type: 'navigate', screenId: 'details', params: { a: 1 }, open: {} })
      send({
        type: 'navigate',
        screenId: 'details',
        params: { a: 1 },
        open: { source: 'devtools' },
      })
      send({ type: 'navigate', screenId: 'details', params: { a: 2 }, open: { detail: { k: 1 } } })
      send({ type: 'navigate', screenId: 'closed', open: {} })
      // Without `open`, navigate pushes as before, closed screen or not.
      send({ type: 'navigate', screenId: 'closed' })
      const navigation = only('navigation')
      expect(navigation.map(event => [event.reason, event.open])).toEqual([
        ['snapshot', undefined],
        ['push', { source: 'devtools', route: 'details', outcome: 'opened' }],
        ['snapshot', { source: 'devtools', route: 'details', outcome: 'unchanged' }],
        ['push', { source: 'devtools', route: 'details', outcome: 'replaced' }],
        ['snapshot', { source: 'devtools', route: 'closed', outcome: 'dropped' }],
        ['push', undefined],
      ])
      expect(navigation[3].stack).toEqual([
        { screenId: 'home', params: {} },
        { screenId: 'details', params: { a: 2 } },
      ])
      expect(warn).toHaveBeenCalledTimes(1)
    } finally {
      warn.mockRestore()
    }
  })

  it('reports an open request a guard refuses or redirects', () => {
    const app = defineApp<State>({
      state: { hr: 60 },
      screens: {
        home: () => screen({ title: 'Home', body: [] }),
        locked: {
          render: () => screen({ title: 'Locked', body: [] }),
          open: true,
          canEnter: () => false,
        },
        moved: {
          render: () => screen({ title: 'Moved', body: [] }),
          open: true,
          canEnter: () => ({ redirect: 'details' }),
        },
        details: () => screen({ title: 'Details', body: [] }),
      },
    })
    track(app).start(makeHost().host)
    expect(app.open({ route: 'locked' })).toBe('refused')
    expect(app.open({ route: 'moved' })).toBe('opened')
    expect(only('navigation').map(event => [event.reason, event.open])).toEqual([
      ['snapshot', undefined],
      ['blocked', { source: 'script', route: 'locked', outcome: 'refused' }],
      ['redirect', { source: 'script', route: 'moved', outcome: 'opened' }],
    ])
    expect(app.currentScreen()).toBe('details')
  })

  it('reports a request offered before the app ran after the greeting', () => {
    const offered = globalThis as { __WEAR_OPEN__?: unknown }
    offered.__WEAR_OPEN__ = { v: 1, source: 'notification', route: 'details' }
    const app = defineApp<State>({
      state: { hr: 60 },
      screens: {
        home: () => screen({ title: 'Home', body: [] }),
        details: { render: () => screen({ title: 'Details', body: [] }), open: true },
      },
    })
    track(app).start(makeHost().host)
    expect(types().slice(0, 2)).toEqual(['hello', 'navigation'])
    expect(only('navigation').map(event => [event.reason, event.open])).toEqual([
      ['snapshot', undefined],
      ['push', { source: 'notification', route: 'details', outcome: 'opened' }],
    ])
  })

  it('answers commands from tools', async () => {
    const { host, last } = makeHost()
    const app = makeApp()
    track(app).start(host)
    const tap = (last().screen.body[2] as { onTap: string }).onTap

    send({ type: 'setState', partial: { hr: 120 } })
    await flush()
    expect((last().screen.body[0] as { value: string }).value).toBe('120')

    send({ type: 'dispatchAction', handlerId: tap, renderId: last().renderId })
    expect(app.currentScreen()).toBe('details')

    send({ type: 'back' })
    expect(app.currentScreen()).toBe('home')

    send({ type: 'navigate', screenId: 'details', params: { a: 1 } })
    expect(app.currentScreen()).toBe('details')
    expect(only('navigation').pop()?.stack[1]).toEqual({ screenId: 'details', params: { a: 1 } })
    await flush()

    const before = host && last().renderId
    send({ type: 'setTheme', theme: { accent: '#ff0000' } })
    await flush()
    expect(last().renderId).toBeGreaterThan(before as number)
    expect(last().theme?.accent).toBe('#ff0000')
  })

  it('patches a named store and reports its changes', async () => {
    const vitals = createStore({ name: 'vitals-dt', state: { hr: 60 } })
    const app = defineApp<State>({
      state: { hr: 0 },
      screens: { home: () => screen({ title: vitals.select(s => String(s.hr)), body: [] }) },
    })
    const { host, last } = makeHost()
    track(app).start(host)

    send({ type: 'patchStore', store: 'vitals-dt', partial: { hr: 77 } })
    await flush()

    expect(last().screen.title).toBe('77')
    // The store is announced at start with its state, then reports the patch.
    expect(only('state').filter(e => e.scope === 'store' && e.store === 'vitals-dt')).toEqual([
      expect.objectContaining({ store: 'vitals-dt', changedKeys: ['hr'], state: { hr: 60 } }),
      expect.objectContaining({ store: 'vitals-dt', changedKeys: ['hr'], state: { hr: 77 } }),
    ])
  })

  it('answers requestSnapshot with the current picture', async () => {
    const named = createStore({ name: 'snap-store', state: { n: 1 } })
    expect(named.getState().n).toBe(1)
    const { host } = makeHost()
    const app = makeApp()
    track(app).start(host)
    app.navigate('details')
    await flush()
    events.length = 0

    send({ type: 'requestSnapshot' })

    expect(types().slice(0, 3)).toEqual(['hello', 'navigation', 'state'])
    expect(only('navigation')[0]).toMatchObject({ reason: 'snapshot' })
    expect(only('state').some(e => e.scope === 'store' && e.store === 'snap-store')).toBe(true)
    expect(types().pop()).toBe('render')
    expect(only('render')[0].screenId).toBe('details')
  })

  it('removes its command handlers on stop', () => {
    const { host } = makeHost()
    const app = makeApp()
    track(app).start(host)
    app.stop()
    events.length = 0

    send({ type: 'navigate', screenId: 'details' })
    send({ type: 'setState', partial: { hr: 1 } })

    expect(app.currentScreen()).toBe('home')
    expect(events).toEqual([])
  })

  it('emits nothing and attaches nothing when the flag is off', () => {
    unsubscribe()
    delete g.__WEAR_DEV__
    delete g.__WEAR_DEVTOOLS__
    const { host, act, last } = makeHost()
    const app = makeApp()
    track(app).start(host)
    act({ handlerId: (last().screen.body[2] as { onTap: string }).onTap })
    app.back()

    expect(events).toEqual([])
    expect(g.__WEAR_DEVTOOLS__).toBeUndefined()
  })
})

describe('injected host', () => {
  const g = globalThis as { __WEAR_HOST__?: unknown; WearWatchosBridge?: unknown }
  afterEach(() => {
    delete g.__WEAR_HOST__
    delete g.WearWatchosBridge
  })

  it('renders into a host a page injected and dispatches its actions', () => {
    const { host, payloads, act, last } = makeHost()
    g.__WEAR_HOST__ = host
    const app = makeApp()
    app.start()
    expect(payloads).toHaveLength(1)
    act({
      handlerId: (last().screen.body[2] as { onTap: string }).onTap,
      renderId: last().renderId,
    })
    expect(payloads.length).toBeGreaterThan(1)
    app.stop()
  })

  it('ignores a malformed global and falls back to the console host', () => {
    g.__WEAR_HOST__ = { render: 'nope', onAction: () => () => undefined }
    setPlatform('dev')
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined)
    const app = makeApp()
    app.start()
    expect(log).toHaveBeenCalledTimes(1)
    app.stop()
    log.mockRestore()
  })

  it('prefers an explicit argument', () => {
    const injected = makeHost()
    const explicit = makeHost()
    g.__WEAR_HOST__ = injected.host
    const app = makeApp()
    app.start(explicit.host)
    expect(explicit.payloads).toHaveLength(1)
    expect(injected.payloads).toHaveLength(0)
    app.stop()
  })

  it('never reads the global on a watch', () => {
    const injected = makeHost()
    g.__WEAR_HOST__ = injected.host
    g.WearWatchosBridge = fakeHost(() => undefined)
    setPlatform('watchos')
    const app = makeApp()
    app.start()
    expect(injected.payloads).toHaveLength(0)
    app.stop()
  })
})

describe('failures on the render, hook and handler paths', () => {
  const collect = () => {
    const reported: [string, string][] = []
    setErrorReporter((error, context) =>
      reported.push([error instanceof Error ? error.message : String(error), context]),
    )
    return reported
  }

  it('re-renders the screen when a store subscriber registered before start throws', async () => {
    collect()
    const store = createStore({ state: { v: 1 } })
    store.whenever(
      s => s.v,
      () => {
        throw new Error('effect failed')
      },
    )
    const app = defineApp<State>({
      state: { hr: 1 },
      screens: { home: () => screen({ title: `v ${store.select(s => s.v)}`, body: [] }) },
    })
    const { host, last } = makeHost()
    app.start(host)
    expect(() => store.setState({ v: 2 })).toThrow('effect failed')
    await flush()
    expect(last().screen.title).toBe('v 2')
    app.stop()
  })

  it('reports a render the shell rejects', async () => {
    const g = globalThis as { WearWatchosBridge?: unknown } & BridgeGlobals
    const reported = collect()
    resetBridge()
    g.WearWatchosBridge = fakeHost(request => {
      if (request.method === 'render') {
        setTimeout(() => fail(request.callbackId, 'INVALID_ARGUMENT', 'bad tree'))
      }
    })
    setPlatform('watchos')
    const app = makeApp()
    try {
      app.start()
      await flush()
      await flush()
      expect(reported).toEqual([['bad tree', 'drawing render 1']])
    } finally {
      app.stop()
      resetBridge()
      delete g.WearWatchosBridge
    }
  })

  it('reports a handler whose promise rejects, with the screen id', async () => {
    const reported = collect()
    const app = defineApp<State>({
      state: { hr: 1 },
      screens: {
        home: () =>
          screen({
            title: 'Home',
            body: [
              button({
                label: 'Later',
                onTap: async () => {
                  await Promise.resolve()
                  throw new Error('later')
                },
              }),
            ],
          }),
      },
    })
    const { host, act, last } = makeHost()
    app.start(host)
    act({ handlerId: 'h1', renderId: last().renderId })
    await flush()
    expect(reported).toEqual([['later', 'handler on screen "home"']])
  })

  it('reports async onEnter and onLeave rejections with the screen id', async () => {
    const reported = collect()
    const app = defineApp<State>({
      state: { hr: 1 },
      screens: {
        home: ({ navigate }) =>
          screen({ title: 'Home', body: [button({ label: 'Go', onTap: () => navigate('a') })] }),
        a: {
          render: () => screen({ title: 'A', body: [] }),
          onEnter: async () => {
            throw new Error('enter failed')
          },
          onLeave: async () => {
            throw new Error('leave failed')
          },
        },
      },
    })
    const { host } = makeHost()
    app.start(host)
    app.navigate('a')
    app.back()
    await flush()
    expect(reported).toEqual([
      ['enter failed', 'onEnter of screen "a"'],
      ['leave failed', 'onLeave of screen "a"'],
    ])
  })

  it('pops the screen and draws the one below when onLeave throws on back', () => {
    const reported = collect()
    const app = defineApp<State>({
      state: { hr: 1 },
      screens: {
        home: ({ navigate }) =>
          screen({ title: 'Home', body: [button({ label: 'Go', onTap: () => navigate('a') })] }),
        a: {
          render: () => screen({ title: 'A', body: [] }),
          onLeave: () => {
            throw new Error('leave failed')
          },
        },
      },
    })
    const { host, act, last } = makeHost()
    app.start(host)
    app.navigate('a')
    expect(() => act({ handlerId: BACK_ACTION })).not.toThrow()
    expect(app.currentScreen()).toBe('home')
    expect(last().screen.title).toBe('Home')
    expect(reported).toEqual([['leave failed', 'onLeave of screen "a"']])
  })

  it('runs home onEnter and reports when the first render has two primary actions', () => {
    const reported = collect()
    const entered = vi.fn()
    const go = button({ label: 'Go', onTap: () => undefined, primaryAction: true })
    const app = defineApp<State>({
      state: { hr: 1 },
      screens: {
        home: { render: () => screen({ title: 'Run', body: [go, go] }), onEnter: entered },
      },
    })
    const { host, payloads } = makeHost()
    expect(() => app.start(host)).not.toThrow()
    expect(entered).toHaveBeenCalledTimes(1)
    expect(payloads).toHaveLength(0)
    expect(reported).toEqual([
      [
        'screen "Run" has 2 buttons with primaryAction; a screen has at most one',
        'render of screen "home"',
      ],
    ])
  })

  it('blocks the navigation and reports when a guard throws', () => {
    const reported = collect()
    const app = defineApp<State>({
      state: { hr: 1 },
      screens: {
        home: () => screen({ title: 'Home', body: [] }),
        a: {
          render: () => screen({ title: 'A', body: [] }),
          canEnter: () => {
            throw new Error('guard failed')
          },
        },
      },
    })
    const { host } = makeHost()
    app.start(host)
    expect(() => app.navigate('a')).not.toThrow()
    expect(app.currentScreen()).toBe('home')
    expect(reported).toEqual([['guard failed', 'canEnter of screen "a"']])
  })

  it('blocks the navigation and reports when a guard returns a promise', async () => {
    const reported = collect()
    const app = defineApp<State>({
      state: { hr: 1 },
      screens: {
        home: () => screen({ title: 'Home', body: [] }),
        a: {
          render: () => screen({ title: 'A', body: [] }),
          canEnter: (async () => {
            throw new Error('async guard failed')
          }) as unknown as () => boolean,
        },
      },
    })
    const { host, payloads } = makeHost()
    app.start(host)
    expect(() => app.navigate('a')).not.toThrow()
    expect(app.currentScreen()).toBe('home')
    expect(payloads).toHaveLength(1)
    await flush()
    expect(reported).toEqual([
      ['a guard returned a promise; canEnter decides synchronously', 'canEnter of screen "a"'],
      ['async guard failed', 'canEnter of screen "a"'],
    ])
  })
})

describe('state updates', () => {
  it('takes an updater function, and getState reads the current state after an await', async () => {
    const seen: number[] = []
    let ctxGetState: (() => Readonly<{ n: number }>) | undefined
    const app = defineApp<{ n: number }>({
      state: { n: 1 },
      screens: {
        home: ctx => {
          ctxGetState = ctx.getState
          return screen({
            title: String(ctx.state.n),
            body: [
              button({
                label: 'Twice',
                onTap: async () => {
                  ctx.set(state => ({ n: state.n + 1 }))
                  await Promise.resolve()
                  ctx.set(state => ({ n: state.n + 1 }))
                  seen.push(ctx.state.n, ctx.getState().n)
                },
              }),
            ],
          })
        },
      },
    })
    const { host, act, last } = makeHost()
    app.start(host)
    act({ handlerId: last().screen.body[0].onTap as string, renderId: last().renderId })
    await Promise.resolve()
    await Promise.resolve()
    expect(seen).toEqual([1, 3])
    expect(app.getState()).toEqual({ n: 3 })
    expect(ctxGetState?.().n).toBe(3)
    app.setState(state => ({ n: state.n * 10 }))
    expect(app.getState().n).toBe(30)
    await flush()
    expect(last().screen.title).toBe('30')
    app.stop()
  })

  it('navigates from the app object like a screen does', async () => {
    const app = makeApp()
    const { host, last } = makeHost()
    app.start(host)
    app.navigate('details')
    expect(app.currentScreen()).toBe('details')
    await flush()
    expect(last().screen.title).toBe('Details')
    app.stop()
  })
})

describe('open requests through the bridge', () => {
  const g = globalThis as { __WEAR_OPEN__?: unknown; __WEAR_RESTORE__?: unknown }
  const openApp = () =>
    defineApp<State>({
      state: { hr: 60 },
      restore: true,
      screens: {
        home: () => screen({ title: 'Home', body: [] }),
        details: {
          render: ({ params }) => screen({ title: `Details ${String(params.id)}`, body: [] }),
          open: raw => (typeof raw.id === 'string' ? { id: raw.id } : undefined),
        },
      },
    })
  let reported: string[]

  beforeEach(() => {
    reported = []
    setErrorReporter((error, context) => reported.push(`${context}: ${String(error)}`))
    resetBridge()
  })
  afterEach(() => {
    removeFakeHosts()
    resetBridge()
    delete g.__WEAR_OPEN__
    delete g.__WEAR_RESTORE__
  })

  it('asks the shell for a held request once the first render is sent, and reads NOT_IMPLEMENTED as none', async () => {
    const requests = installFakeHost('watchos', request => {
      if (request.method === 'takeOpen') {
        setTimeout(() =>
          fail(request.callbackId, 'NOT_IMPLEMENTED', 'Ui.takeOpen is not supported'),
        )
      } else {
        setTimeout(() => answer(request.callbackId))
      }
    })
    const app = openApp()
    app.start()
    expect(requests.map(request => `${request.plugin}.${request.method}`)).toEqual([
      'Ui.render',
      'Ui.takeOpen',
    ])
    expect(requests[1].args).toEqual({})
    await flush()
    await flush()
    expect(app.currentScreen()).toBe('home')
    expect(reported).toEqual([])
    app.stop()
  })

  it('opens the request the shell hands over after the Ui open event, seeding home with scroll drop', async () => {
    const held: string[] = []
    const requests = installFakeHost('wearos', request => {
      if (request.method === 'takeOpen') {
        const next = held.shift()
        setTimeout(() => answerJson(request.callbackId, next))
      } else {
        setTimeout(() => answer(request.callbackId))
      }
    })
    const app = openApp()
    app.start()
    await flush()
    held.push(
      JSON.stringify({ v: 1, source: 'notification', route: 'details', params: { id: 'a' } }),
    )
    emit('Ui', 'open', {})
    await flush()
    await flush()
    expect(app.currentScreen()).toBe('details')
    const seed = requests.find(request => request.method === 'seedLevels')
    expect(seed?.args).toMatchObject({ scroll: 'drop' })
    expect((seed?.args as { levels: { screen: { title: string } }[] }).levels).toHaveLength(1)
    expect(requests.filter(request => request.method === 'takeOpen')).toHaveLength(2)
    app.stop()
  })

  it('sends seedLevels without scroll for a plain restore', () => {
    const requests = installFakeHost('watchos')
    g.__WEAR_RESTORE__ = {
      v: 1,
      state: { hr: 70 },
      stack: [
        { screenId: 'home', params: {} },
        { screenId: 'details', params: { id: 'b' } },
      ],
    }
    const app = openApp()
    app.start()
    const seed = requests.find(request => request.method === 'seedLevels')
    expect(Object.keys(seed?.args as object)).toEqual(['levels'])
    app.stop()
  })
})

describe('restore with and without an open request', () => {
  const g = globalThis as { __WEAR_OPEN__?: unknown; __WEAR_RESTORE__?: unknown }
  const saved = {
    v: 1,
    state: { hr: 99, selected: 'run' },
    stack: [
      { screenId: 'home', params: {} },
      { screenId: 'details', params: {} },
    ],
  }
  const restoring = () =>
    defineApp<State>({
      state: { hr: 60 },
      restore: true,
      screens: {
        home: () => screen({ title: 'Home', body: [] }),
        details: ({ state }) => screen({ title: `Details ${state.hr}`, body: [] }),
        summary: {
          render: ({ state }) => screen({ title: `Summary ${state.hr}`, body: [] }),
          open: true,
        },
      },
    })
  afterEach(() => {
    delete g.__WEAR_OPEN__
    delete g.__WEAR_RESTORE__
  })

  it('returns to the saved stack without a request', () => {
    const { host, payloads } = makeHost()
    g.__WEAR_RESTORE__ = saved
    const app = restoring()
    app.start(host)
    expect(payloads.map(payload => payload.screen.title)).toEqual(['Details 99'])
    expect(app.currentScreen()).toBe('details')
    app.stop()
  })

  it('opens the request over the saved stack, with the saved state', async () => {
    const { host, payloads, act, last } = makeHost()
    g.__WEAR_RESTORE__ = saved
    g.__WEAR_OPEN__ = JSON.stringify({ v: 1, source: 'surface', route: 'summary' })
    const app = restoring()
    app.start(host)
    expect(payloads.map(payload => payload.screen.title)).toEqual(['Summary 99'])
    expect(payloads[0].depth).toBe(1)
    act({ handlerId: BACK_ACTION })
    await flush()
    expect(last().screen.title).toBe('Home')
    // The restored state, by the keys of the initial state.
    expect(app.getState()).toEqual({ hr: 99 })
    app.stop()
  })

  it('opens the request on a plain start when the app does not restore', () => {
    const { host, payloads } = makeHost()
    g.__WEAR_RESTORE__ = saved
    g.__WEAR_OPEN__ = JSON.stringify({ v: 1, source: 'surface', route: 'summary' })
    const app = defineApp<State>({
      state: { hr: 60 },
      screens: {
        home: () => screen({ title: 'Home', body: [] }),
        summary: {
          render: ({ state }) => screen({ title: `Summary ${state.hr}`, body: [] }),
          open: true,
        },
      },
    })
    app.start(host)
    expect(payloads.map(payload => payload.screen.title)).toEqual(['Summary 60'])
    expect(g.__WEAR_RESTORE__).toBeUndefined()
    app.stop()
  })
})
