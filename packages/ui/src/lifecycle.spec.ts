import { resetPlatform, setErrorReporter } from '@wearjs/core'
import { button, screen, text } from './builders'
import {
  defineApp,
  type AppContext,
  type AppPhase,
  type DisplayDetails,
  type DisplayEvent,
  type UiHost,
} from './app'
import { MAX_SNAPSHOT_BYTES } from './snapshot'
import type { ActionPayload, RenderPayload } from './schema/nodes'

interface Saved {
  snapshot: string
  maxAgeSeconds: number
}

const makeHost = (
  options: { lifecycle?: boolean; save?: boolean; seed?: boolean; display?: boolean } = {},
) => {
  const { lifecycle = true, save = true, seed = true, display = true } = options
  const events: string[] = []
  const payloads: RenderPayload[] = []
  const saved: Saved[] = []
  const seeded: RenderPayload[][] = []
  let phaseListener: ((phase: AppPhase) => void) | undefined
  let displayListener: ((display: DisplayEvent) => void) | undefined
  let actionListener: ((action: ActionPayload) => void) | undefined
  const host: UiHost = {
    render: payload => {
      events.push(`render:${payload.screen.title}`)
      payloads.push(payload)
    },
    onAction: listener => {
      actionListener = listener
      return () => undefined
    },
  }
  if (lifecycle) {
    host.onLifecycle = listener => {
      phaseListener = listener
      return () => {
        phaseListener = undefined
      }
    }
  }
  if (display) {
    host.onDisplay = listener => {
      displayListener = listener
      return () => {
        displayListener = undefined
      }
    }
  }
  if (save) {
    host.saveSnapshot = (snapshot, maxAgeSeconds) => {
      events.push('save')
      saved.push({ snapshot, maxAgeSeconds })
    }
  }
  if (seed) {
    host.seedLevels = payloadList => {
      events.push('seed')
      seeded.push(payloadList)
    }
  }
  return {
    host,
    events,
    payloads,
    saved,
    seeded,
    phase: (phase: AppPhase) => phaseListener?.(phase),
    dim: (details: Partial<DisplayDetails> = {}) => {
      displayListener?.({
        state: 'dimmed',
        updates: 'minute',
        burnIn: false,
        lowBit: false,
        ...details,
      })
      phaseListener?.('inactive')
    },
    wake: () => {
      displayListener?.({ state: 'on' })
      phaseListener?.('active')
    },
    display: (event: DisplayEvent) => displayListener?.(event),
    hasDisplayListener: () => displayListener !== undefined,
    act: (action: ActionPayload) => actionListener?.(action),
    hasListener: () => phaseListener !== undefined,
  }
}

interface State {
  count: number
  note?: string
}

const build = (
  extra: Record<string, unknown> = {},
  log: string[] = [],
  detailHooks: Record<string, unknown> = {},
) =>
  defineApp<State>({
    state: { count: 0 },
    screens: {
      home: {
        render: ({ state, navigate }) =>
          screen({
            title: 'Home',
            body: [
              text(`count ${state.count}`),
              button({ label: 'Open', onTap: () => navigate('detail', { id: 'a' }) }),
            ],
          }),
        onEnter: () => void log.push('enter:home'),
      },
      detail: {
        render: ({ params }) => screen({ title: `Detail ${String(params.id)}`, body: [] }),
        onEnter: ({ params }) => void log.push(`enter:detail:${String(params.id)}`),
        canEnter: () => {
          log.push('guard:detail')
        },
        ...detailHooks,
      },
      more: {
        render: () => screen({ title: 'More', body: [] }),
        onEnter: () => void log.push('enter:more'),
      },
    },
    ...extra,
  })

const setRestore = (value: unknown): void => {
  ;(globalThis as { __WEAR_RESTORE__?: unknown }).__WEAR_RESTORE__ = value
}
const restoreGlobal = (): unknown => (globalThis as { __WEAR_RESTORE__?: unknown }).__WEAR_RESTORE__

