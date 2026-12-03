/* eslint-disable no-console -- these tests exercise the console capture */
import { reportError, setErrorReporter } from '../report'
import {
  devtoolsEnabled,
  emitDevtools,
  onDevtoolsCommand,
  resetDevtools,
  toJsonSafe,
  TRANSPORT_MAX_BYTES,
} from './hook'
import type { DevtoolsEvent } from './protocol'

const g = globalThis as { __WEAR_DEV__?: boolean; __WEAR_DEVTOOLS__?: unknown }

afterEach(() => {
  resetDevtools()
  delete g.__WEAR_DEV__
  setErrorReporter()
})

describe('devtools hook (disabled)', () => {
  it('is disabled without the flag and for any value other than true', () => {
    expect(devtoolsEnabled()).toBe(false)
    ;(g as { __WEAR_DEV__: unknown }).__WEAR_DEV__ = 'true'
    expect(devtoolsEnabled()).toBe(false)
  })

  it('emits nothing, attaches nothing, and never calls handlers', () => {
    const handler = jest.fn()
    const off = onDevtoolsCommand('back', handler)
    emitDevtools({ type: 'log', level: 'info', message: 'x' })

    expect(g.__WEAR_DEVTOOLS__).toBeUndefined()
    expect(off()).toBeUndefined()
    expect(handler).not.toHaveBeenCalled()
  })
})

describe('devtools hook (enabled)', () => {
  beforeEach(() => {
    g.__WEAR_DEV__ = true
    // Attaches the global, as any runtime use in a dev build does.
    onDevtoolsCommand('requestSnapshot', () => undefined)
  })
  const hookOf = () =>
    g.__WEAR_DEVTOOLS__ as {
      version: number
      subscribe(l: (e: DevtoolsEvent) => void): () => void
      buffered(): DevtoolsEvent[]
      send(c: unknown): void
    }

  describe('bundle id', () => {
    const declared = globalThis as { __WEAR_BUNDLE_ID__?: unknown }
    afterEach(() => {
      delete declared.__WEAR_BUNDLE_ID__
    })
    const send = (): DevtoolsEvent[] => {
      emitDevtools({ type: 'hello', platform: 'x', protocolVersion: 1, schemaVersion: 1 })
      emitDevtools({ type: 'error', context: 'c', name: 'Error', message: 'm' })
      emitDevtools({ type: 'log', level: 'info', message: 'l' })
      return hookOf().buffered()
    }

    it('adds the id the bundle declares to hello and error events only', () => {
      declared.__WEAR_BUNDLE_ID__ = 'abc123'
      const [hello, error, log] = send() as unknown as { bundleId?: string }[]
      expect(hello.bundleId).toBe('abc123')
      expect(error.bundleId).toBe('abc123')
      expect('bundleId' in log).toBe(false)
    })

    it('leaves the events as they were when no id is declared or it is not a string', () => {
      let events = send() as unknown as object[]
      expect(events.every(event => !('bundleId' in event))).toBe(true)
      resetDevtools()
      g.__WEAR_DEV__ = true
      declared.__WEAR_BUNDLE_ID__ = 7
      onDevtoolsCommand('requestSnapshot', () => undefined)
      events = send() as unknown as object[]
      expect(events.every(event => !('bundleId' in event))).toBe(true)
    })
  })

  describe('build capabilities', () => {
    const declared = globalThis as { __WEAR_CAPABILITIES__?: unknown }
    afterEach(() => {
      delete declared.__WEAR_CAPABILITIES__
    })
    const hello = (): { capabilities?: unknown } => {
      emitDevtools({ type: 'hello', platform: 'x', protocolVersion: 1, schemaVersion: 1 })
      emitDevtools({ type: 'log', level: 'info', message: 'l' })
      const events = hookOf().buffered() as unknown as { capabilities?: unknown }[]
      expect('capabilities' in events[events.length - 1]).toBe(false)
      return events[events.length - 2]
    }

    it('adds the declared capabilities to hello, boolean entries only', () => {
      declared.__WEAR_CAPABILITIES__ = '{"health":true,"motion":false,"push":"yes"}'
      expect(hello().capabilities).toEqual({ health: true, motion: false })
    })

    it('adds nothing when the build declares none', () => {
      expect('capabilities' in hello()).toBe(false)
      declared.__WEAR_CAPABILITIES__ = 'health'
      expect('capabilities' in hello()).toBe(false)
      declared.__WEAR_CAPABILITIES__ = { health: true }
      expect('capabilities' in hello()).toBe(false)
    })
  })

  it('publishes the global, stamps events, and delivers to subscribers', () => {
    emitDevtools({ type: 'log', level: 'info', message: 'first' })
    const seen: DevtoolsEvent[] = []
    const off = hookOf().subscribe(event => seen.push(event))
    emitDevtools({ type: 'log', level: 'warn', message: 'second' })
    off()
    emitDevtools({ type: 'log', level: 'warn', message: 'third' })

    expect(hookOf().version).toBe(1)
    expect(seen).toHaveLength(1)
    expect(typeof seen[0].at).toBe('number')
    expect(
      hookOf()
        .buffered()
        .map(e => (e as { message: string }).message),
    ).toEqual(['first', 'second', 'third'])
  })

  it('keeps only the last 200 events', () => {
    for (let i = 0; i < 250; i++) {
      emitDevtools({ type: 'log', level: 'info', message: String(i) })
    }
    const buffered = hookOf().buffered()
    expect(buffered).toHaveLength(200)
    expect((buffered[0] as { message: string }).message).toBe('50')
  })

  it('routes send() to the registered handler until it is removed', () => {
    const handler = jest.fn()
    const off = onDevtoolsCommand('navigate', handler)
    hookOf().send({ type: 'navigate', screenId: 'detail' })
    hookOf().send({ type: 'unknown-command' })
    hookOf().send('garbage')
    off()
    hookOf().send({ type: 'navigate', screenId: 'again' })

    expect(handler).toHaveBeenCalledTimes(1)
    expect(handler).toHaveBeenCalledWith({ type: 'navigate', screenId: 'detail' })
  })

  it('reports a throwing command handler and keeps going', () => {
    const reporter = jest.fn()
    setErrorReporter(reporter)
    const after = jest.fn()
    onDevtoolsCommand('back', () => {
      throw new Error('boom')
    })
    onDevtoolsCommand('back', after)
    hookOf().send({ type: 'back' })

    expect(after).toHaveBeenCalled()
    expect(reporter).toHaveBeenCalledWith(expect.any(Error), 'devtools command "back"')
  })

  it('isolates a throwing subscriber without recursing', () => {
    const reporter = jest.fn()
    setErrorReporter(reporter)
    const good = jest.fn()
    let calls = 0
    hookOf().subscribe(() => {
      calls++
      throw new Error('subscriber failed')
    })
    hookOf().subscribe(good)

    expect(() => emitDevtools({ type: 'log', level: 'info', message: 'x' })).not.toThrow()

    // The log event and the error event the failure produced.
    expect(good).toHaveBeenCalledTimes(2)
    // One call for the log; the error event it caused hits the throwing
    // subscriber once more, and that second failure is dropped.
    expect(calls).toBe(2)
    expect(reporter).toHaveBeenCalledTimes(1)
  })

  it('emits an error event from reportError', () => {
    setErrorReporter(() => undefined)
    const seen: DevtoolsEvent[] = []
    hookOf().subscribe(event => seen.push(event))
    reportError(new TypeError('bad'), 'a context')

    expect(seen[0]).toMatchObject({
      type: 'error',
      context: 'a context',
      name: 'TypeError',
      message: 'bad',
    })
  })
})

