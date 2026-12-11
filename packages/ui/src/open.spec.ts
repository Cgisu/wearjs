import {
  resetDevOpen,
  resetPlatform,
  setErrorReporter,
  submitDevOpen,
  takeDevOpen,
} from '@wearjs/core'
import { button, screen, text } from './builders'
import { defineApp, type AppPhase, type DisplayEvent, type UiHost } from './app'
import {
  checkOpenRequest,
  droppedLine,
  MAX_OPEN_DETAIL_BYTES,
  MAX_OPEN_PARAMS_BYTES,
  sortedJson,
  type OpenRequest,
} from './open'
import type { ActionPayload, RenderPayload } from './schema/nodes'

// Outside an action a render runs in a promise job; a pulled request too.
const flush = () => new Promise(resolve => setTimeout(resolve, 0))

const makeHost = (options: { takeOpen?: boolean } = {}) => {
  const events: string[] = []
  const payloads: RenderPayload[] = []
  const seeded: { titles: string[]; scroll?: string }[] = []
  // What the shell holds for Ui.takeOpen.
  let held: unknown
  let takes = 0
  let openListener: (() => void) | undefined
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
    onLifecycle: listener => {
      phaseListener = listener
      return () => undefined
    },
    onDisplay: listener => {
      displayListener = listener
      return () => undefined
    },
    saveSnapshot: () => undefined,
    seedLevels: (levels, seedOptions) => {
      events.push('seed')
      seeded.push({
        titles: levels.map(payload => String(payload.screen.title)),
        ...(seedOptions?.scroll === undefined ? {} : { scroll: seedOptions.scroll }),
      })
    },
    onOpen: listener => {
      openListener = listener
      return () => {
        openListener = undefined
      }
    },
  }
  if (options.takeOpen !== false) {
    host.takeOpen = () => {
      takes++
      const request = held
      held = undefined
      return Promise.resolve(request)
    }
  }
  return {
    host,
    events,
    payloads,
    seeded,
    titles: () => payloads.map(payload => payload.screen.title),
    top: () => payloads[payloads.length - 1],
    takes: () => takes,
    // The shell holds a request and tells the script.
    hand: async (request: unknown) => {
      held = request
      openListener?.()
      await flush()
    },
    hold: (request: unknown) => {
      held = request
    },
    phase: (phase: AppPhase) => phaseListener?.(phase),
    dim: () => {
      displayListener?.({ state: 'dimmed', updates: 'minute', burnIn: false, lowBit: false })
      phaseListener?.('inactive')
    },
    act: (action: ActionPayload) => actionListener?.(action),
    hasOpenListener: () => openListener !== undefined,
  }
}

interface State {
  count: number
  signedIn: boolean
  dimmedNote?: string
}

interface Routes {
  home: undefined
  run: { id: string }
  summary: undefined
  signIn: undefined
  locked: undefined
}

const request = (fields: Record<string, unknown> = {}) => ({
  v: 1,
  source: 'notification',
  route: 'run',
  params: { id: 'r1' },
  detail: { id: 'n1' },
  ...fields,
})

const build = (extra: Record<string, unknown> = {}, log: string[] = []) =>
  defineApp<State, Routes>({
    state: { count: 0, signedIn: true },
    screens: {
      home: {
        render: ({ state, navigate }) =>
          screen({
            title: 'Home',
            body: [
              text(`count ${state.count}`),
              button({ label: 'Run', onTap: () => navigate('run', { id: 'tapped' }) }),
            ],
          }),
        onEnter: () => void log.push('enter:home'),
      },
      run: {
        render: ({ params }) => screen({ title: `Run ${params.id}`, body: [] }),
        open: raw => (typeof raw.id === 'string' ? { id: raw.id } : undefined),
        canEnter: ({ getState }) => getState().signedIn || { redirect: 'signIn' },
        onEnter: ({ params }) => void log.push(`enter:run:${params.id}`),
        onLeave: ({ params }) => void log.push(`leave:run:${params.id}`),
      },
      summary: {
        render: () => screen({ title: 'Summary', body: [] }),
        open: true,
        onEnter: () => void log.push('enter:summary'),
        onLeave: () => void log.push('leave:summary'),
      },
      signIn: {
        render: () => screen({ title: 'Sign in', body: [] }),
        onEnter: () => void log.push('enter:signIn'),
      },
      locked: {
        render: () => screen({ title: 'Locked', body: [] }),
        open: true,
        canEnter: () => false,
      },
    },
    ...extra,
  })