afterEach(() => {
  resetPlatform()
  setErrorReporter()
  setRestore(undefined)
})

describe('app hooks', () => {
  it('runs onPause when the phase leaves active and onResume when it returns', () => {
    const calls: string[] = []
    const ctrl = makeHost()
    build({
      onPause: (ctx: AppContext<State>) => calls.push(`pause:${ctx.phase}`),
      onResume: (ctx: AppContext<State>) => calls.push(`resume:${ctx.phase}`),
    }).start(ctrl.host)
    ctrl.phase('active')
    ctrl.phase('inactive')
    ctrl.phase('active')
    ctrl.phase('background')
    ctrl.phase('active')
    expect(calls).toEqual(['pause:inactive', 'resume:active', 'pause:background', 'resume:active'])
  })

  it('ignores the first report and moves between inactive and background silently', () => {
    const calls: string[] = []
    const ctrl = makeHost()
    build({
      onPause: () => calls.push('pause'),
      onResume: () => calls.push('resume'),
    }).start(ctrl.host)
    ctrl.phase('inactive')
    ctrl.phase('active')
    expect(calls).toEqual([])
    ctrl.phase('inactive')
    ctrl.phase('background')
    ctrl.phase('inactive')
    ctrl.phase('background')
    expect(calls).toEqual(['pause'])
    ctrl.phase('active')
    expect(calls).toEqual(['pause', 'resume'])
  })

  it('does not run hooks for start()', () => {
    const calls: string[] = []
    const ctrl = makeHost()
    build({ onResume: () => calls.push('resume'), onPause: () => calls.push('pause') }).start(
      ctrl.host,
    )
    ctrl.phase('active')
    expect(calls).toEqual([])
  })

  it('hands the hooks the state, set, navigate and back', () => {
    const ctrl = makeHost()
    const app = build({
      onPause: (ctx: AppContext<State>) => {
        ctx.set({ count: ctx.state.count + 1 })
        ctx.set({ note: 'paused' })
        ctx.navigate('more')
      },
      onResume: (ctx: AppContext<State>) => ctx.back(),
    })
    app.start(ctrl.host)
    ctrl.phase('active')
    ctrl.phase('inactive')
    expect(app.currentScreen()).toBe('more')
    ctrl.phase('active')
    expect(app.currentScreen()).toBe('home')
    expect(ctrl.payloads[ctrl.payloads.length - 1].screen.title).toBe('Home')
  })

  it('reports a throwing hook and keeps the app working', () => {
    const reported: unknown[] = []
    setErrorReporter((error, context) => reported.push([String(error), context]))
    const ctrl = makeHost()
    const app = build({
      onPause: () => {
        throw new Error('boom')
      },
      onResume: () => {
        throw new Error('again')
      },
      restore: true,
    })
    app.start(ctrl.host)
    ctrl.phase('active')
    ctrl.phase('inactive')
    ctrl.phase('active')
    expect(reported).toHaveLength(2)
    expect(JSON.stringify(reported)).toContain('boom')
    expect(JSON.stringify(reported)).toContain('onPause of the app')
    // The snapshot is still saved after a failing hook.
    expect(ctrl.saved).toHaveLength(1)
    app.navigate('more')
    expect(app.currentScreen()).toBe('more')
  })

  it('reports an async hook whose promise rejects', async () => {
    const reported: unknown[] = []
    setErrorReporter((error, context) => reported.push([(error as Error).message, context]))
    const ctrl = makeHost()
    build({
      onPause: async () => {
        throw new Error('pause failed')
      },
      onResume: async () => {
        throw new Error('resume failed')
      },
    }).start(ctrl.host)
    ctrl.phase('active')
    ctrl.phase('inactive')
    ctrl.phase('active')
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(reported).toEqual([
      ['pause failed', 'onPause of the app'],
      ['resume failed', 'onResume of the app'],
    ])
  })

  it('stops listening after stop() and works with a host without lifecycle support', () => {
    const ctrl = makeHost()
    const app = build({ onPause: () => undefined })
    app.start(ctrl.host)
    expect(ctrl.hasListener()).toBe(true)
    app.stop()
    expect(ctrl.hasListener()).toBe(false)

    const plain = makeHost({ lifecycle: false, save: false, seed: false })
    const calls: string[] = []
    build({ onPause: () => calls.push('pause'), restore: true }).start(plain.host)
    expect(plain.payloads).toHaveLength(1)
    expect(calls).toEqual([])
  })
})