describe('console capture', () => {
  const methods = ['debug', 'log', 'info', 'warn', 'error'] as const
  const originals = {} as Record<(typeof methods)[number], unknown>
  const calls = {} as Record<(typeof methods)[number], jest.Mock>
  const events = (): { level: string; message: string }[] =>
    (g.__WEAR_DEVTOOLS__ as { buffered(): DevtoolsEvent[] })
      .buffered()
      .filter(event => event.type === 'log') as unknown as { level: string; message: string }[]

  beforeEach(() => {
    for (const method of methods) {
      originals[method] = console[method]
      calls[method] = jest.fn()
      console[method] = calls[method] as never
    }
  })
  afterEach(() => {
    resetDevtools()
    for (const method of methods) {
      console[method] = originals[method] as never
    }
  })

  const enable = (): void => {
    g.__WEAR_DEV__ = true
    onDevtoolsCommand('requestSnapshot', () => undefined)
  }

  it('leaves console untouched in a release build', () => {
    const before = methods.map(method => console[method])
    onDevtoolsCommand('back', () => undefined)
    emitDevtools({ type: 'log', level: 'info', message: 'x' })
    reportError(new Error('x'), 'ctx')
    expect(methods.map(method => console[method])).toEqual(before)
    expect(g.__WEAR_DEVTOOLS__).toBeUndefined()
  })

  it('wraps once, runs the original and emits log events with mapped levels', () => {
    enable()
    enable()
    console.debug('d')
    console.log('l')
    console.info('i')
    console.warn('w')
    console.error('e')
    for (const method of methods) {
      expect(calls[method]).toHaveBeenCalledTimes(1)
    }
    expect(events().map(event => [event.level, event.message])).toEqual([
      ['debug', 'd'],
      ['info', 'l'],
      ['info', 'i'],
      ['warn', 'w'],
      ['error', 'e'],
    ])
  })

  it('formats strings as they are and other values as safe JSON, bounded in length', () => {
    enable()
    const cyclic: Record<string, unknown> = { a: 1 }
    cyclic.self = cyclic
    console.log('count', 3, { a: [1, 2] }, cyclic, null, undefined, new Error('bad'))
    expect(events()[0].message).toBe(
      'count 3 {"a":[1,2]} {"a":1,"self":"[Circular]"} null undefined Error: bad',
    )
    console.log('x'.repeat(5000))
    expect(events()[1].message.length).toBeLessThanOrEqual(2000)
  })

  it('does not publish again when a subscriber logs', () => {
    enable()
    const hook = g.__WEAR_DEVTOOLS__ as { subscribe(l: (e: DevtoolsEvent) => void): () => void }
    let seen = 0
    hook.subscribe(() => {
      seen++
      console.log('from subscriber')
    })
    console.log('one')
    expect(seen).toBe(1)
    expect(calls.log).toHaveBeenCalledTimes(2)
    expect(events()).toHaveLength(1)
  })

  it('keeps the app running when the console method throws', () => {
    enable()
    console.log = ((): never => {
      throw new Error('console broke')
    }) as never
    resetDevtools()
    enable()
    expect(() => console.log('x')).not.toThrow()
    expect(events()).toHaveLength(1)
  })

  it('restores the original methods on reset and passes stale wrappers through', () => {
    enable()
    const wrapped = console.log
    expect(wrapped).not.toBe(calls.log)
    resetDevtools()
    expect(console.log).toBe(calls.log)
    wrapped('late')
    expect(calls.log).toHaveBeenCalledWith('late')
    expect(g.__WEAR_DEVTOOLS__).toBeUndefined()
  })

  it('does not replace a console method another tool installed after the wrap', () => {
    enable()
    const later = jest.fn()
    console.log = later as never
    resetDevtools()
    expect(console.log).toBe(later)
  })

  it('is skipped when console does not exist', () => {
    const saved = globalThis.console
    delete (globalThis as { console?: unknown }).console
    try {
      expect(() => enable()).not.toThrow()
    } finally {
      globalThis.console = saved
    }
    expect(g.__WEAR_DEVTOOLS__).toBeDefined()
  })
})

