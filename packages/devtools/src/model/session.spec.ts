import type { DevtoolsEvent } from '@wearjs/core/devtools'
import { describeOutcome, formatValue, parseStack } from './format'
import { createSession } from './session'

const hello = (at = 1): DevtoolsEvent => ({
  type: 'hello',
  appId: 'demo',
  platform: 'wearos',
  protocolVersion: 1,
  schemaVersion: 1,
  at,
})

const payload = (title: string, renderId: number) => ({
  version: 1,
  screen: { type: 'screen', title, body: [{ type: 'text', value: title }] },
  canGoBack: false,
  renderId,
  depth: 0,
})

const render = (renderId: number, at: number, bytes = 100, durationMs = 2): DevtoolsEvent => ({
  type: 'render',
  screenId: 'home',
  renderId,
  depth: 0,
  payload: payload(`R${renderId}`, renderId),
  durationMs,
  bytes,
  at,
})

const log = (
  message: string,
  level: 'debug' | 'info' | 'warn' | 'error' = 'info',
  at = 1,
): DevtoolsEvent => ({
  type: 'log',
  level,
  message,
  at,
})

describe('connection and unknown events', () => {
  it('starts waiting and connects on hello', () => {
    const session = createSession()
    expect(session.snapshot.connection).toEqual({
      status: 'waiting',
      compatibility: { ok: true },
    })
    session.push(hello(5))
    expect(session.snapshot.connection).toEqual({
      status: 'connected',
      hello: { appId: 'demo', platform: 'wearos', protocolVersion: 1, schemaVersion: 1, at: 5 },
      compatibility: { ok: true },
    })
  })

  it('reads nothing after the hello of an app that speaks another developer-tools protocol', () => {
    const session = createSession()
    session.push({ ...hello(5), protocolVersion: 2 } as DevtoolsEvent)
    session.push(render(1, 6))
    session.push(log('after'))
    expect(session.snapshot.connection.compatibility).toEqual({
      ok: false,
      protocol: 'devtools',
      app: 2,
      tools: 1,
      message:
        "This app speaks developer-tools protocol 2; these tools speak 1. Use the tools of the wear.js version the app was built with, or update the project's @wearjs packages and rebuild.",
    })
    expect(session.snapshot.render).toBeNull()
    expect(session.snapshot.console.entries).toEqual([])
    expect(session.snapshot.eventCount).toBe(3)
    expect(session.snapshot.unknownEvents).toBe(0)
    // Another hello is read, and a matching one makes the session usable again.
    session.push(hello(7))
    session.push(render(2, 8))
    expect(session.snapshot.connection.compatibility).toEqual({ ok: true })
    expect(session.snapshot.render?.renderId).toBe(2)
  })

  it('records the events of an app that renders another schema version, and says so', () => {
    const session = createSession()
    session.push({ ...hello(5), schemaVersion: 2 } as DevtoolsEvent)
    session.push(log('kept'))
    expect(session.snapshot.connection.compatibility).toEqual({
      ok: false,
      protocol: 'schema',
      app: 2,
      tools: 1,
      message:
        'This app renders schema version 2; these tools read 1. The tree and the preview are not shown.',
    })
    expect(session.snapshot.console.entries.map(entry => entry.text)).toEqual(['kept'])
  })

  it('keeps the boolean capabilities a hello declares', () => {
    const session = createSession()
    session.push({
      ...hello(5),
      capabilities: { health: true, motion: false, push: 'yes' },
    } as unknown as DevtoolsEvent)
    expect(session.snapshot.connection.hello?.capabilities).toEqual({ health: true, motion: false })
    session.push({ ...hello(6), capabilities: ['health'] } as unknown as DevtoolsEvent)
    expect(session.snapshot.connection.hello).not.toHaveProperty('capabilities')
  })

  it('knows a test event and keeps it in the log, with no panel of its own', () => {
    const session = createSession()
    const part = { type: 'test', run: 'r1', part: 0, of: 1, text: '{"status":"done"}', at: 1 }
    session.push(part)
    expect(session.snapshot.eventCount).toBe(1)
    expect(session.snapshot.unknownEvents).toBe(0)
    expect(session.events()).toEqual([part])
  })

  it('knows a record event and keeps it in the log, with no panel of its own', () => {
    const session = createSession()
    const record = { type: 'record', seq: 0, text: '{"format":1}', at: 1 }
    session.push(record)
    expect(session.snapshot.eventCount).toBe(1)
    expect(session.snapshot.unknownEvents).toBe(0)
    expect(session.events()).toEqual([record])
  })

  it('counts and ignores events it does not know', () => {
    const session = createSession()
    session.push({ type: 'telemetry', at: 1 })
    session.push({ type: 'log' })
    session.push('nope')
    session.push(null)
    session.push(log('kept'))
    const { snapshot } = session
    expect(snapshot.eventCount).toBe(5)
    expect(snapshot.unknownEvents).toBe(4)
    expect(snapshot.console.entries).toHaveLength(1)
  })
})

