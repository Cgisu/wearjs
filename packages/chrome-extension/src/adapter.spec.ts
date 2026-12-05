import * as vm from 'vm'
import type { DevtoolsEvent } from '@wearjs/core/devtools'
import { chromeThemeScheme, createExtensionAdapter, sessionLabel } from './adapter'
import type { EvalException, ExtensionApi } from './adapter'
import { BRIDGE_GLOBAL, NO_EDITOR_MESSAGE, QUEUE_LIMIT } from './bridge'

const event = (n: number): DevtoolsEvent => ({
  type: 'log',
  level: 'info',
  message: `m${n}`,
  at: n,
})

/** A page: a vm context with an optional fake hook and preview page. */
const createPage = () => {
  let context = vm.createContext({})
  const hookSource = `
    globalThis.__WEAR_DEVTOOLS__ = (function () {
      var listeners = [], past = [], sent = [];
      return {
        version: 1, sent: sent, listeners: listeners,
        subscribe: function (l) { listeners.push(l); return function () { listeners.splice(listeners.indexOf(l), 1); }; },
        buffered: function () { return past.slice(); },
        send: function (c) { sent.push(c); },
        emit: function (e) { past.push(e); listeners.slice().forEach(function (l) { l(e); }); }
      };
    })();`
  const pageSource = `
    globalThis.__WEAR_PAGE__ = (function () {
      var picks = [], marks = [], bound = 0;
      return { marks: marks, bound: function () { return bound; }, pick: function (p) { picks.forEach(function (l) { l(p); }); },
        preview: { highlight: function (p) { marks.push(p); } },
        onPick: function (l) { bound++; picks.push(l); return function () {}; } };
    })();`
  return {
    install: () => void vm.runInContext(hookSource, context),
    installPage: () => void vm.runInContext(pageSource, context),
    run: <T>(code: string): T => vm.runInContext(code, context) as T,
    emit: (e: DevtoolsEvent) =>
      vm.runInContext(`__WEAR_DEVTOOLS__.emit(${JSON.stringify(e)})`, context),
    eval: (expression: string) => vm.runInContext(expression, context),
    reload: () => {
      context = vm.createContext({})
    },
  }
}

const setup = (options: { failEval?: () => EvalException | null | Error } = {}) => {
  const page = createPage()
  const navigated = new Set<(url: string) => void>()
  const expressions: string[] = []
  const api: ExtensionApi = {
    eval(expression, callback) {
      expressions.push(expression)
      const failure = options.failEval?.()
      if (failure instanceof Error) {
        throw failure
      }
      if (failure) {
        callback(undefined, failure)
        return
      }
      callback(page.eval(expression), { isError: false, isException: false })
    },
    onNavigated: {
      addListener: l => void navigated.add(l),
      removeListener: l => void navigated.delete(l),
    },
    themeName: 'dark',
  }
  const events: DevtoolsEvent[] = []
  const resets: number[] = []
  const problems: (string | null)[] = []
  const adapter = createExtensionAdapter({
    api,
    onReset: () => resets.push(1),
    onProblem: m => problems.push(m),
  })
  const connect = () => adapter.connect(e => events.push(e))
  const tick = (ms = 250) => jest.advanceTimersByTime(ms)
  const installs = () => expressions.filter(e => e.includes('opts.limit')).length
  return {
    page,
    adapter,
    api,
    navigated,
    expressions,
    events,
    resets,
    problems,
    connect,
    tick,
    installs,
  }
}

beforeEach(() => jest.useFakeTimers())
afterEach(() => jest.useRealTimers())