const globals = globalThis as { __WEAR_OPEN__?: unknown; __WEAR_RESTORE__?: unknown }

const snapshot = (overrides: Record<string, unknown> = {}) => ({
  v: 1,
  state: { count: 7, signedIn: true },
  stack: [
    { screenId: 'home', params: {} },
    { screenId: 'summary', params: {} },
    { screenId: 'run', params: { id: 'saved' } },
  ],
  maxAgeSeconds: 600,
  ...overrides,
})

let warnings: string[]
let errors: string[]

beforeEach(() => {
  warnings = []
  errors = []
  jest.spyOn(console, 'warn').mockImplementation((line: string) => void warnings.push(line))
  setErrorReporter((error, context) => errors.push(`${context}: ${String(error)}`))
})

afterEach(() => {
  jest.restoreAllMocks()
  resetPlatform()
  setErrorReporter()
  delete globals.__WEAR_OPEN__
  delete globals.__WEAR_RESTORE__
})

describe('the checks of a raw request', () => {
  const screens = {
    home: () => undefined,
    run: { render: () => undefined, open: (raw: Record<string, unknown>) => ({ id: raw.id }) },
    summary: { render: () => undefined, open: true },
    closed: { render: () => undefined },
    refusing: { render: () => undefined, open: () => undefined },
    throwing: {
      render: () => undefined,
      open: () => {
        throw new Error('no')
      },
    },
    primitive: { render: () => undefined, open: () => 'text' },
  }

  it('accepts a request and hands the raw params to the screen', () => {
    expect(checkOpenRequest(request({ params: { id: 'x', other: 1 } }), screens)).toEqual({
      request: { source: 'notification', route: 'run', params: { id: 'x' }, detail: { id: 'n1' } },
    })
  })

  it('reads a request given as JSON text', () => {
    expect(checkOpenRequest(JSON.stringify(request()), screens)).toEqual({
      request: { source: 'notification', route: 'run', params: { id: 'r1' }, detail: { id: 'n1' } },
    })
  })

  it('takes a request without a route, with empty params, and missing params and detail as {}', () => {
    expect(checkOpenRequest({ v: 1, source: 'surface' }, screens)).toEqual({
      request: { source: 'surface', params: {}, detail: {} },
    })
    expect(checkOpenRequest({ v: 1, source: 'surface', params: { a: 1 } }, screens)).toEqual({
      request: { source: 'surface', params: {}, detail: {} },
    })
  })

  it('gives a screen with open: true empty params', () => {
    expect(checkOpenRequest(request({ route: 'summary' }), screens)).toEqual({
      request: { source: 'notification', route: 'summary', params: {}, detail: { id: 'n1' } },
    })
  })

  it.each([
    ['text that is not JSON', '{nope', 'not JSON'],
    ['a value that is not an object', [1, 2], 'not a request object'],
    ['null', null, 'not a request object'],
    ['another version', request({ v: 2 }), 'version is not 1'],
    ['no version', request({ v: undefined }), 'version is not 1'],
    ['an unknown source', request({ source: 'phone' }), 'unknown source'],
    ['a source that is not text', request({ source: 3 }), 'unknown source'],
    ['params that are not an object', request({ params: [1] }), 'params is not an object'],
    ['detail that is not an object', request({ detail: 'x' }), 'detail is not an object'],
    [
      'params over the size',
      request({ params: { id: 'x'.repeat(MAX_OPEN_PARAMS_BYTES) } }),
      `params is larger than ${MAX_OPEN_PARAMS_BYTES} bytes`,
    ],
    [
      'detail over the size',
      request({ detail: { data: 'é'.repeat(MAX_OPEN_DETAIL_BYTES / 2) } }),
      `detail is larger than ${MAX_OPEN_DETAIL_BYTES} bytes`,
    ],
    ['a route that is not a screen', request({ route: 'nowhere' }), 'unknown route'],
    ['a route from the prototype', request({ route: 'constructor' }), 'unknown route'],
    ['a route that is not text', request({ route: 5 }), 'unknown route'],
    ['a screen without open', request({ route: 'closed' }), 'the screen does not declare open'],
    ['a bare screen function', request({ route: 'home' }), 'the screen does not declare open'],
    ['params the screen refuses', request({ route: 'refusing' }), 'the screen refused the params'],
    ['a screen whose open throws', request({ route: 'throwing' }), 'the screen refused the params'],
    [
      'a screen whose open returns no object',
      request({ route: 'primitive' }),
      'the screen refused the params',
    ],
  ])('drops %s', (_name, raw, reason) => {
    const checked = checkOpenRequest(raw, screens)
    expect('dropped' in checked && droppedLine(checked.dropped)).toBe(
      `[wear] open request dropped: ${reason} (?)`,
    )
  })

  it('drops params that are no JSON', () => {
    const cyclic: Record<string, unknown> = {}
    cyclic.self = cyclic
    const checked = checkOpenRequest(request({ params: cyclic }), screens)
    expect(checked).toEqual({ dropped: 6, source: 'notification', route: 'run' })
    expect(droppedLine(6)).toBe('[wear] open request dropped: params is not JSON (?)')
  })

  it('writes the warning line with plain names only', () => {
    expect(droppedLine(11, 'notification', 'run')).toBe(
      '[wear] open request dropped: unknown route (notification, run)',
    )
    expect(droppedLine(1)).toBe('[wear] open request dropped: not JSON (?)')
    expect(droppedLine(4, 'a\nb', 'x y')).toBe('[wear] open request dropped: unknown source (?, ?)')
  })

  it('writes the number of the reason in a release bundle', () => {
    const g = globalThis as { __WEAR_DEV__?: boolean }
    g.__WEAR_DEV__ = false
    try {
      expect(droppedLine(11, 'notification', 'run')).toBe('[wear] open request dropped: reason 11')
    } finally {
      delete g.__WEAR_DEV__
    }
  })

  it('compares params as JSON, whatever the order of their keys', () => {
    const same = (a: unknown, b: unknown): boolean => sortedJson(a) === sortedJson(b)
    expect(same({ a: 1, b: [1, { c: 2 }] }, { b: [1, { c: 2 }], a: 1 })).toBe(true)
    expect(same({ a: 1 }, { a: 1, b: undefined })).toBe(true)
    expect(same({ a: 1 }, { a: '1' })).toBe(false)
    expect(same([1], { 0: 1 })).toBe(false)
    expect(same({ a: 1 }, { a: 1, b: 2 })).toBe(false)
  })
})