describe('saving', () => {
  it('saves after onPause with the state, the stack and the window', () => {
    const ctrl = makeHost()
    const app = build({
      restore: { maxAgeSeconds: 30 },
      onPause: ({ set }: AppContext<State>) => {
        ctrl.events.push('hook')
        set({ note: 'from hook' })
      },
    })
    app.start(ctrl.host)
    app.navigate('detail', { id: 'x' })
    ctrl.phase('active')
    ctrl.phase('inactive')
    const at = ctrl.events.indexOf('hook')
    expect(ctrl.events.indexOf('save')).toBeGreaterThan(at)
    expect(ctrl.saved).toHaveLength(1)
    expect(ctrl.saved[0].maxAgeSeconds).toBe(30)
    expect(JSON.parse(ctrl.saved[0].snapshot)).toEqual({
      v: 1,
      state: { count: 0, note: 'from hook' },
      stack: [
        { screenId: 'home', params: {} },
        { screenId: 'detail', params: { id: 'x' } },
      ],
      maxAgeSeconds: 30,
    })
  })

  it('uses 600 seconds for restore: true and saves once per pause', () => {
    const ctrl = makeHost()
    build({ restore: true }).start(ctrl.host)
    ctrl.phase('active')
    ctrl.phase('inactive')
    ctrl.phase('background')
    expect(ctrl.saved).toHaveLength(1)
    expect(ctrl.saved[0].maxAgeSeconds).toBe(600)
  })

  it('saves nothing without restore', () => {
    const ctrl = makeHost()
    build({ onPause: () => undefined }).start(ctrl.host)
    ctrl.phase('active')
    ctrl.phase('inactive')
    expect(ctrl.saved).toEqual([])
  })

  it('rejects an invalid window', () => {
    expect(() => build({ restore: { maxAgeSeconds: 0 } })).toThrow(
      'restore.maxAgeSeconds must be a positive number',
    )
    expect(() => build({ restore: { maxAgeSeconds: Number.NaN } })).toThrow()
  })

  it('reports state that cannot be serialized once and saves nothing', () => {
    const reported: unknown[] = []
    setErrorReporter((error, context) => reported.push([String(error), context]))
    const ctrl = makeHost()
    const app = build({ restore: true })
    app.start(ctrl.host)
    const cyclic: Record<string, unknown> = {}
    cyclic.self = cyclic
    app.setState({ note: cyclic as never })
    ctrl.phase('active')
    ctrl.phase('inactive')
    ctrl.phase('active')
    ctrl.phase('inactive')
    expect(ctrl.saved).toEqual([])
    expect(reported).toHaveLength(1)
    expect(JSON.stringify(reported)).toContain('saving the app snapshot')
  })

  it('reports an oversized snapshot and saves nothing', () => {
    const reported: unknown[] = []
    setErrorReporter((error, context) => reported.push([String(error), context]))
    const ctrl = makeHost()
    const app = build({ restore: true })
    app.start(ctrl.host)
    app.setState({ note: 'x'.repeat(MAX_SNAPSHOT_BYTES) })
    ctrl.phase('active')
    ctrl.phase('inactive')
    expect(ctrl.saved).toEqual([])
    expect(reported).toHaveLength(1)
  })

  it('counts bytes, not characters, against the limit', () => {
    const ctrl = makeHost()
    const app = build({ restore: true })
    app.start(ctrl.host)
    app.setState({ note: 'é'.repeat(MAX_SNAPSHOT_BYTES / 2 + 100) })
    ctrl.phase('active')
    ctrl.phase('inactive')
    expect(ctrl.saved).toEqual([])
  })

  it('keeps the line separators as JSON.stringify writes them', () => {
    const ctrl = makeHost()
    const app = build({ restore: true })
    app.start(ctrl.host)
    app.setState({ note: 'a b c' })
    ctrl.phase('active')
    ctrl.phase('inactive')
    const text = ctrl.saved[0].snapshot
    expect(text).toContain(' ')
    expect(text).toContain(' ')
    expect(JSON.parse(text).state.note).toBe('a b c')
  })
})