describe('bridge install and replay', () => {
  it('installs once, reports no-hook, then picks up a late hook and replays buffered events once', () => {
    const t = setup()
    const connection = t.connect()
    expect(t.installs()).toBe(1)
    t.tick(1)
    expect(t.events).toEqual([])
    expect(Object.keys(t.page.run<object>('globalThis')).filter(k => k.startsWith('__'))).toEqual([
      BRIDGE_GLOBAL,
    ])

    t.page.install()
    t.page.emit(event(1))
    t.page.emit(event(2))
    t.tick(1000)
    expect(t.events.map(e => e.at)).toEqual([1, 2])
    // The subscription is single: a new event arrives once, in order.
    t.page.emit(event(3))
    t.page.emit(event(4))
    t.tick(1000)
    expect(t.events.map(e => e.at)).toEqual([1, 2, 3, 4])
    expect(t.page.run<number>('__WEAR_DEVTOOLS__.listeners.length')).toBe(1)
    expect(t.installs()).toBe(1)
    connection.disconnect()
  })

  it('leaves at most one global of its own', () => {
    const t = setup()
    t.page.install()
    t.connect()
    t.tick(1)
    const names = t.page.run<string[]>('Object.keys(globalThis)')
    expect(names.filter(n => n !== '__WEAR_DEVTOOLS__')).toEqual([BRIDGE_GLOBAL])
  })

  it('drops the oldest events beyond the bound and reports how many', () => {
    const t = setup()
    t.page.install()
    t.connect()
    t.tick(1)
    for (let i = 0; i < QUEUE_LIMIT + 5; i++) {
      t.page.emit(event(i))
    }
    t.tick(1000)
    const delivered = t.events
    expect(delivered[0]).toMatchObject({ type: 'log', level: 'warn' })
    expect((delivered[0] as { message: string }).message).toContain('5 protocol events')
    expect(delivered).toHaveLength(QUEUE_LIMIT + 1)
    expect(delivered[1]?.at).toBe(5)
    expect(delivered[delivered.length - 1]?.at).toBe(QUEUE_LIMIT + 4)
  })
})

describe('send', () => {
  it('delivers the exact command, including hostile strings', () => {
    const t = setup()
    t.page.install()
    const connection = t.connect()
    t.tick(1)
    const command = {
      type: 'setState' as const,
      partial: {
        text: 'quote " single \' backslash \\ </script> new\nline     ${x} `tick`',
        ['__proto__']: { polluted: true },
        n: [1, null, { deep: 'x' }],
      },
    }
    // JSON.parse keeps `__proto__` as an own key; build the same shape here.
    const exact = JSON.parse(JSON.stringify(command)) as typeof command
    connection.send(exact)
    const sent = t.page.run<string>('JSON.stringify(__WEAR_DEVTOOLS__.sent)')
    expect(JSON.parse(sent)).toEqual([JSON.parse(JSON.stringify(exact))])
    expect(t.page.run<boolean>('Object.prototype.polluted === undefined')).toBe(true)
    expect(t.page.run<string>('__WEAR_DEVTOOLS__.sent[0].partial.text')).toBe(command.partial.text)
    connection.disconnect()
  })

  it('does nothing without a hook or after disconnect', () => {
    const t = setup()
    const connection = t.connect()
    expect(() => connection.send({ type: 'back' })).not.toThrow()
    connection.disconnect()
    const before = t.expressions.length
    connection.send({ type: 'back' })
    expect(t.expressions.length).toBe(before)
  })
})

describe('navigation', () => {
  it('resets, reinstalls the bridge and resumes', () => {
    const t = setup()
    t.page.install()
    t.connect()
    t.page.emit(event(1))
    t.tick(1)
    expect(t.events.map(e => e.at)).toEqual([1])

    t.page.reload()
    t.page.install()
    t.page.emit(event(10))
    for (const listener of Array.from(t.navigated)) {
      listener('https://example.test/next')
    }
    expect(t.resets).toHaveLength(1)
    t.tick(1)
    expect(t.installs()).toBe(2)
    expect(t.events.map(e => e.at)).toEqual([1, 10])
    t.page.emit(event(11))
    t.tick(1000)
    expect(t.events.map(e => e.at)).toEqual([1, 10, 11])
  })

  it('reinstalls when the bridge is missing without a navigation event', () => {
    const t = setup()
    t.page.install()
    t.connect()
    t.tick(1)
    t.page.reload()
    t.page.install()
    t.page.emit(event(7))
    t.tick(1000)
    t.tick(1000)
    expect(t.events.map(e => e.at)).toEqual([7])
  })
})