describe('snapshots', () => {
  it('are immutable, and sections that did not change keep their identity', () => {
    const session = createSession()
    session.push(render(1, 10))
    const before = session.snapshot
    session.push(log('x'))
    const after = session.snapshot
    expect(after).not.toBe(before)
    expect(after.version).toBe(before.version + 1)
    expect(after.render).toBe(before.render)
    expect(after.renders).toBe(before.renders)
    expect(after.console).not.toBe(before.console)
    expect(Object.isFrozen(before)).toBe(false)
    expect(before.console.entries).toHaveLength(0)
  })

  it('notify subscribers once per push, and once per pushAll', () => {
    const session = createSession()
    const seen: number[] = []
    const off = session.subscribe(snapshot => seen.push(snapshot.version))
    session.push(hello())
    session.pushAll([render(1, 1), render(2, 2), render(3, 3)])
    expect(seen).toEqual([1, 4])
    off()
    session.push(hello())
    expect(seen).toHaveLength(2)
  })
})

describe('renders', () => {
  it('keep the current render with its outline and a bounded history', () => {
    const session = createSession({ limits: { renders: 3 } })
    for (let i = 1; i <= 5; i++) {
      session.push(render(i, i))
    }
    const { render: current, renders } = session.snapshot
    expect(current).toMatchObject({
      renderId: 5,
      screenId: 'home',
      depth: 0,
      bytes: 100,
      durationMs: 2,
      nodeCount: 2,
    })
    expect(current?.tree?.label).toBe('R5')
    expect(renders.map(item => item.renderId)).toEqual([3, 4, 5])
  })

  it('accept a payload without a screen', () => {
    const session = createSession()
    session.push({ ...render(1, 1), payload: { version: 1 } })
    expect(session.snapshot.render?.tree).toBeNull()
    expect(session.snapshot.render?.nodeCount).toBe(0)
  })
})

describe('performance', () => {
  it('reports counts, averages, maxima and the last second', () => {
    const session = createSession()
    session.push(render(1, 1000, 100, 2))
    session.push(render(2, 1200, 300, 6))
    session.push(render(3, 2300, 200, 1))
    expect(session.snapshot.performance).toEqual({
      renderCount: 3,
      rendersLastSecond: 1,
      averageBytes: 200,
      maxBytes: 300,
      averageDurationMs: 3,
      maxDurationMs: 6,
    })
  })

  it('moves the last-second window with any newer event', () => {
    const session = createSession()
    session.push(render(1, 1000))
    session.push(render(2, 1500))
    expect(session.snapshot.performance.rendersLastSecond).toBe(2)
    const before = session.snapshot.performance
    session.push(log('later', 'info', 1600))
    expect(session.snapshot.performance).toBe(before)
    session.push(log('much later', 'info', 5000))
    expect(session.snapshot.performance.rendersLastSecond).toBe(0)
    expect(session.snapshot.performance.renderCount).toBe(2)
  })
})

