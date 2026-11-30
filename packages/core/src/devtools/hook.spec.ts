/* eslint-disable no-console -- these tests exercise the console capture */
import { reportError, setErrorReporter } from '../report'
import { devtoolsEnabled, emitDevtools, onDevtoolsCommand, resetDevtools, toJsonSafe } from './hook'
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