describe('highlight and pick', () => {
  it('calls the preview when the page exposes it and is silent otherwise', () => {
    const t = setup()
    t.connect()
    expect(() => t.adapter.highlight?.('root.0')).not.toThrow()
    t.page.installPage()
    t.adapter.highlight?.('root.0')
    t.adapter.highlight?.(null)
    expect(t.page.run<string>('JSON.stringify(__WEAR_PAGE__.marks)')).toBe('["root.0",null]')
  })

  it("prefers the page's own highlight, which covers every frame on show", () => {
    const t = setup()
    t.connect()
    t.page.installPage()
    t.page.run(
      '__WEAR_PAGE__.pageMarks = []; __WEAR_PAGE__.highlight = function (p) { __WEAR_PAGE__.pageMarks.push(p) }',
    )
    t.adapter.highlight?.('body.1')
    expect(t.page.run<string>('JSON.stringify(__WEAR_PAGE__.pageMarks)')).toBe('["body.1"]')
    expect(t.page.run<string>('JSON.stringify(__WEAR_PAGE__.marks)')).toBe('[]')
  })

  it('registers one page-side listener and delivers picked paths through the poll', () => {
    const t = setup()
    const picked: string[] = []
    t.connect()
    const stop = t.adapter.onPreviewSelect?.(p => picked.push(p))
    t.tick(1)
    expect(picked).toEqual([])
    t.page.installPage()
    t.tick(1000)
    t.tick(1000)
    expect(t.page.run<number>('__WEAR_PAGE__.bound()')).toBe(1)
    t.page.run('__WEAR_PAGE__.pick("a.b")')
    t.page.run('__WEAR_PAGE__.pick("a.c")')
    t.tick(1000)
    expect(picked).toEqual(['a.b', 'a.c'])
    expect(t.page.run<number>('__WEAR_PAGE__.bound()')).toBe(1)
    stop?.()
    t.page.run('__WEAR_PAGE__.pick("z")')
    t.tick(1000)
    expect(picked).toEqual(['a.b', 'a.c'])
  })

  it('never binds a pick listener when nobody listens', () => {
    const t = setup()
    t.page.installPage()
    t.connect()
    t.tick(1000)
    expect(t.page.run<number>('__WEAR_PAGE__.bound()')).toBe(0)
  })
})

describe('errors, polling and lifecycle', () => {
  it('keeps polling through eval errors and reports a problem after repeated failures', () => {
    let failing = true
    const t = setup({ failEval: () => (failing ? { isException: true, value: 'boom' } : null) })
    t.page.install()
    t.connect()
    t.tick(1)
    for (let i = 0; i < 5; i++) {
      t.tick(1000)
    }
    expect(t.problems).toHaveLength(1)
    expect(t.problems[0]).toContain('boom')
    failing = false
    t.page.emit(event(1))
    t.tick(1000)
    t.tick(1000)
    expect(t.events.map(e => e.at)).toEqual([1])
    expect(t.problems[t.problems.length - 1]).toBeNull()
  })

  it('survives eval throwing and unparsable replies', () => {
    let mode: 'throw' | 'ok' = 'throw'
    const t = setup({ failEval: () => (mode === 'throw' ? new Error('closed') : null) })
    t.page.install()
    expect(() => t.connect()).not.toThrow()
    t.tick(3000)
    mode = 'ok'
    t.page.emit(event(1))
    t.tick(3000)
    expect(t.events.map(e => e.at)).toEqual([1])
  })

  it('polls fast while events arrive and slowly when idle', () => {
    const t = setup()
    t.page.install()
    t.connect()
    t.tick(1)
    const polls = () => t.expressions.filter(e => e.includes('drain')).length
    t.tick(1000)
    const first = polls()
    for (let i = 0; i < 8; i++) {
      t.page.emit(event(i))
      t.tick(250)
    }
    expect(polls() - first).toBeGreaterThanOrEqual(5)
    t.tick(250)
    const idleStart = polls()
    t.tick(5000)
    expect(polls() - idleStart).toBeLessThanOrEqual(6)
  })

  it('stops every timer and listener on disconnect', () => {
    const t = setup()
    t.page.install()
    const connection = t.connect()
    t.tick(1)
    connection.disconnect()
    expect(t.navigated.size).toBe(0)
    expect(jest.getTimerCount()).toBe(0)
    const before = t.expressions.length
    t.tick(10000)
    expect(t.expressions.length).toBe(before)
  })

  it('maps the theme and keeps storage usable without localStorage', () => {
    const t = setup()
    expect(t.adapter.colorScheme).toBe('dark')
    t.adapter.storage.set('k', 'v')
    expect(t.adapter.storage.get('k')).toBe('v')
    expect(t.adapter.storage.get('missing')).toBeNull()
  })
})