describe('console', () => {
  it('collapses identical consecutive entries and counts occurrences', () => {
    const session = createSession()
    session.push(log('tick', 'warn', 1))
    session.push(log('tick', 'warn', 2))
    session.push(log('tick', 'warn', 3))
    session.push(log('tick', 'info', 4))
    session.push(log('tick', 'warn', 5))
    const { console: state } = session.snapshot
    expect(state.entries.map(entry => [entry.level, entry.count])).toEqual([
      ['warn', 3],
      ['info', 1],
      ['warn', 1],
    ])
    expect(state.entries[0]).toMatchObject({ at: 1, lastAt: 3 })
    expect(state.warnings).toBe(4)
    expect(state.errors).toBe(0)
  })

  it('turns error events into entries with a context and parsed stack', () => {
    const session = createSession()
    session.push({
      type: 'error',
      context: 'handler on screen "home"',
      name: 'TypeError',
      message: 'x is not a function',
      stack:
        'TypeError: x is not a function\n    at onTap (app.js:12:5)\n    at run (/srv/app.js:3)\n    at native',
      at: 7,
    })
    const [entry] = session.snapshot.console.entries
    expect(entry).toMatchObject({
      level: 'error',
      text: 'TypeError: x is not a function',
      context: 'handler on screen "home"',
    })
    expect(entry.stack).toEqual([
      { text: 'at onTap (app.js:12:5)', file: 'app.js', line: 12, column: 5, fn: 'onTap' },
      { text: 'at run (/srv/app.js:3)', file: '/srv/app.js', line: 3, fn: 'run' },
      { text: 'at native' },
    ])
    expect(session.snapshot.console.errors).toBe(1)
  })

  it('does not collapse errors that differ in context or stack', () => {
    const session = createSession()
    const error = (context: string, stack: string): DevtoolsEvent => ({
      type: 'error',
      context,
      name: 'Error',
      message: 'm',
      stack,
      at: 1,
    })
    session.push(error('a', 'at f (x.js:1:1)'))
    session.push(error('a', 'at f (x.js:1:1)'))
    session.push(error('b', 'at f (x.js:1:1)'))
    session.push(error('b', 'at g (x.js:2:1)'))
    expect(session.snapshot.console.entries.map(entry => entry.count)).toEqual([2, 1, 1])
    expect(session.snapshot.console.errors).toBe(4)
  })

  it('keeps a bounded list and keeps counting', () => {
    const session = createSession({ limits: { console: 3 } })
    for (let i = 0; i < 6; i++) {
      session.push(log(`m${i}`, 'error'))
    }
    expect(session.snapshot.console.entries.map(entry => entry.text)).toEqual(['m3', 'm4', 'm5'])
    expect(session.snapshot.console.errors).toBe(6)
  })

  it('maps an unknown level to info', () => {
    const session = createSession()
    session.push({ type: 'log', level: 'trace', message: 'x', at: 1 })
    expect(session.snapshot.console.entries[0].level).toBe('info')
  })
})

describe('actions', () => {
  it('keeps outcomes in order with increasing ids, bounded', () => {
    const session = createSession({ limits: { actions: 2 } })
    const action = (outcome: string, value?: string): DevtoolsEvent =>
      ({ type: 'action', handlerId: 'h1', value, renderId: 2, outcome, at: 1 }) as DevtoolsEvent
    session.push(action('handled', 'a'))
    session.push(action('dropped-stale'))
    session.push(action('error'))
    const { actions } = session.snapshot
    expect(actions.map(entry => entry.outcome)).toEqual(['dropped-stale', 'error'])
    expect(actions[1].id).toBeGreaterThan(actions[0].id)
    expect(actions[0]).toMatchObject({ handlerId: 'h1', renderId: 2 })
  })

  it('describes outcomes in words', () => {
    expect(describeOutcome('handled')).toBe('Handled')
    expect(describeOutcome('dropped-stale')).toMatch(/Dropped/)
    expect(describeOutcome('something-new')).toBe('something-new')
  })
})

