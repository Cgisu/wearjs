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