describe('theme', () => {
  it('maps DevTools theme names', () => {
    expect(chromeThemeScheme('dark')).toBe('dark')
    expect(chromeThemeScheme('default')).toBe('light')
    expect(chromeThemeScheme(undefined)).toBe('light')
  })

  it('follows theme changes through one DevTools handler shared by all listeners', () => {
    const t = setup()
    const handlers: ((name: string) => void)[] = []
    t.api.setThemeChangeHandler = handler => void handlers.push(handler)
    const first: string[] = []
    const second: string[] = []
    const stopFirst = t.adapter.onColorSchemeChange?.(scheme => first.push(scheme))
    t.adapter.onColorSchemeChange?.(scheme => second.push(scheme))
    expect(handlers).toHaveLength(1)
    handlers[0]('default')
    stopFirst?.()
    handlers[0]('dark')
    expect(first).toEqual(['light'])
    expect(second).toEqual(['light', 'dark'])
  })

  it('keeps the opening theme when DevTools has no change handler', () => {
    const t = setup()
    const seen: string[] = []
    expect(() => t.adapter.onColorSchemeChange?.(scheme => seen.push(scheme))).not.toThrow()
    expect(seen).toEqual([])
  })
})

describe('presence of an app', () => {
  const withPresence = () => {
    const t = setup()
    const seen: boolean[] = []
    const adapter = createExtensionAdapter({
      api: t.api,
      onPresence: present => seen.push(present),
      absentAfter: 2,
    })
    return { ...t, adapter, seen, connect: () => adapter.connect(() => undefined) }
  }

  it('reports an app once the hook is found and no app after polls without it', () => {
    const t = withPresence()
    t.connect()
    t.tick(1)
    expect(t.seen).toEqual([])
    t.tick(1000)
    expect(t.seen).toEqual([false])
    t.tick(1000)
    expect(t.seen).toEqual([false])
    t.page.install()
    t.tick(1000)
    expect(t.seen).toEqual([false, true])
  })

  it('counts again from a navigation', () => {
    const t = withPresence()
    t.page.install()
    t.connect()
    t.tick(1)
    expect(t.seen).toEqual([true])
    t.page.reload()
    t.navigated.forEach(listener => listener('http://other.test/'))
    t.tick(1)
    expect(t.seen).toEqual([true])
    t.tick(1000)
    expect(t.seen).toEqual([true, false])
  })
})

/** Let the page's promise jobs run. */
const flush = async (): Promise<void> => {
  for (let i = 0; i < 10; i++) {
    await Promise.resolve()
  }
}