describe('toJsonSafe', () => {
  it('drops functions and undefined, keeps plain data', () => {
    expect(toJsonSafe({ a: 1, f: () => 1, u: undefined, n: null, list: [1, () => 2] })).toEqual({
      a: 1,
      n: null,
      list: [1, null],
    })
  })

  it('marks cycles but keeps shared references', () => {
    const shared = { x: 1 }
    const cyclic: Record<string, unknown> = { a: shared, b: shared }
    cyclic.self = cyclic
    expect(toJsonSafe(cyclic)).toEqual({ a: { x: 1 }, b: { x: 1 }, self: '[Circular]' })
  })

  it('truncates past the depth limit', () => {
    expect(toJsonSafe({ a: { b: { c: 1 } } }, 2)).toEqual({ a: { b: '[Truncated]' } })
  })

  it('survives throwing getters and exotic values', () => {
    const hostile = {
      get bad(): never {
        throw new Error('no')
      },
      ok: 1,
    }
    const out = toJsonSafe({
      hostile,
      big: BigInt(5),
      nan: NaN,
      set: new Set([1]),
      map: new Map([['k', 1]]),
      err: new Error('e'),
    }) as Record<string, unknown>
    expect(out.hostile).toEqual({ bad: '[Unserializable]', ok: 1 })
    expect(out.big).toBe('5')
    expect(out.nan).toBe('NaN')
    expect(out.set).toEqual([1])
    expect(out.map).toEqual([['k', 1]])
    expect(out.err).toEqual({ name: 'Error', message: 'e' })
    expect(() => JSON.stringify(out)).not.toThrow()
  })
})