describe('a request offered before the app runs', () => {
  it('opens its screen first, with home below it, then enters home and the screen', () => {
    const log: string[] = []
    const ctrl = makeHost()
    globals.__WEAR_OPEN__ = JSON.stringify(request())
    const app = build({}, log)
    app.start(ctrl.host)
    expect(ctrl.events.slice(0, 2)).toEqual(['seed', 'render:Run r1'])
    expect(ctrl.seeded[0]).toEqual({ titles: ['Home'], scroll: 'drop' })
    expect(ctrl.payloads[0].depth).toBe(1)
    expect(log).toEqual(['enter:home', 'enter:run:r1'])
    expect(globals.__WEAR_OPEN__).toBeUndefined()
    expect(warnings).toEqual([])
  })

  it('takes a request offered as a parsed object', () => {
    const ctrl = makeHost()
    globals.__WEAR_OPEN__ = request()
    build().start(ctrl.host)
    expect(ctrl.titles()).toEqual(['Run r1'])
  })

  it('wins over the restored stack, keeping the restored state and dimmed flag', async () => {
    const log: string[] = []
    const woke: string[] = []
    const ctrl = makeHost()
    globals.__WEAR_RESTORE__ = snapshot({ dimmed: true })
    globals.__WEAR_OPEN__ = request()
    const app = build(
      {
        restore: true,
        onWake: ({ getState }: { getState: () => State }) =>
          void woke.push(`wake:${getState().count}`),
      },
      log,
    )
    app.start(ctrl.host)
    // The restored screens are never drawn nor entered.
    expect(ctrl.titles()).toEqual(['Run r1'])
    expect(log).toEqual(['enter:home', 'enter:run:r1'])
    expect(ctrl.seeded).toEqual([{ titles: ['Home'], scroll: 'drop' }])
    expect(app.getState().count).toBe(7)
    ctrl.phase('active')
    expect(woke).toEqual(['wake:7'])
    app.back()
    await flush()
    expect(ctrl.top().screen.title).toBe('Home')
    expect(JSON.stringify(ctrl.top())).toContain('count 7')
  })

  it('leaves the restore untouched when it is dropped, and warns once', () => {
    const log: string[] = []
    const ctrl = makeHost()
    globals.__WEAR_RESTORE__ = snapshot()
    globals.__WEAR_OPEN__ = request({ route: 'signIn' })
    build({ restore: true }, log).start(ctrl.host)
    expect(ctrl.titles()).toEqual(['Run saved'])
    expect(ctrl.seeded).toEqual([{ titles: ['Home', 'Summary'] }])
    expect(log).toEqual(['enter:home', 'enter:summary', 'enter:run:saved'])
    expect(warnings).toEqual([
      '[wear] open request dropped: the screen does not declare open (notification, signIn)',
    ])
    expect(errors).toEqual([])
  })

  it('leaves the restore untouched when onOpen ignores it', () => {
    const ctrl = makeHost()
    globals.__WEAR_RESTORE__ = snapshot()
    globals.__WEAR_OPEN__ = request()
    build({ restore: true, onOpen: () => false }).start(ctrl.host)
    expect(ctrl.titles()).toEqual(['Run saved'])
    expect(warnings).toEqual([])
  })

  it('opens home alone, with the restored state, when the guard refuses', () => {
    const log: string[] = []
    const ctrl = makeHost()
    globals.__WEAR_RESTORE__ = snapshot()
    globals.__WEAR_OPEN__ = request({ route: 'locked' })
    const app = build({ restore: true }, log)
    app.start(ctrl.host)
    expect(ctrl.titles()).toEqual(['Home'])
    expect(app.currentScreen()).toBe('home')
    expect(app.getState().count).toBe(7)
    // The shell drops the restored scroll positions of the screens that are gone.
    expect(ctrl.seeded).toEqual([{ titles: [], scroll: 'drop' }])
    expect(log).toEqual(['enter:home'])
  })

  it('follows a redirect of the guard, with the state the guard reads', () => {
    const log: string[] = []
    const ctrl = makeHost()
    globals.__WEAR_RESTORE__ = snapshot({ state: { count: 7, signedIn: false } })
    globals.__WEAR_OPEN__ = request()
    build({ restore: true }, log).start(ctrl.host)
    expect(ctrl.titles()).toEqual(['Sign in'])
    expect(log).toEqual(['enter:home', 'enter:signIn'])
  })

  it('opens home as the whole stack when the request names home', () => {
    const ctrl = makeHost()
    globals.__WEAR_RESTORE__ = snapshot()
    globals.__WEAR_OPEN__ = request()
    const app = build({
      restore: true,
      onOpen: () => ({ route: 'home' }),
    })
    app.start(ctrl.host)
    expect(ctrl.titles()).toEqual(['Home'])
    expect(app.currentScreen()).toBe('home')
  })

  it('is the first request; the shell is asked for a later one once the app has started', async () => {
    const ctrl = makeHost()
    globals.__WEAR_OPEN__ = request()
    build().start(ctrl.host)
    expect(ctrl.takes()).toBe(1)
    expect(ctrl.hasOpenListener()).toBe(true)
    await flush()
    expect(ctrl.titles()).toEqual(['Run r1'])
  })

  it('reports a redirect loop of the guards, refuses, and does not throw', () => {
    const ctrl = makeHost()
    const looping = defineApp({
      state: {},
      screens: {
        home: () => screen({ title: 'Home', body: [] }),
        a: {
          render: () => screen({ title: 'A', body: [] }),
          open: true,
          canEnter: () => ({ redirect: 'b' }),
        },
        b: { render: () => screen({ title: 'B', body: [] }), canEnter: () => ({ redirect: 'a' }) },
      },
    })
    globals.__WEAR_OPEN__ = request({ route: 'a' })
    expect(() => looping.start(ctrl.host)).not.toThrow()
    expect(ctrl.titles()).toEqual(['Home'])
    expect(errors).toHaveLength(1)
    expect(errors[0]).toContain('Guard redirect loop: more than 10 redirects')
  })
})