describe('restoring', () => {
  const snapshot = (overrides: Record<string, unknown> = {}) => ({
    v: 1,
    state: { count: 7, note: 'kept', extra: 'dropped' },
    stack: [
      { screenId: 'home', params: {} },
      { screenId: 'detail', params: { id: 'a' } },
      { screenId: 'more', params: {} },
    ],
    maxAgeSeconds: 600,
    ...overrides,
  })

  it('returns to the saved stack, params and state, drawing the restored screen first', async () => {
    // Outside an action a render runs in a promise job.
    const flush = () => new Promise(resolve => setTimeout(resolve, 0))
    const log: string[] = []
    const ctrl = makeHost()
    const app = build({ restore: true }, log)
    setRestore(snapshot())
    app.start(ctrl.host)
    expect(ctrl.payloads[0].screen.title).toBe('More')
    expect(ctrl.payloads[0].depth).toBe(2)
    expect(ctrl.payloads[0].canGoBack).toBe(true)
    expect(app.currentScreen()).toBe('more')
    // Only the keys the initial state has; the others are not carried over.
    app.back()
    await flush()
    expect(ctrl.payloads[ctrl.payloads.length - 1].screen.title).toBe('Detail a')
    app.back()
    await flush()
    const home = ctrl.payloads[ctrl.payloads.length - 1]
    expect(JSON.stringify(home)).toContain('count 7')
    expect(restoreGlobal()).toBeUndefined()
  })

  it('merges state by the initial keys', () => {
    const ctrl = makeHost()
    const app = build({ restore: true })
    setRestore(snapshot({ state: { count: 3, other: 1 } }))
    app.start(ctrl.host)
    app.setState({})
    // `note` is not in the initial state, so it is neither restored nor invented.
    expect(JSON.stringify(ctrl.payloads[0])).toBeDefined()
    const probe: Record<string, unknown>[] = []
    build({
      restore: true,
      onPause: (ctx: AppContext<State>) => probe.push({ ...ctx.state }),
    })
    const second = makeHost()
    const other = build({
      restore: true,
      onPause: (ctx: AppContext<State>) => probe.push({ ...ctx.state }),
    })
    setRestore(snapshot({ state: { count: 3, other: 1 } }))
    other.start(second.host)
    second.phase('active')
    second.phase('inactive')
    expect(probe).toEqual([{ count: 3 }])
  })

  it('seeds the screens below the top before the first render, without handlers', () => {
    const ctrl = makeHost()
    setRestore(snapshot())
    build({ restore: true }).start(ctrl.host)
    expect(ctrl.events.slice(0, 2)).toEqual(['seed', 'render:More'])
    expect(ctrl.seeded[0].map(payload => [payload.screen.title, payload.depth])).toEqual([
      ['Home', 0],
      ['Detail a', 1],
    ])
    expect(ctrl.seeded[0].map(payload => payload.canGoBack)).toEqual([false, true])
  })

  it('runs the guards again, then onEnter for each frame from the bottom, with its own params', () => {
    const log: string[] = []
    const ctrl = makeHost()
    setRestore(snapshot())
    build({ restore: true }, log).start(ctrl.host)
    expect(log).toEqual(['guard:detail', 'enter:home', 'enter:detail:a', 'enter:more'])
  })

  it.each([
    ['refuses', () => false],
    ['redirects', () => ({ redirect: 'more' })],
    [
      'throws',
      () => {
        throw new Error('guard failed')
      },
    ],
    ['returns a promise', async () => true],
  ])('ends the restored stack below a screen whose guard %s', (name, canEnter) => {
    const reported: unknown[] = []
    setErrorReporter((error, context) => reported.push([(error as Error).message, context]))
    const log: string[] = []
    const ctrl = makeHost()
    const app = build({ restore: true }, log, { canEnter })
    setRestore(snapshot())
    app.start(ctrl.host)
    expect(app.currentScreen()).toBe('home')
    expect(ctrl.payloads[0].screen.title).toBe('Home')
    expect(ctrl.payloads[0].depth).toBe(0)
    expect(ctrl.seeded).toEqual([])
    expect(log).toEqual(['enter:home'])
    // The restored state is kept.
    expect(JSON.stringify(ctrl.payloads[0])).toContain('count 7')
    const expected: Record<string, unknown[]> = {
      throws: [['guard failed', 'canEnter of screen "detail"']],
      'returns a promise': [
        [
          'a guard returned a promise; canEnter decides synchronously',
          'canEnter of screen "detail"',
        ],
      ],
    }
    expect(reported).toEqual(expected[name] ?? [])
  })

  it('runs each restored onEnter even when one throws', () => {
    const reported: unknown[] = []
    setErrorReporter((error, context) => reported.push([(error as Error).message, context]))
    const log: string[] = []
    const ctrl = makeHost()
    const app = build({ restore: true }, log, {
      onEnter: () => {
        throw new Error('enter failed')
      },
    })
    setRestore(snapshot())
    app.start(ctrl.host)
    expect(log).toEqual(['guard:detail', 'enter:home', 'enter:more'])
    expect(reported).toEqual([['enter failed', 'onEnter of screen "detail"']])
  })

  it('starts normally for a snapshot that names a missing screen', () => {
    const log: string[] = []
    const ctrl = makeHost()
    setRestore(snapshot({ stack: [{ screenId: 'home' }, { screenId: 'gone' }] }))
    build({ restore: true }, log).start(ctrl.host)
    expect(ctrl.payloads[0].screen.title).toBe('Home')
    expect(ctrl.payloads[0].depth).toBe(0)
    expect(log).toEqual(['enter:home'])
    expect(JSON.stringify(ctrl.payloads[0])).toContain('count 0')
  })

  it.each([
    ['a wrong version', { v: 2 }],
    ['no version', { v: undefined }],
    ['an empty stack', { stack: [] }],
    ['a stack that does not start at home', { stack: [{ screenId: 'more', params: {} }] }],
    ['a name from the prototype', { stack: [{ screenId: 'home' }, { screenId: 'constructor' }] }],
    ['params that are not an object', { stack: [{ screenId: 'home', params: 3 }] }],
    ['state that is not an object', { state: 5 }],
  ])('drops a snapshot with %s', (_name, overrides) => {
    const ctrl = makeHost()
    setRestore(snapshot(overrides))
    build({ restore: true }).start(ctrl.host)
    expect(ctrl.payloads[0].screen.title).toBe('Home')
    expect(JSON.stringify(ctrl.payloads[0])).toContain('count 0')
    expect(restoreGlobal()).toBeUndefined()
  })

  it('ignores and clears the snapshot when restore is off', () => {
    const ctrl = makeHost()
    setRestore(snapshot())
    build().start(ctrl.host)
    expect(ctrl.payloads[0].screen.title).toBe('Home')
    expect(restoreGlobal()).toBeUndefined()
  })

  it('restores on a host that cannot seed or save', () => {
    const ctrl = makeHost({ lifecycle: false, save: false, seed: false })
    setRestore(snapshot())
    build({ restore: true }).start(ctrl.host)
    expect(ctrl.payloads[0].screen.title).toBe('More')
  })

  it('does not run onResume for the phase report that follows a restored launch', () => {
    const calls: string[] = []
    const ctrl = makeHost()
    setRestore(snapshot())
    build({ restore: true, onResume: () => calls.push('resume') }).start(ctrl.host)
    ctrl.phase('inactive')
    ctrl.phase('active')
    expect(calls).toEqual([])
  })
})