describe('device transport', () => {
  const host = globalThis as {
    __wearDevtoolsTransport?: unknown
    __wearDevtoolsCommand?: unknown
  }
  const posts: string[] = []
  const batches = (): DevtoolsEvent[][] => posts.map(text => JSON.parse(text) as DevtoolsEvent[])

  beforeEach(() => {
    jest.useFakeTimers()
    posts.length = 0
    g.__WEAR_DEV__ = true
  })
  afterEach(() => {
    jest.useRealTimers()
    delete host.__wearDevtoolsTransport
    delete host.__wearDevtoolsCommand
  })
  const install = (): void => {
    host.__wearDevtoolsTransport = { post: (json: string) => posts.push(json) }
  }
  const logEvent = (message: string): void =>
    emitDevtools({ type: 'log', level: 'info', message, at: 1 })

  it('does nothing without a transport global', () => {
    logEvent('a')
    jest.advanceTimersByTime(1000)
    expect(posts).toEqual([])
    expect(host.__wearDevtoolsCommand).toBeUndefined()
  })

  it('does nothing in a release build even when a transport exists', () => {
    delete g.__WEAR_DEV__
    install()
    logEvent('a')
    jest.advanceTimersByTime(1000)
    expect(posts).toEqual([])
    expect(host.__wearDevtoolsCommand).toBeUndefined()
  })

  it('replays the buffer first, then batches events at most every 100 ms', () => {
    logEvent('early')
    install()
    logEvent('one')
    logEvent('two')
    expect(posts).toEqual([])
    jest.advanceTimersByTime(99)
    expect(posts).toEqual([])
    jest.advanceTimersByTime(1)
    expect(posts).toHaveLength(1)
    expect(batches()[0].map(event => (event as { message: string }).message)).toEqual([
      'early',
      'one',
      'two',
    ])
    logEvent('three')
    jest.advanceTimersByTime(100)
    expect(posts).toHaveLength(2)
    expect(batches()[1]).toHaveLength(1)
    jest.advanceTimersByTime(1000)
    expect(posts).toHaveLength(2)
  })

  it('splits a batch that exceeds the size limit and keeps order', () => {
    install()
    const message = 'x'.repeat(10_000)
    for (let i = 0; i < 12; i++) {
      logEvent(`${i}:${message}`)
    }
    jest.advanceTimersByTime(100)
    expect(posts.length).toBeGreaterThan(1)
    for (const post of posts) {
      expect(Buffer.byteLength(post)).toBeLessThanOrEqual(TRANSPORT_MAX_BYTES)
    }
    const seen = batches()
      .flat()
      .map(event => Number((event as { message: string }).message.split(':')[0]))
    expect(seen).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11])
  })

  it('counts bytes, not characters, against the limit', () => {
    install()
    for (let i = 0; i < 3; i++) {
      logEvent('é'.repeat(15_000))
    }
    jest.advanceTimersByTime(100)
    expect(posts.length).toBeGreaterThan(1)
    for (const post of posts) {
      expect(Buffer.byteLength(post)).toBeLessThanOrEqual(TRANSPORT_MAX_BYTES)
    }
  })

  it('replaces an event that is too large on its own by a warning', () => {
    install()
    logEvent('before')
    emitDevtools({ type: 'log', level: 'info', message: 'y'.repeat(60_000), at: 5 })
    logEvent('after')
    jest.advanceTimersByTime(100)
    const events = batches().flat() as { type: string; level?: string; message: string }[]
    expect(events.map(event => event.type)).toEqual(['log', 'log', 'log'])
    expect(events[1].level).toBe('warn')
    expect(events[1].message).toMatch(/dropped a "log" event of \d+ bytes/)
    expect(events[2].message).toBe('after')
  })

  it('passes one command or an array of commands to send', () => {
    install()
    const seen: unknown[] = []
    onDevtoolsCommand('requestSnapshot', command => seen.push(command))
    onDevtoolsCommand('back', command => seen.push(command))
    const receive = host.__wearDevtoolsCommand as (json: string) => void
    receive('{"type":"requestSnapshot"}')
    receive('[{"type":"back"},{"type":"requestSnapshot"},{"nope":1}]')
    receive('not json')
    receive('null')
    expect(seen).toEqual([
      { type: 'requestSnapshot' },
      { type: 'back' },
      { type: 'requestSnapshot' },
    ])
  })

  it('answers a command with events in the next batch', () => {
    install()
    onDevtoolsCommand('requestSnapshot', () => logEvent('snapshot'))
    ;(host.__wearDevtoolsCommand as (json: string) => void)('{"type":"requestSnapshot"}')
    jest.advanceTimersByTime(100)
    expect(batches().flat()).toHaveLength(1)
  })

  it('survives a throwing transport', () => {
    host.__wearDevtoolsTransport = {
      post: () => {
        throw new Error('down')
      },
    }
    logEvent('a')
    expect(() => jest.advanceTimersByTime(100)).not.toThrow()
  })

  it('ignores a transport without post', () => {
    host.__wearDevtoolsTransport = {}
    logEvent('a')
    jest.advanceTimersByTime(100)
    expect(host.__wearDevtoolsCommand).toBeUndefined()
  })

  it('stops on reset: no timers, no commands, no further posts', () => {
    install()
    logEvent('a')
    resetDevtools()
    jest.advanceTimersByTime(1000)
    expect(posts).toEqual([])
    expect(host.__wearDevtoolsCommand).toBeUndefined()
    expect(jest.getTimerCount()).toBe(0)
  })

  it('connects again to a new transport after a reset', () => {
    install()
    resetDevtools()
    install()
    logEvent('again')
    jest.advanceTimersByTime(100)
    expect(posts).toHaveLength(1)
  })
})