describe('a request the shell hands over after the first render', () => {
  it('replaces the restored stack while the launch lasts', async () => {
    const log: string[] = []
    const ctrl = makeHost()
    globals.__WEAR_RESTORE__ = snapshot()
    const app = build({ restore: true }, log)
    app.start(ctrl.host)
    log.length = 0
    ctrl.events.length = 0
    await ctrl.hand(request())
    // The restored screens are left from the top, home is seeded again for
    // the new stack, and the target is entered.
    expect(log).toEqual(['leave:run:saved', 'leave:summary', 'enter:run:r1'])
    expect(ctrl.events).toEqual(['seed', 'render:Run r1'])
    expect(ctrl.seeded[1]).toEqual({ titles: ['Home'], scroll: 'drop' })
    expect(ctrl.top().depth).toBe(1)
    expect(app.getState().count).toBe(7)
  })

  it('leaves home alone when the guard refuses', async () => {
    const ctrl = makeHost()
    globals.__WEAR_RESTORE__ = snapshot()
    const app = build({ restore: true })
    app.start(ctrl.host)
    await ctrl.hand(request({ route: 'locked' }))
    expect(app.currentScreen()).toBe('home')
    expect(ctrl.top().screen.title).toBe('Home')
  })

  it('changes nothing when the stack is already home and the target', async () => {
    const ctrl = makeHost()
    globals.__WEAR_RESTORE__ = snapshot({
      stack: [
        { screenId: 'home', params: {} },
        { screenId: 'run', params: { id: 'r1' } },
      ],
    })
    build({ restore: true }).start(ctrl.host)
    await flush()
    const renders = ctrl.payloads.length
    await ctrl.hand(request())
    expect(ctrl.payloads.length).toBe(renders)
  })

  it('pushes over the screen the user acted on once the launch is over', async () => {
    const ctrl = makeHost()
    const app = build()
    app.start(ctrl.host)
    await flush()
    const first = ctrl.payloads[0]
    const run = first.screen.body.find(node => node.type === 'button') as { onTap: string }
    ctrl.act({ handlerId: run.onTap, renderId: first.renderId })
    await flush()
    expect(app.currentScreen()).toBe('run')
    await ctrl.hand(request({ params: { id: 'other' } }))
    // The top screen is the target's route with other params: replaced.
    expect(app.currentScreen()).toBe('run')
    expect(ctrl.top().screen.title).toBe('Run other')
    expect(ctrl.top().depth).toBe(1)
  })

  it('ends the launch at the first phase other than active after active', async () => {
    const ctrl = makeHost()
    globals.__WEAR_RESTORE__ = snapshot()
    const app = build({ restore: true })
    app.start(ctrl.host)
    ctrl.phase('active')
    ctrl.phase('inactive')
    ctrl.phase('active')
    await ctrl.hand(request({ route: 'summary' }))
    // Over the restored stack: the summary screen is pushed onto it.
    expect(ctrl.top().depth).toBe(3)
    expect(app.currentScreen()).toBe('summary')
  })

  it('keeps the launch over a phase reported before the first active', async () => {
    const ctrl = makeHost()
    globals.__WEAR_RESTORE__ = snapshot()
    const app = build({ restore: true })
    app.start(ctrl.host)
    ctrl.phase('background')
    await ctrl.hand(request({ route: 'summary' }))
    expect(ctrl.top().depth).toBe(1)
  })

  it('hands onOpen launch: true during the launch and false after it', async () => {
    const seen: boolean[] = []
    const ctrl = makeHost()
    build({
      onOpen: (open: OpenRequest<Routes>) => void seen.push(open.launch),
    }).start(ctrl.host)
    await ctrl.hand(request())
    ctrl.act({ handlerId: '__back' })
    await ctrl.hand(request({ params: { id: 'r2' } }))
    expect(seen).toEqual([true, false])
  })

  it('reads a shell without open requests, or a failed take, as no request', async () => {
    const ctrl = makeHost({ takeOpen: false })
    const app = build()
    app.start(ctrl.host)
    await ctrl.hand(request())
    expect(app.currentScreen()).toBe('home')
    const failing = makeHost()
    failing.host.takeOpen = () => Promise.reject(new Error('NOT_IMPLEMENTED'))
    const other = build()
    other.start(failing.host)
    await failing.hand(request())
    expect(other.currentScreen()).toBe('home')
    expect(errors).toEqual([])
    expect(warnings).toEqual([])
  })

  it('ignores a request whose answer arrives after stop', async () => {
    const ctrl = makeHost()
    const app = build()
    ctrl.hold(request())
    app.start(ctrl.host)
    app.stop()
    expect(ctrl.hasOpenListener()).toBe(false)
    await flush()
    expect(app.currentScreen()).toBe('home')
    expect(ctrl.titles()).toEqual(['Home'])
  })
})