describe('navigation', () => {
  it('tracks the current stack and a bounded history', () => {
    const session = createSession({ limits: { navigation: 2 } })
    const nav = (screens: string[], reason: string, at: number): DevtoolsEvent =>
      ({
        type: 'navigation',
        stack: screens.map(screenId => ({ screenId, params: {} })),
        reason,
        at,
      }) as DevtoolsEvent
    session.push(nav(['home'], 'snapshot', 1))
    session.push(nav(['home', 'details'], 'push', 2))
    session.push(nav(['home'], 'back', 3))
    const { navigation } = session.snapshot
    expect(navigation.stack.map(frame => frame.screenId)).toEqual(['home'])
    expect(navigation.history.map(entry => entry.reason)).toEqual(['push', 'back'])
  })

  it('keeps the open request an event reports, and reads it defensively', () => {
    const session = createSession()
    const nav = (open: unknown, at: number): DevtoolsEvent =>
      ({
        type: 'navigation',
        stack: [{ screenId: 'home', params: {} }],
        reason: 'snapshot',
        at,
        open,
      }) as DevtoolsEvent
    session.push(nav({ source: 'devtools', route: 'details', outcome: 'dropped' }, 1))
    session.push(nav({ outcome: 'ignored', route: 7 }, 2))
    session.push(nav('opened', 3))
    session.push(nav(undefined, 4))
    expect(session.snapshot.navigation.history.map(entry => entry.open)).toEqual([
      { source: 'devtools', route: 'details', outcome: 'dropped' },
      { source: '?', outcome: 'ignored' },
      undefined,
      undefined,
    ])
    expect('open' in session.snapshot.navigation.history[3]).toBe(false)
  })
})

describe('state', () => {
  const state = (
    scope: 'app' | 'store',
    changedKeys: string[],
    value: unknown,
    store?: string,
  ): DevtoolsEvent => ({ type: 'state', scope, store, state: value, changedKeys, at: 1 })

  it('keeps the latest app state and each named store with changed keys and a bounded timeline', () => {
    const session = createSession({ limits: { state: 2 } })
    session.push(state('app', ['a', 'b'], { a: 1, b: 2 }))
    session.push(state('app', ['a'], { a: 2, b: 2 }))
    session.push(state('app', ['b'], { a: 2, b: 3 }))
    session.push(state('store', ['hr'], { hr: 60 }, 'vitals'))
    session.push(state('store', ['x'], { x: 1 }, 'other'))
    session.push(state('store', ['hr'], { hr: 61 }, 'vitals'))
    const { app, stores } = session.snapshot.state
    expect(app?.state).toEqual({ a: 2, b: 3 })
    expect(app?.changedKeys).toEqual(['b'])
    expect(app?.timeline.map(change => change.changedKeys)).toEqual([['a'], ['b']])
    expect(stores.map(store => store.name)).toEqual(['vitals', 'other'])
    expect(stores[0]).toMatchObject({ state: { hr: 61 }, changedKeys: ['hr'] })
    expect(stores[0].timeline).toHaveLength(2)
  })

  it('does not trip over a store named like an object prototype member', () => {
    const session = createSession()
    session.push(state('store', ['k'], { k: 1 }, '__proto__'))
    session.push(state('store', ['k'], { k: 2 }, 'constructor'))
    expect(session.snapshot.state.stores.map(store => store.name)).toEqual([
      '__proto__',
      'constructor',
    ])
  })
})