describe('dimming', () => {
  const hooks = (calls: string[]) => ({
    onDim: (ctx: AppContext<State>, details: DisplayDetails) =>
      calls.push(`dim:${ctx.phase}:${details.updates}:${details.burnIn}:${details.lowBit}`),
    onWake: (ctx: AppContext<State>) => calls.push(`wake:${ctx.phase}`),
    onPause: (ctx: AppContext<State>) => calls.push(`pause:${ctx.phase}`),
    onResume: (ctx: AppContext<State>) => calls.push(`resume:${ctx.phase}`),
  })

  it('runs onDim before onPause and onWake before onResume', () => {
    const calls: string[] = []
    const ctrl = makeHost()
    build(hooks(calls)).start(ctrl.host)
    ctrl.phase('active')
    ctrl.dim({ updates: 'second', burnIn: true })
    ctrl.wake()
    expect(calls).toEqual([
      'dim:active:second:true:false',
      'pause:inactive',
      'wake:active',
      'resume:active',
    ])
  })

  it('runs onDim when the platform reports background while dimmed (a watchOS workout)', () => {
    const calls: string[] = []
    const ctrl = makeHost()
    build(hooks(calls)).start(ctrl.host)
    ctrl.phase('active')
    ctrl.display({ state: 'dimmed', updates: 'second', burnIn: false, lowBit: false })
    ctrl.phase('background')
    ctrl.wake()
    expect(calls).toEqual([
      'dim:active:second:false:false',
      'pause:background',
      'wake:active',
      'resume:active',
    ])
  })

  it('runs onDim again when the details change while dimmed, and not for the same details', () => {
    const calls: string[] = []
    const ctrl = makeHost()
    build(hooks(calls)).start(ctrl.host)
    ctrl.phase('active')
    ctrl.dim()
    ctrl.dim({ updates: 'second' })
    ctrl.phase('background')
    ctrl.dim({ updates: 'second' })
    ctrl.wake()
    expect(calls).toEqual([
      'dim:active:minute:false:false',
      'pause:inactive',
      'dim:inactive:second:false:false',
      'wake:active',
      'resume:active',
    ])
  })

  it('runs onDim after onPause when the phase comes first, with a snapshot of the state before it', () => {
    const calls: string[] = []
    const ctrl = makeHost()
    const app = build({
      restore: true,
      ...hooks(calls),
      onDim: ({ set, phase }: AppContext<State>, details: DisplayDetails) => {
        calls.push(`dim:${phase}:${details.updates}`)
        set({ count: 7 })
      },
    })
    app.start(ctrl.host)
    ctrl.phase('active')
    ctrl.phase('inactive')
    ctrl.dim()
    expect(calls).toEqual(['pause:inactive', 'dim:inactive:minute'])
    // The snapshot is the one onPause saved: not dimmed, without what onDim set,
    // so a relaunch from it has nothing to undo and runs no onWake.
    expect(ctrl.saved).toHaveLength(1)
    const saved = JSON.parse(ctrl.saved[0].snapshot) as { dimmed?: boolean; state: State }
    expect(saved.dimmed).toBeUndefined()
    expect(saved.state.count).toBe(0)
    app.stop()

    const woken: string[] = []
    const next = makeHost()
    setRestore(saved)
    build({ restore: true, onWake: () => woken.push('wake') }).start(next.host)
    next.phase('active')
    expect(woken).toEqual([])
  })

  it('runs each hook once per change, and wakes on active without a display report', () => {
    const calls: string[] = []
    const ctrl = makeHost()
    build(hooks(calls)).start(ctrl.host)
    ctrl.phase('active')
    ctrl.dim()
    ctrl.dim()
    ctrl.display({ state: 'on' })
    ctrl.display({ state: 'on' })
    ctrl.dim()
    ctrl.phase('active')
    expect(calls).toEqual([
      'dim:active:minute:false:false',
      'pause:inactive',
      'wake:active',
      'dim:inactive:minute:false:false',
      'wake:active',
      'resume:active',
    ])
  })

  it('wakes before the first phase report when the app starts dimmed and the screen comes on', () => {
    const calls: string[] = []
    const ctrl = makeHost()
    build(hooks(calls)).start(ctrl.host)
    ctrl.display({ state: 'dimmed', updates: 'minute', burnIn: false, lowBit: false })
    ctrl.phase('inactive')
    ctrl.phase('active')
    expect(calls).toEqual(['dim:active:minute:false:false', 'wake:active'])
  })

  it('draws the render that onDim makes', async () => {
    const flush = () => new Promise(resolve => setTimeout(resolve, 0))
    const ctrl = makeHost()
    build({
      onDim: ({ set }: AppContext<State>) => set({ count: 1 }),
      onWake: ({ set }: AppContext<State>) => set({ count: 0 }),
    }).start(ctrl.host)
    ctrl.phase('active')
    ctrl.dim()
    await flush()
    expect(ctrl.payloads).toHaveLength(2)
    ctrl.wake()
    await flush()
    expect(ctrl.payloads).toHaveLength(3)
  })

  it('reports a hook that throws and goes on', () => {
    const reported: unknown[] = []
    setErrorReporter((error, context) => reported.push(context))
    const calls: string[] = []
    const ctrl = makeHost()
    build({
      onDim: () => {
        throw new Error('dim failed')
      },
      onWake: () => {
        throw new Error('wake failed')
      },
      onPause: () => calls.push('pause'),
      onResume: () => calls.push('resume'),
    }).start(ctrl.host)
    ctrl.phase('active')
    ctrl.dim()
    ctrl.wake()
    expect(reported).toEqual(['onDim of the app', 'onWake of the app'])
    expect(calls).toEqual(['pause', 'resume'])
  })

  it('marks a snapshot saved while dimmed, and wakes the restored app once the screen is on', () => {
    const ctrl = makeHost()
    const app = build({
      restore: true,
      onDim: ({ set }: AppContext<State>) => set({ count: 5 }),
    })
    app.start(ctrl.host)
    ctrl.phase('active')
    ctrl.dim()
    expect(ctrl.saved).toHaveLength(1)
    const saved = JSON.parse(ctrl.saved[0].snapshot) as { dimmed?: boolean; state: State }
    expect(saved.dimmed).toBe(true)
    expect(saved.state.count).toBe(5)
    app.stop()

    const calls: string[] = []
    const next = makeHost()
    setRestore(saved)
    build({
      restore: true,
      onWake: ({ state, set }: AppContext<State>) => {
        calls.push(`wake:${state.count}`)
        set({ count: 0 })
      },
    }).start(next.host)
    next.phase('inactive')
    expect(calls).toEqual([])
    next.phase('active')
    expect(calls).toEqual(['wake:5'])
  })

  it('does not wake a restored app that dims again first', () => {
    const calls: string[] = []
    const ctrl = makeHost()
    setRestore({
      v: 1,
      state: { count: 1 },
      stack: [{ screenId: 'home', params: {} }],
      maxAgeSeconds: 600,
      dimmed: true,
    })
    build({ restore: true, ...hooks(calls) }).start(ctrl.host)
    ctrl.display({ state: 'dimmed', updates: 'minute', burnIn: false, lowBit: false })
    ctrl.phase('inactive')
    expect(calls).toEqual([])
    ctrl.wake()
    expect(calls).toEqual(['wake:active'])
  })

  it('stops listening after stop(), and a host without display reports never dims', () => {
    const ctrl = makeHost()
    const app = build({ onDim: () => undefined })
    app.start(ctrl.host)
    expect(ctrl.hasDisplayListener()).toBe(true)
    app.stop()
    expect(ctrl.hasDisplayListener()).toBe(false)

    const calls: string[] = []
    const plain = makeHost({ display: false })
    build(hooks(calls)).start(plain.host)
    plain.phase('active')
    plain.phase('inactive')
    plain.phase('active')
    expect(calls).toEqual(['pause:inactive', 'resume:active'])
  })
})