describe('a request while the app runs', () => {
  const running = async (extra: Record<string, unknown> = {}, log: string[] = []) => {
    const ctrl = makeHost()
    const app = build(extra, log)
    app.start(ctrl.host)
    ctrl.act({ handlerId: '__back' })
    await flush()
    return { ctrl, app }
  }

  it('pushes the target over what is shown, with its guard', async () => {
    const log: string[] = []
    const { app, ctrl } = await running({}, log)
    app.navigate('summary')
    expect(app.open({ route: 'run', params: { id: 'r1' } })).toBe('opened')
    await flush()
    expect(ctrl.top().depth).toBe(2)
    expect(log).toEqual(['enter:home', 'enter:summary', 'enter:run:r1'])
  })

  it('changes nothing when the top screen is the target with equal params', async () => {
    const log: string[] = []
    const { app, ctrl } = await running({}, log)
    app.open({ route: 'run', params: { id: 'r1' } })
    await flush()
    const renders = ctrl.payloads.length
    expect(app.open({ route: 'run', params: { id: 'r1' } })).toBe('unchanged')
    await flush()
    expect(ctrl.payloads.length).toBe(renders)
    expect(log).toEqual(['enter:home', 'enter:run:r1'])
  })

  it('replaces the top screen of the same route with other params', async () => {
    const log: string[] = []
    const { app, ctrl } = await running({}, log)
    app.open({ route: 'run', params: { id: 'r1' } })
    expect(app.open({ route: 'run', params: { id: 'r2' } })).toBe('replaced')
    await flush()
    expect(ctrl.top().screen.title).toBe('Run r2')
    expect(ctrl.top().depth).toBe(1)
    expect(log).toEqual(['enter:home', 'enter:run:r1', 'leave:run:r1', 'enter:run:r2'])
  })

  it('changes nothing when the guard refuses, and follows a redirect', async () => {
    const { app } = await running()
    expect(app.open({ route: 'locked' })).toBe('refused')
    expect(app.currentScreen()).toBe('home')
    app.setState({ signedIn: false })
    expect(app.open({ route: 'run', params: { id: 'r1' } })).toBe('opened')
    expect(app.currentScreen()).toBe('signIn')
  })

  it('drops a request to a screen without open, and one whose params the screen refuses', async () => {
    const { app } = await running()
    expect(app.open({ route: 'signIn' })).toBe('dropped')
    expect(app.open({ route: 'run', params: { id: 3 as unknown as string } })).toBe('dropped')
    expect(app.currentScreen()).toBe('home')
    expect(warnings).toEqual([
      '[wear] open request dropped: the screen does not declare open (script, signIn)',
      '[wear] open request dropped: the screen refused the params (script, run)',
    ])
  })
})