describe('bridge', () => {
  const request = (id: string, at: number): DevtoolsEvent => ({
    type: 'bridge',
    phase: 'request',
    plugin: 'Storage',
    method: 'get',
    callbackId: id,
    args: { key: 'k' },
    at,
  })
  const response = (id: string, extra: Partial<DevtoolsEvent> = {}): DevtoolsEvent =>
    ({
      type: 'bridge',
      phase: 'response',
      plugin: 'Storage',
      method: 'get',
      callbackId: id,
      durationMs: 4,
      at: 20,
      ...extra,
    }) as DevtoolsEvent

  it('keeps a call pending until its response arrives', () => {
    const session = createSession()
    session.push(request('a', 10))
    expect(session.snapshot.bridge.calls[0]).toMatchObject({ pending: true, plugin: 'Storage' })
    expect(session.snapshot.bridge.pending).toBe(1)
    session.push(response('a', { data: { value: 1 } } as Partial<DevtoolsEvent>))
    expect(session.snapshot.bridge.calls).toEqual([
      {
        id: 'a',
        seq: 1,
        plugin: 'Storage',
        method: 'get',
        args: { key: 'k' },
        result: { value: 1 },
        durationMs: 4,
        pending: false,
        at: 10,
      },
    ])
    expect(session.snapshot.bridge.pending).toBe(0)
  })

  it('pairs interleaved calls by callback id and records errors', () => {
    const session = createSession()
    session.push(request('a', 1))
    session.push(request('b', 2))
    session.push(response('b', { error: 'timed out' } as Partial<DevtoolsEvent>))
    const [a, b] = session.snapshot.bridge.calls
    expect(a.pending).toBe(true)
    expect(b).toMatchObject({ pending: false, error: 'timed out' })
    expect(b).not.toHaveProperty('result')
    expect(session.snapshot.bridge.pending).toBe(1)
  })

  it('records the code of a failure, and marks a call the tools answered', () => {
    const session = createSession()
    session.push(request('a', 1))
    session.push(
      response('a', {
        error: 'Storage.get needs a key',
        code: 'INVALID_ARGUMENT',
        simulated: true,
      } as Partial<DevtoolsEvent>),
    )
    session.push(request('b', 2))
    session.push(response('b', { error: 'boom' } as Partial<DevtoolsEvent>))
    session.push(request('c', 3))
    // A code on a success is not a failure's code.
    session.push(response('c', { data: 1, code: 'NATIVE_ERROR' } as Partial<DevtoolsEvent>))
    const [a, b, c] = session.snapshot.bridge.calls
    expect(a).toMatchObject({ error: 'Storage.get needs a key', code: 'INVALID_ARGUMENT' })
    expect(a.simulated).toBe(true)
    expect(b).not.toHaveProperty('code')
    expect(b).not.toHaveProperty('simulated')
    expect(c).not.toHaveProperty('code')
  })

  it('marks a call the development fallback answered in the preview', () => {
    const session = createSession()
    session.push({ ...request('a', 1), fallback: true } as DevtoolsEvent)
    expect(session.snapshot.bridge.calls[0]).toMatchObject({ pending: true, fallback: true })
    session.push(response('a', { data: 1, fallback: true } as Partial<DevtoolsEvent>))
    expect(session.snapshot.bridge.calls[0]).toMatchObject({ pending: false, fallback: true })
    session.push(request('b', 2))
    session.push(response('b', { data: 2 } as Partial<DevtoolsEvent>))
    expect(session.snapshot.bridge.calls[1]).not.toHaveProperty('fallback')
  })

  it('records a response whose request was not seen', () => {
    const session = createSession()
    session.push(response('z', { data: 3 } as Partial<DevtoolsEvent>))
    expect(session.snapshot.bridge.calls[0]).toMatchObject({
      id: 'z',
      method: 'get',
      pending: false,
      result: 3,
    })
  })

  it('keeps native events apart and bounds both lists', () => {
    const session = createSession({ limits: { bridge: 2 } })
    for (let i = 0; i < 4; i++) {
      session.push(request(`c${i}`, i))
      session.push({
        type: 'bridge',
        phase: 'event',
        plugin: 'Health',
        event: 'hr',
        data: i,
        at: i,
      })
    }
    const { bridge } = session.snapshot
    expect(bridge.calls.map(call => call.id)).toEqual(['c2', 'c3'])
    expect(bridge.events.map(entry => entry.data)).toEqual([2, 3])
    expect(bridge.pending).toBe(2)
  })
})