describe('source positions and the editor through the page', () => {
  const pageWithServer = `
    globalThis.__WEAR_PAGE__ = {
      asked: [], opened: [], device: [],
      resolveFrames: function (positions) {
        this.asked.push(positions);
        return Promise.resolve(positions.map(function (p) {
          return p.line === 1 ? { file: 'app/app.js', line: 12, column: 5, name: 'onTap', inProject: true } : null;
        }));
      },
      resolveDeviceFrames: function (session, positions, script) {
        this.device.push({ session: session, script: script, positions: positions });
        return Promise.resolve(positions.map(function () { return { file: 'app/app.js', line: 3, inProject: true }; }));
      },
      openInEditor: function (file, line, column) {
        this.opened.push([file, line, column]);
        return Promise.resolve(file === 'missing.js' ? { message: 'No editor is set up.' } : undefined);
      }
    };`

  it('maps frames of the page app through the dev page and keeps the order of the answer', async () => {
    const t = setup()
    t.connect()
    t.page.install()
    t.page.run(pageWithServer)
    t.tick(1)
    const answer = t.adapter.resolveFrames?.([
      { file: 'http://h/__wear/app.js', line: 1, column: 2 },
      { file: 'http://h/__wear/app.js', line: 9, column: 2 },
    ])
    await flush()
    t.tick(250)
    await expect(answer).resolves.toEqual([
      { file: 'app/app.js', line: 12, column: 5, name: 'onTap', inProject: true },
      null,
    ])
    expect(t.page.run<unknown[]>('__WEAR_PAGE__.asked')).toEqual([
      [
        { file: 'http://h/__wear/app.js', line: 1, column: 2 },
        { file: 'http://h/__wear/app.js', line: 9, column: 2 },
      ],
    ])
  })

  it('leaves frames as printed on a page that cannot map them', async () => {
    const t = setup()
    t.connect()
    t.page.install()
    t.tick(1)
    const answer = t.adapter.resolveFrames?.([{ file: 'http://h/app.js', line: 1, column: 1 }])
    await flush()
    t.tick(250)
    await expect(answer).resolves.toEqual([undefined])
  })

  it('opens the editor through the dev page and passes its message on', async () => {
    const t = setup()
    t.connect()
    t.page.install()
    t.page.run(pageWithServer)
    t.tick(1)
    const opened = t.adapter.openInEditor?.('app/app.js', 12, 5)
    const refused = t.adapter.openInEditor?.('missing.js', 1)
    await flush()
    t.tick(250)
    await expect(opened).resolves.toBeUndefined()
    await expect(refused).resolves.toEqual({ message: 'No editor is set up.' })
    expect(t.page.run<unknown[]>('__WEAR_PAGE__.opened')).toEqual([
      ['app/app.js', 12, 5],
      ['missing.js', 1, undefined],
    ])
  })

  it('says why on a page without a dev server, and after the page went away', async () => {
    const t = setup()
    const connection = t.connect()
    t.page.install()
    t.tick(1)
    const answer = t.adapter.openInEditor?.('app/app.js', 1)
    await flush()
    t.tick(250)
    await expect(answer).resolves.toEqual({ message: NO_EDITOR_MESSAGE })
    connection.disconnect()
    await expect(t.adapter.openInEditor?.('app/app.js', 1)).resolves.toEqual({
      message: NO_EDITOR_MESSAGE,
    })
  })
})

