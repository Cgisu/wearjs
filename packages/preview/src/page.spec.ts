import {
  BoundedQueue,
  canInspect,
  completePick,
  togglePick,
  DEFAULT_MAX_ENTRIES,
  eventToEntry,
  formatArgs,
  normalizePageOptions,
  parseSessionMessage,
  truncate,
} from './page-model'
import { PAGE_CSS } from './index'

describe('eventToEntry', () => {
  it('describes an action with its outcome', () => {
    expect(
      eventToEntry({ type: 'action', at: 1, handlerId: 'h1', renderId: 3, outcome: 'handled' }),
    ).toEqual({ kind: 'action', text: 'action h1 #3 → handled' })
  })

  it('describes navigation as a stack path', () => {
    const entry = eventToEntry({
      type: 'navigation',
      at: 1,
      reason: 'push',
      stack: [
        { screenId: 'home', params: {} },
        { screenId: 'details', params: {} },
      ],
    })
    expect(entry).toEqual({ kind: 'navigation', text: 'navigation push: home > details' })
  })

  it('describes bridge calls and marks failures as errors', () => {
    expect(
      eventToEntry({ type: 'bridge', at: 1, phase: 'request', plugin: 'Haptics', method: 'tap' }),
    ).toEqual({ kind: 'bridge', text: 'bridge request Haptics.tap' })
    expect(
      eventToEntry({
        type: 'bridge',
        at: 1,
        phase: 'response',
        plugin: 'Storage',
        method: 'get',
        error: 'denied',
      })?.kind,
    ).toBe('error')
  })

  it('maps log levels', () => {
    expect(eventToEntry({ type: 'log', at: 1, level: 'info', message: 'hi' })).toEqual({
      kind: 'log',
      text: 'hi',
    })
    expect(eventToEntry({ type: 'log', at: 1, level: 'warn', message: 'x' })).toEqual({
      kind: 'log',
      text: 'warn: x',
    })
    expect(eventToEntry({ type: 'log', at: 1, level: 'error', message: 'x' })?.kind).toBe('error')
  })

  it('describes errors and renders', () => {
    expect(
      eventToEntry({ type: 'error', at: 1, context: 'action', name: 'TypeError', message: 'bad' }),
    ).toEqual({ kind: 'error', text: 'TypeError in action: bad' })
    expect(
      eventToEntry({ type: 'render', at: 1, renderId: 4, bytes: 512, durationMs: 1.26 }),
    ).toEqual({ kind: 'render', text: 'render #4 512 B 1.3 ms' })
    expect(eventToEntry({ type: 'render', at: 1, renderId: 5 })?.text).toBe('render #5')
  })

  it('skips events it does not show and tolerates junk', () => {
    expect(eventToEntry({ type: 'state', at: 1 })).toBeNull()
    expect(eventToEntry({ type: 'hello', at: 1 })).toBeNull()
    expect(eventToEntry(null)).toBeNull()
    expect(eventToEntry('x')).toBeNull()
  })

  it('truncates long values onto one line', () => {
    const entry = eventToEntry({
      type: 'log',
      at: 1,
      level: 'info',
      message: `a\n${'b'.repeat(900)}`,
    })
    expect(entry?.text.length).toBeLessThanOrEqual(400)
    expect(entry?.text).not.toContain('\n')
    expect(entry?.text.endsWith('…')).toBe(true)
    expect(truncate('short')).toBe('short')
  })
})

describe('formatArgs', () => {
  it('joins strings, errors and values', () => {
    expect(formatArgs(['a', 1, { k: 'v' }, new Error('boom')])).toBe('a 1 {"k":"v"} Error: boom')
  })
  it('survives cycles', () => {
    const a: Record<string, unknown> = {}
    a.self = a
    expect(formatArgs([a])).toBe('[unserializable]')
  })
})

describe('parseSessionMessage', () => {
  it('parses the known messages', () => {
    expect(parseSessionMessage('{"type":"reload","id":"3"}')).toEqual({ type: 'reload', id: '3' })
    expect(parseSessionMessage('{"type":"build-ok"}')).toEqual({ type: 'build-ok', id: undefined })
    expect(parseSessionMessage('{"type":"build-error","text":"nope"}')).toEqual({
      type: 'build-error',
      text: 'nope',
    })
  })
  it('rejects malformed and unknown messages', () => {
    expect(parseSessionMessage('{')).toBeNull()
    expect(parseSessionMessage('[]')).toBeNull()
    expect(parseSessionMessage('{"type":"other"}')).toBeNull()
    expect(parseSessionMessage(undefined)).toBeNull()
  })
})

describe('normalizePageOptions', () => {
  it('defaults to watchOS and its size', () => {
    expect(normalizePageOptions()).toEqual({
      skin: 'watchos',
      size: 'watchos-45',
      session: undefined,
      maxEntries: DEFAULT_MAX_ENTRIES,
      panel: 'console',
    })
  })
  it('prefers explicit options over stored choices and ignores invalid values', () => {
    const stored = { skin: 'wearos', size: 'wearos-small' }
    expect(normalizePageOptions({}, stored)).toMatchObject({ skin: 'wearos', size: 'wearos-small' })
    expect(normalizePageOptions({ skin: 'watchos' }, stored)).toMatchObject({
      skin: 'watchos',
      size: 'wearos-small',
    })
    expect(normalizePageOptions({}, { skin: 'tizen', size: 'huge' })).toMatchObject({
      skin: 'watchos',
      size: 'watchos-45',
    })
    expect(normalizePageOptions({ maxEntries: 0 }).maxEntries).toBe(DEFAULT_MAX_ENTRIES)
    expect(normalizePageOptions({ maxEntries: 10 }).maxEntries).toBe(10)
  })
})

describe('BoundedQueue', () => {
  it('drops the oldest items and counts them', () => {
    const queue = new BoundedQueue<number>(3)
    for (let i = 1; i <= 5; i++) {
      queue.push(i)
    }
    expect(queue.size).toBe(3)
    expect(queue.dropped).toBe(2)
    expect(queue.drain()).toEqual([3, 4, 5])
    expect(queue.size).toBe(0)
    expect(queue.dropped).toBe(0)
  })
})

describe('PAGE_CSS', () => {
  it('stacks below 720 px', () => {
    expect(PAGE_CSS).toContain('max-width: 720px')
  })

  it('gives the panel root about 55% of the width, at least 380 px, and stacks below 900 px', () => {
    expect(PAGE_CSS).toMatch(/\.wear-panel-root \{[^}]*flex: 0 0 55%[^}]*min-width: 380px/)
    expect(PAGE_CSS).toContain('max-width: 900px')
  })
})
describe('panel option', () => {
  it('defaults to the console and accepts only none as the other value', () => {
    expect(normalizePageOptions().panel).toBe('console')
    expect(normalizePageOptions({ panel: 'none' }).panel).toBe('none')
    expect(normalizePageOptions({ panel: 'other' as never }).panel).toBe('console')
  })
})

describe('inspect toggle state', () => {
  it('is offered only while a listener exists', () => {
    expect(canInspect(0)).toBe(false)
    expect(canInspect(1)).toBe(true)
  })

  it('arms for one pick and then turns off', () => {
    const armed = togglePick(completePick())
    expect(armed).toEqual({ armed: true })
    expect(togglePick(armed)).toEqual({ armed: false })
    expect(completePick()).toEqual({ armed: false })
  })
})