describe('onOpen', () => {
  it('gets the checked request and the state, and may set state', async () => {
    const seen: unknown[] = []
    const ctrl = makeHost()
    const app = build({
      onOpen: (
        open: OpenRequest<Routes>,
        ctx: { state: State; set: (update: Partial<State>) => void },
      ) => {
        seen.push({ ...open, count: ctx.state.count })
        ctx.set({ count: 3 })
      },
    })
    app.start(ctrl.host)
    await ctrl.hand(request({ params: { id: 'r1', extra: true } }))
    expect(seen).toEqual([
      {
        source: 'notification',
        route: 'run',
        params: { id: 'r1' },
        detail: { id: 'n1' },
        launch: true,
        count: 0,
      },
    ])
    expect(app.getState().count).toBe(3)
    expect(app.currentScreen()).toBe('run')
  })

  it('chooses a place for a request without a route; without onOpen such a request changes nothing', async () => {
    const plain = makeHost()
    const app = build()
    app.start(plain.host)
    await plain.hand(request({ route: undefined, params: undefined }))
    expect(app.currentScreen()).toBe('home')

    const ctrl = makeHost()
    const choosing = build({
      onOpen: (open: OpenRequest<Routes>) => {
        const run = open.detail.run
        return open.route === undefined && typeof run === 'string'
          ? { route: 'run', params: { id: run } }
          : undefined
      },
    })
    choosing.start(ctrl.host)
    await ctrl.hand(request({ route: undefined, detail: { run: 'from-detail' } }))
    expect(ctrl.top().screen.title).toBe('Run from-detail')
  })

  it('reaches a screen without open through the place it returns, as app code', () => {
    const ctrl = makeHost()
    globals.__WEAR_OPEN__ = request()
    build({ onOpen: () => ({ route: 'signIn' }) }).start(ctrl.host)
    expect(ctrl.titles()).toEqual(['Sign in'])
  })

  it.each([
    [
      'throws',
      () => {
        throw new Error('broken')
      },
      'onOpen of the app: Error: broken',
    ],
    [
      'returns a promise',
      () => Promise.resolve(true),
      'onOpen of the app: Error: onOpen returned a promise; it decides synchronously',
    ],
    [
      'names an unknown screen',
      () => ({ route: 'nowhere' }),
      'onOpen of the app: Error: Unknown screen "nowhere"',
    ],
  ])('ignores the request, reported, when it %s', (_name, onOpen, error) => {
    const ctrl = makeHost()
    globals.__WEAR_RESTORE__ = snapshot()
    globals.__WEAR_OPEN__ = request()
    build({ restore: true, onOpen }).start(ctrl.host)
    expect(ctrl.titles()).toEqual(['Run saved'])
    expect(errors).toEqual([error])
  })
})