describe("the tools' answers to plugin calls", () => {
  const tables: DevtoolsEvent = {
    type: 'failureTables',
    tables: [
      {
        plugin: 'Health',
        failures: [
          {
            id: 'readHeartRateFailed',
            code: 'NATIVE_ERROR',
            message: 'Health.readHeartRate failed: {reason}',
            sites: ['watchos', 'wearos'],
          },
        ],
        capability: 'health',
        denials: [],
      },
    ],
    shell: [],
    plugins: ['Health', 'Haptics'],
    platform: 'watchos',
    at: 5,
  }
  const rule = {
    plugin: 'Health',
    method: 'readHeartRate',
    answer: { kind: 'shellFailure' as const, failure: 'notImplemented' as const },
    repeat: true,
    code: 'NOT_IMPLEMENTED',
    message: 'Health.readHeartRate is not implemented on watchos',
  }

  it('starts with nothing reported', () => {
    expect(createSession().snapshot.answers).toEqual({
      reported: false,
      plugins: [],
      tables: [],
      shell: [],
      active: [],
    })
  })

  it('keeps the tables, the plugins and the platform the app reports', () => {
    const session = createSession()
    session.push(tables)
    expect(session.snapshot.answers).toMatchObject({
      reported: true,
      platform: 'watchos',
      plugins: ['Health', 'Haptics'],
      tables: [{ plugin: 'Health', failures: [{ id: 'readHeartRateFailed' }] }],
    })
    expect(session.snapshot.unknownEvents).toBe(0)
  })

  it('keeps the answers the app holds, the latest refusal and the latest answer used', () => {
    const session = createSession()
    session.push(tables)
    session.push({ type: 'pluginAnswers', answers: [rule], at: 6 })
    expect(session.snapshot.answers.active).toEqual([rule])
    session.push({ type: 'pluginAnswers', answers: [rule], refused: 'no such failure', at: 7 })
    expect(session.snapshot.answers.refused).toBe('no such failure')
    session.push({
      type: 'pluginAnswers',
      answers: [],
      used: { plugin: 'Health', method: 'readHeartRate', code: 'NOT_IMPLEMENTED' },
      at: 8,
    })
    expect(session.snapshot.answers).toMatchObject({
      reported: true,
      active: [],
      used: { plugin: 'Health', method: 'readHeartRate', code: 'NOT_IMPLEMENTED', at: 8 },
    })
    expect(session.snapshot.answers).not.toHaveProperty('refused')
    session.reset()
    expect(session.snapshot.answers.reported).toBe(false)
  })

  it('drops malformed entries of a report', () => {
    const session = createSession()
    session.push({
      type: 'pluginAnswers',
      answers: [rule, { plugin: 'Health' }, null],
      at: 1,
    } as unknown as DevtoolsEvent)
    expect(session.snapshot.answers.active).toEqual([rule])
  })
})

describe('reset and clear', () => {
  const filled = () => {
    const session = createSession()
    session.pushAll([
      hello(),
      render(1, 1),
      log('e', 'error'),
      { type: 'action', handlerId: 'h', outcome: 'handled', at: 1 } as DevtoolsEvent,
      {
        type: 'navigation',
        stack: [{ screenId: 'home', params: {} }],
        reason: 'push',
        at: 1,
      } as DevtoolsEvent,
      { type: 'state', scope: 'app', state: { a: 1 }, changedKeys: ['a'], at: 1 } as DevtoolsEvent,
      {
        type: 'bridge',
        phase: 'request',
        plugin: 'P',
        method: 'm',
        callbackId: 'x',
        at: 1,
      } as DevtoolsEvent,
      { type: 'bridge', phase: 'event', plugin: 'P', event: 'e', at: 1 } as DevtoolsEvent,
    ])
    return session
  }

  it('reset forgets everything, notifies, and keeps the version moving', () => {
    const session = filled()
    const version = session.snapshot.version
    const seen: number[] = []
    session.subscribe(snapshot => seen.push(snapshot.version))
    session.reset()
    const { snapshot } = session
    expect(snapshot.version).toBeGreaterThan(version)
    expect(seen).toHaveLength(1)
    expect(snapshot.connection.status).toBe('waiting')
    expect(snapshot.render).toBeNull()
    expect(snapshot.eventCount).toBe(0)
    expect(snapshot.console.entries).toEqual([])
    expect(snapshot.performance.renderCount).toBe(0)
    session.push(render(1, 5))
    expect(session.snapshot.performance.renderCount).toBe(1)
  })

  it('clear empties one section and leaves the others', () => {
    const session = filled()
    session.clear('console')
    expect(session.snapshot.console).toEqual({ entries: [], errors: 0, warnings: 0 })
    expect(session.snapshot.actions).toHaveLength(1)

    session.clear('actions')
    expect(session.snapshot.actions).toEqual([])

    session.clear('navigation')
    expect(session.snapshot.navigation.history).toEqual([])
    expect(session.snapshot.navigation.stack).toHaveLength(1)

    session.clear('state')
    expect(session.snapshot.state.app?.timeline).toEqual([])
    expect(session.snapshot.state.app?.state).toEqual({ a: 1 })

    session.clear('bridge')
    expect(session.snapshot.bridge.events).toEqual([])
    expect(session.snapshot.bridge.calls).toHaveLength(1)

    session.clear('renders')
    expect(session.snapshot.renders).toEqual([])
    expect(session.snapshot.render).not.toBeNull()

    session.clear('performance')
    expect(session.snapshot.performance.renderCount).toBe(0)
    expect(session.snapshot.connection.status).toBe('connected')
  })
})

