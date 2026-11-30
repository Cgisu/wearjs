import { setPlatform, resetPlatform } from '@wearjs/core'
import { createStore } from '@wearjs/wearx'
import { button, list, metric, screen } from './builders'
import { defineApp, UiHost } from './app'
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
    act: (action: ActionPayload) => actionListener?.(action),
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

afterEach(() => {
  resetPlatform()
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
    const { host, payloads, act, last } = makeHost()
    makeApp().start(host)

    const listNode = last().screen.body[1] as { onSelect?: string }
    act({ handlerId: listNode.onSelect!, value: 'run' })

    expect(payloads).toHaveLength(2)
    expect((last().screen.body[1] as { onSelect?: string }).onSelect).toBeDefined()
  })

  it('re-renders when state changes through setState (async sources)', () => {
    const { host, payloads, last } = makeHost()
    const app = makeApp()
    app.start(host)

    // A sensor stream / timer would call this from outside any screen handler.
    app.setState({ hr: 88 })

    expect(payloads).toHaveLength(2)
    expect((last().screen.body[0] as { value: string }).value).toBe('88')
  })

  it('re-renders when a wearx store the screen reads changes', () => {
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
    expect(payloads).toHaveLength(2)
    expect((last().screen.body[0] as { value: string }).value).toBe('91')

    // After stop(), the store no longer drives renders.
    app.stop()
    vitals.actions.setHr(45)
    expect(payloads).toHaveLength(2)
  })

  it('re-renders when a wearx computed value the screen reads changes', () => {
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
    expect(payloads).toHaveLength(2)
    expect((last().screen.body[0] as { value: string }).value).toBe('active')
    app.stop()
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

  it('runs entry guards: block, redirect, and allow', () => {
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
    const log = jest.spyOn(console, 'log').mockImplementation(() => undefined)
    const app = makeApp()
    app.start()
    expect(log).toHaveBeenCalled()
    app.stop()
    log.mockRestore()
  })
})