describe('the development holder, for a host without open requests', () => {
  const g = globalThis as { __WEAR_OPEN__?: unknown }
  const bare = () => {
    const titles: string[] = []
    const host: UiHost = {
      render: payload => void titles.push(String(payload.screen.title)),
      onAction: () => () => undefined,
    }
    return { host, titles }
  }
  const request = (id: string) => ({ v: 1, source: 'notification', route: 'run', params: { id } })
  afterEach(() => {
    resetDevOpen()
    delete g.__WEAR_OPEN__
  })

  it('offers a request submitted before the app starts, as a shell offers one', () => {
    const log: string[] = []
    submitDevOpen(request('r1'))
    const ctrl = bare()
    const app = build({}, log)
    app.start(ctrl.host)
    expect(ctrl.titles).toEqual(['Run r1'])
    expect(log).toEqual(['enter:home', 'enter:run:r1'])
    app.stop()
  })

  it('hands over a request submitted while the app runs, once', async () => {
    const ctrl = bare()
    const app = build()
    app.start(ctrl.host)
    submitDevOpen(request('r2'))
    await flush()
    expect(ctrl.titles).toEqual(['Home', 'Run r2'])
    expect(takeDevOpen()).toBeUndefined()
    app.stop()
    // A stopped app no longer listens: the next request waits for a start.
    submitDevOpen(request('r3'))
    expect(g.__WEAR_OPEN__).toBe(JSON.stringify(request('r3')))
  })

  // A notification with open whose action listener also navigates there.
  it('a listener that navigates before the request is opened leaves the request nothing to change', async () => {
    const ctrl = bare()
    const app = build()
    app.start(ctrl.host)
    submitDevOpen(request('r5'))
    app.navigate('run', { id: 'r5' })
    await flush()
    app.back()
    await flush()
    expect(ctrl.titles).toEqual(['Home', 'Run r5', 'Home'])
    app.stop()
  })

  it('a listener that navigates after the request was opened opens the screen again', async () => {
    const ctrl = bare()
    const app = build()
    app.start(ctrl.host)
    submitDevOpen(request('r6'))
    await flush()
    app.navigate('run', { id: 'r6' })
    await flush()
    app.back()
    await flush()
    expect(ctrl.titles).toEqual(['Home', 'Run r6', 'Run r6', 'Run r6'])
    app.stop()
  })

  it('is not used by a host with open requests of its own', async () => {
    const ctrl = makeHost()
    const app = build()
    app.start(ctrl.host)
    submitDevOpen(request('r4'))
    await flush()
    expect(ctrl.titles()).toEqual(['Home'])
    app.stop()
  })
})