describe('device sessions through the dev page', () => {
  /** The dev page's session list and relay, with a fake EventSource and fetch. */
  const devicePage = `
    globalThis.sources = [];
    globalThis.posts = [];
    globalThis.EventSource = function (url) {
      this.url = url; this.closed = false; sources.push(this);
      this.close = function () { this.closed = true; };
    };
    globalThis.fetch = function (url, init) { posts.push({ url: url, init: init }); return Promise.resolve({ ok: true }); };
    globalThis.listed = [{ id: 's1', platform: 'wearos', name: 'Pixel Watch', status: 'connected', connectedAt: 1 }];
    globalThis.__WEAR_DEV_SESSIONS__ = {
      list: function () { return listed.slice(); },
      eventsUrl: function (id) { return '/events?token=t&session=' + id; },
      commandsUrl: function (id) { return '/commands?token=t&session=' + id; }
    };
    globalThis.deliver = function (event) {
      var source = sources[sources.length - 1];
      source.onmessage({ data: JSON.stringify(event) });
    };`

  const deviceSetup = () => {
    const page = createPage()
    const navigated = new Set<(url: string) => void>()
    const api: ExtensionApi = {
      eval(expression, callback) {
        callback(page.eval(expression), { isError: false, isException: false })
      },
      onNavigated: {
        addListener: l => void navigated.add(l),
        removeListener: l => void navigated.delete(l),
      },
    }
    const events: DevtoolsEvent[] = []
    const resets: number[] = []
    const targets: [string[], string | null][] = []
    const lost: (string | undefined)[] = []
    const adapter = createExtensionAdapter({
      api,
      onReset: () => resets.push(1),
      onTargets: (sessions, selected) => targets.push([sessions.map(s => s.id), selected]),
      onTargetLost: session => lost.push(session?.name),
    })
    const connection = adapter.connect(e => events.push(e))
    page.install()
    page.installPage()
    page.run(devicePage)
    jest.advanceTimersByTime(1)
    return { page, adapter, connection, events, resets, targets, lost, navigated }
  }

  it('lists the sessions of the page and labels them as the page does', () => {
    const t = deviceSetup()
    expect(t.targets).toEqual([[['s1'], null]])
    expect(
      sessionLabel({ id: 's1', platform: 'wearos', name: 'Pixel Watch', status: 'connected' }),
    ).toBe('wearos · Pixel Watch (connected)')
    expect(sessionLabel({ id: 's2', platform: 'watchos', status: 'idle' })).toBe(
      'watchos · s2 (idle)',
    )
  })

  it('follows a session: its events instead of the page app, commands to its relay', async () => {
    const t = deviceSetup()
    t.page.emit(event(1))
    t.adapter.attach('s1')
    expect(t.resets).toEqual([1])
    expect(t.targets[t.targets.length - 1]).toEqual([['s1'], 's1'])
    jest.advanceTimersByTime(250)
    expect(t.page.run<string>('sources[0].url')).toBe('/events?token=t&session=s1')
    t.page.run(
      "deliver({ type: 'hello', platform: 'wearos', protocolVersion: 1, schemaVersion: 1, bundleId: 'b7', at: 5 })",
    )
    t.page.emit(event(6))
    jest.advanceTimersByTime(1000)
    expect(t.events.map(e => [e.type, e.at])).toEqual([['hello', 5]])

    t.connection.send({ type: 'back' })
    const posts = t.page.run<{ url: string; init: { body: string } }[]>('posts')
    const back = posts.find(post => JSON.parse(post.init.body).type === 'back')
    expect(back?.url).toBe('/commands?token=t&session=s1')
    expect(JSON.parse(back?.init.body ?? '')).toEqual({ type: 'back' })
    expect(t.page.run<unknown[]>('__WEAR_DEVTOOLS__.sent')).toEqual([])

    // Frames of the session's script are mapped through it, with the script of its hello.
    t.page.run(
      '__WEAR_PAGE__.resolveDeviceFrames = function (s, p, script) { __WEAR_PAGE__.deviceAsk = [s, script, p]; return Promise.resolve([null]) }',
    )
    const answer = t.adapter.resolveFrames?.([{ file: 'app.js', line: 4 }])
    await flush()
    jest.advanceTimersByTime(250)
    await expect(answer).resolves.toEqual([null])
    expect(t.page.run<unknown[]>('__WEAR_PAGE__.deviceAsk')).toEqual([
      's1',
      'b7',
      [{ file: 'app.js', line: 4 }],
    ])
  })

  it("sends a session's commands through the dev page's own fetch when the page offers it", () => {
    const t = deviceSetup()
    // The dev page's global fetch is the app's; the page lists its own beside the sessions.
    t.page.run(
      'globalThis.ownPosts = []; __WEAR_DEV_SESSIONS__.fetch = function (url, init) { ownPosts.push({ url: url, init: init }); return Promise.resolve({ ok: true }); };',
    )
    t.adapter.attach('s1')
    jest.advanceTimersByTime(250)
    t.connection.send({ type: 'back' })
    const own = t.page.run<{ url: string; init: { body: string } }[]>('ownPosts')
    expect(own.map(post => [post.url, JSON.parse(post.init.body).type])).toContainEqual([
      '/commands?token=t&session=s1',
      'back',
    ])
    expect(t.page.run<unknown[]>('posts')).toEqual([])
  })

  it('outlines and picks only while the page shows the same target', () => {
    const t = deviceSetup()
    const picked: string[] = []
    t.adapter.onPreviewSelect?.(p => picked.push(p))
    t.adapter.attach('s1')
    jest.advanceTimersByTime(250)
    t.adapter.highlight?.('body.1')
    expect(t.page.run<string[]>('__WEAR_PAGE__.marks')).toEqual([])
    t.page.run('__WEAR_PAGE__.pick("body.2")')
    t.page.run("__WEAR_PAGE__.target = { kind: 'device', session: { id: 's1' } }")
    t.adapter.highlight?.('body.3')
    t.page.run('__WEAR_PAGE__.pick("body.4")')
    jest.advanceTimersByTime(1000)
    expect(t.page.run<string[]>('__WEAR_PAGE__.marks')).toEqual(['body.3'])
    expect(picked).toEqual(['body.4'])
  })

  it('asks for a snapshot when no hello comes after a change of target', () => {
    const t = deviceSetup()
    // The device says hello at once: nothing is asked.
    t.adapter.attach('s1')
    t.page.run(
      "deliver({ type: 'hello', platform: 'wearos', protocolVersion: 1, schemaVersion: 1, at: 5 })",
    )
    jest.advanceTimersByTime(1000)
    const asked = () =>
      t.page
        .run<{ init: { body: string } }[]>('posts')
        .filter(post => JSON.parse(post.init.body).type === 'requestSnapshot')
    expect(asked()).toEqual([])
    // Back to the page: its hook replays a buffer without a hello, so the panel asks.
    t.adapter.attach(null)
    jest.advanceTimersByTime(1000)
    expect(t.page.run<unknown[]>('__WEAR_DEVTOOLS__.sent')).toEqual([{ type: 'requestSnapshot' }])
    // The session list goes out again after a change of target.
    t.page.run('__wearDevtoolsBridge.follow(null)')
    expect(
      t.page.run<string>('JSON.parse(__wearDevtoolsBridge.drain()).sessions.map(s => s.id).join()'),
    ).toBe('s1')
  })

  it('starts over when the app on the device starts again, and returns to the page when it is gone', () => {
    const t = deviceSetup()
    t.adapter.attach('s1')
    jest.advanceTimersByTime(250)
    t.page.run('listed[0].connectedAt = 2')
    jest.advanceTimersByTime(1000)
    expect(t.resets).toEqual([1, 1])
    expect(t.page.run<number>('sources.length')).toBe(2)
    expect(t.page.run<boolean>('sources[0].closed')).toBe(true)

    t.page.run('listed.length = 0')
    jest.advanceTimersByTime(1000)
    expect(t.lost).toEqual(['Pixel Watch'])
    expect(t.resets).toEqual([1, 1, 1])
    expect(t.targets[t.targets.length - 1]).toEqual([[], null])
    expect(t.page.run<boolean>('sources[1].closed')).toBe(true)
    t.page.emit(event(9))
    jest.advanceTimersByTime(1000)
    expect(t.events.map(e => e.at)).toContain(9)
  })

  it('forgets the sessions after a navigation', () => {
    const t = deviceSetup()
    t.adapter.attach('s1')
    t.navigated.forEach(listener => listener('http://other/'))
    expect(t.targets[t.targets.length - 1]).toEqual([[], null])
  })
})