describe('format helpers', () => {
  it('parses frames in the common engine formats', () => {
    expect(parseStack('fn@file:///a/b.js:10:2\n@c.js:4')).toEqual([
      { text: 'fn@file:///a/b.js:10:2', file: 'file:///a/b.js', line: 10, column: 2, fn: 'fn' },
      { text: '@c.js:4', file: 'c.js', line: 4 },
    ])
    expect(parseStack(undefined)).toEqual([])
  })

  it('formats values on one line and clips them', () => {
    expect(formatValue('a')).toBe('"a"')
    expect(formatValue({ a: [1] })).toBe('{"a":[1]}')
    expect(formatValue(undefined)).toBe('undefined')
    expect(formatValue('x'.repeat(200), 10)).toHaveLength(10)
  })
})

describe('latestAt', () => {
  it('follows the newest event time and resets with the session', () => {
    const session = createSession()
    expect(session.snapshot.latestAt).toBe(0)
    session.push(hello(50))
    session.push(hello(20))
    expect(session.snapshot.latestAt).toBe(50)
    session.push({ type: 'mystery', at: 900 })
    expect(session.snapshot.latestAt).toBe(50)
    session.reset()
    expect(session.snapshot.latestAt).toBe(0)
  })
})

describe('the phase and the dimmed screen', () => {
  const ui = (event: string, data: unknown, at: number): DevtoolsEvent => ({
    type: 'bridge',
    phase: 'event',
    plugin: 'Ui',
    event,
    data,
    at,
  })

  it('follows the Ui events and counts the renders sent while dimmed', () => {
    const session = createSession()
    expect(session.snapshot.display).toEqual({ phase: null, dimmed: false, rendersWhileDimmed: 0 })
    session.push(ui('lifecycle', { phase: 'active' }, 1))
    session.push(render(1, 2))
    session.push(ui('display', { state: 'dimmed', updates: 'minute' }, 3))
    session.push(ui('lifecycle', { phase: 'inactive' }, 4))
    session.push(render(2, 5))
    session.push(render(3, 6))
    expect(session.snapshot.display).toEqual({
      phase: 'inactive',
      dimmed: true,
      rendersWhileDimmed: 2,
    })
    // Active means the screen is on, also without a display event.
    session.push(ui('lifecycle', { phase: 'active' }, 7))
    session.push(render(4, 8))
    expect(session.snapshot.display).toEqual({
      phase: 'active',
      dimmed: false,
      rendersWhileDimmed: 2,
    })
    session.push(ui('display', { state: 'other' }, 9))
    session.push(ui('lifecycle', { phase: 3 }, 10))
    expect(session.snapshot.display.phase).toBe('active')
  })
})
