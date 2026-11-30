import type { DevtoolsCommand, DevtoolsEvent, DevtoolsGlobalHook } from '@wearjs/core/devtools'
import { createPageHookAdapter, createReplayAdapter, createStorage } from './host'

const g = globalThis as { __WEAR_DEVTOOLS__?: DevtoolsGlobalHook }

const event = (n: number): DevtoolsEvent => ({
  type: 'log',
  level: 'info',
  message: `m${n}`,
  at: n,
})

const makeHook = (buffer: DevtoolsEvent[] = []) => {
  const listeners = new Set<(event: DevtoolsEvent) => void>()
  const sent: DevtoolsCommand[] = []
  const hook: DevtoolsGlobalHook = {
    version: 1,
    subscribe: listener => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    buffered: () => buffer.slice(),
    send: command => {
      sent.push(command)
    },
  }
  return { hook, listeners, sent, emit: (e: DevtoolsEvent) => listeners.forEach(l => l(e)) }
}

describe('page hook adapter', () => {
  beforeEach(() => jest.useFakeTimers())
  afterEach(() => {
    jest.useRealTimers()
    delete g.__WEAR_DEVTOOLS__
  })

  it('attaches to a hook that appears after connect, replays the buffer once and follows', () => {
    const adapter = createPageHookAdapter({ retryDelayMs: 100, maxAttempts: 10 })
    const received: number[] = []
    const connection = adapter.connect(e => received.push(e.at))
    jest.advanceTimersByTime(250)
    expect(received).toEqual([])

    const { hook, emit, listeners } = makeHook([event(1), event(2)])
    g.__WEAR_DEVTOOLS__ = hook
    jest.advanceTimersByTime(100)
    expect(received).toEqual([1, 2])
    expect(listeners.size).toBe(1)

    jest.advanceTimersByTime(1000)
    expect(received).toEqual([1, 2])
    emit(event(3))
    expect(received).toEqual([1, 2, 3])
    connection.disconnect()
  })

  it('attaches at once when the hook is already there', () => {
    const { hook } = makeHook([event(1)])
    g.__WEAR_DEVTOOLS__ = hook
    const received: number[] = []
    createPageHookAdapter().connect(e => received.push(e.at))
    expect(received).toEqual([1])
  })

  it('forwards commands and stops after disconnect', () => {
    const { hook, sent, emit, listeners } = makeHook()
    g.__WEAR_DEVTOOLS__ = hook
    const received: number[] = []
    const connection = createPageHookAdapter().connect(e => received.push(e.at))

    connection.send({ type: 'back' })
    expect(sent).toEqual([{ type: 'back' }])

    connection.disconnect()
    connection.send({ type: 'requestSnapshot' })
    emit(event(5))
    expect(sent).toHaveLength(1)
    expect(received).toEqual([])
    expect(listeners.size).toBe(0)
  })

  it('stops looking after disconnect and after the attempt limit', () => {
    const early = createPageHookAdapter({ retryDelayMs: 100, maxAttempts: 3 })
    const received: number[] = []
    const connection = early.connect(e => received.push(e.at))
    connection.disconnect()
    g.__WEAR_DEVTOOLS__ = makeHook([event(1)]).hook
    jest.advanceTimersByTime(1000)
    expect(received).toEqual([])
    expect(jest.getTimerCount()).toBe(0)

    delete g.__WEAR_DEVTOOLS__
    const late = createPageHookAdapter({ retryDelayMs: 100, maxAttempts: 3 })
    late.connect(e => received.push(e.at))
    jest.advanceTimersByTime(1000)
    expect(jest.getTimerCount()).toBe(0)
    g.__WEAR_DEVTOOLS__ = makeHook([event(2)]).hook
    jest.advanceTimersByTime(1000)
    expect(received).toEqual([])
  })

  it('passes the optional features through', () => {
    const highlight = jest.fn()
    const adapter = createPageHookAdapter({ highlight, colorScheme: 'dark' })
    adapter.highlight?.('body.0')
    expect(highlight).toHaveBeenCalledWith('body.0')
    expect(adapter.colorScheme).toBe('dark')
    expect(adapter.openInEditor).toBeUndefined()
  })
})

describe('storage', () => {
  afterEach(() => {
    delete (globalThis as { localStorage?: unknown }).localStorage
  })

  it('works without localStorage', () => {
    const storage = createStorage()
    expect(storage.get('tab')).toBeNull()
    storage.set('tab', 'console')
    expect(storage.get('tab')).toBe('console')
  })

  it('uses localStorage under a prefix and survives one that throws', () => {
    const data = new Map<string, string>()
    ;(globalThis as { localStorage?: unknown }).localStorage = {
      getItem: (key: string) => data.get(key) ?? null,
      setItem: (key: string, value: string) => data.set(key, value),
    }
    const storage = createStorage('p:')
    storage.set('tab', 'tree')
    expect(data.get('p:tab')).toBe('tree')
    expect(createStorage('p:').get('tab')).toBe('tree')
    ;(globalThis as { localStorage?: unknown }).localStorage = {
      getItem: () => {
        throw new Error('blocked')
      },
      setItem: () => {
        throw new Error('blocked')
      },
    }
    const blocked = createStorage('p:')
    blocked.set('tab', 'console')
    expect(blocked.get('tab')).toBe('console')
  })
})

describe('replay adapter', () => {
  it('feeds the recorded events on connect and records commands', () => {
    const adapter = createReplayAdapter([event(1), event(2)])
    const received: number[] = []
    const connection = adapter.connect(e => received.push(e.at))
    expect(received).toEqual([1, 2])

    connection.send({ type: 'back' })
    connection.send({ type: 'requestSnapshot' })
    expect(adapter.commands).toEqual([{ type: 'back' }, { type: 'requestSnapshot' }])
  })

  it('delivers the events a responder returns and stops after disconnect', () => {
    const adapter = createReplayAdapter([], { respond: () => [event(9)] })
    const received: number[] = []
    const connection = adapter.connect(e => received.push(e.at))
    connection.send({ type: 'back' })
    expect(received).toEqual([9])
    connection.disconnect()
    connection.send({ type: 'back' })
    expect(received).toEqual([9])
    expect(adapter.commands).toHaveLength(2)
  })

  it('records editor opens and highlights, and simulates a preview pick', () => {
    const adapter = createReplayAdapter([])
    adapter.openInEditor?.('app.js', 3)
    adapter.openInEditor?.('app.js', 4, 7)
    adapter.highlight?.('body.1')
    adapter.highlight?.(null)
    expect(adapter.opened).toEqual([
      { file: 'app.js', line: 3 },
      { file: 'app.js', line: 4, column: 7 },
    ])
    expect(adapter.highlights).toEqual(['body.1', null])

    const picks: string[] = []
    const off = adapter.onPreviewSelect?.(path => picks.push(path))
    adapter.pickInPreview('body.2')
    off?.()
    adapter.pickInPreview('body.3')
    expect(picks).toEqual(['body.2'])
    expect(adapter.storage.get('x')).toBeNull()
    adapter.storage.set('x', '1')
    expect(adapter.storage.get('x')).toBe('1')
  })
})
