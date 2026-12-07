import {
  DEFAULT_RESTORE_SECONDS,
  MAX_SNAPSHOT_BYTES,
  encodeSnapshot,
  readSnapshot,
  restoreWindow,
  takeSnapshot,
} from './snapshot'

const screens = { home: {}, detail: {} }
const initial = { count: 0, note: '' }
const saved = (overrides: Record<string, unknown> = {}) => ({
  v: 1,
  state: { count: 7, extra: true },
  stack: [
    { screenId: 'home', params: {} },
    { screenId: 'detail', params: { id: 'a' } },
  ],
  maxAgeSeconds: 600,
  ...overrides,
})

describe('restoreWindow', () => {
  it('is off without the option and 600 seconds for true', () => {
    expect(restoreWindow(undefined)).toBeUndefined()
    expect(restoreWindow(false)).toBeUndefined()
    expect(restoreWindow(true)).toBe(DEFAULT_RESTORE_SECONDS)
    expect(restoreWindow({})).toBe(DEFAULT_RESTORE_SECONDS)
    expect(restoreWindow({ maxAgeSeconds: 90 })).toBe(90)
  })

  it('throws for a window that is not a positive number', () => {
    for (const maxAgeSeconds of [0, -1, Infinity, NaN, '60' as unknown as number]) {
      expect(() => restoreWindow({ maxAgeSeconds })).toThrow(
        'restore.maxAgeSeconds must be a positive number',
      )
    }
  })
})

describe('takeSnapshot', () => {
  it('returns the global once and clears it', () => {
    const holder = globalThis as { __WEAR_RESTORE__?: unknown }
    holder.__WEAR_RESTORE__ = { v: 1 }
    expect(takeSnapshot()).toEqual({ v: 1 })
    expect('__WEAR_RESTORE__' in holder).toBe(false)
    expect(takeSnapshot()).toBeUndefined()
  })
})

describe('readSnapshot', () => {
  it('returns the stack and the initial keys with their saved values', () => {
    expect(readSnapshot(saved(), screens, initial)).toEqual({
      state: { count: 7 },
      stack: [
        { screenId: 'home', params: {} },
        { screenId: 'detail', params: { id: 'a' } },
      ],
      dimmed: false,
    })
  })

  it('says whether the snapshot was saved while the screen was dimmed', () => {
    expect(readSnapshot(saved({ dimmed: true }), screens, initial)?.dimmed).toBe(true)
    expect(readSnapshot(saved({ dimmed: 'yes' }), screens, initial)?.dimmed).toBe(false)
  })

  it('gives a frame without params an empty object', () => {
    const snapshot = saved({ stack: [{ screenId: 'home' }] })
    expect(readSnapshot(snapshot, screens, initial)?.stack).toEqual([
      { screenId: 'home', params: {} },
    ])
  })

  it('refuses a snapshot that does not fit the app', () => {
    const refused = [
      undefined,
      'text',
      [],
      saved({ v: 2 }),
      saved({ state: null }),
      saved({ state: [] }),
      saved({ stack: [] }),
      saved({ stack: 'home' }),
      saved({ stack: [{ screenId: 'detail', params: {} }] }),
      saved({ stack: [{ screenId: 'home' }, { screenId: 'gone' }] }),
      saved({ stack: [{ screenId: 'home', params: [] }] }),
      saved({ stack: [{ screenId: 3 }] }),
      saved({ stack: [null] }),
    ]
    for (const snapshot of refused) {
      expect(readSnapshot(snapshot, screens, initial)).toBeUndefined()
    }
  })

  it('does not take a screen id from the prototype', () => {
    const snapshot = saved({ stack: [{ screenId: 'home' }, { screenId: 'toString' }] })
    expect(readSnapshot(snapshot, screens, initial)).toBeUndefined()
  })
})

describe('encodeSnapshot', () => {
  const stack = [{ screenId: 'home', params: {} }]

  it('writes the layout version, the state, the stack and the window', () => {
    expect(JSON.parse(encodeSnapshot({ count: 1 }, stack, 90))).toEqual({
      v: 1,
      state: { count: 1 },
      stack,
      maxAgeSeconds: 90,
    })
  })

  it('marks a snapshot saved while dimmed, and only then', () => {
    expect(JSON.parse(encodeSnapshot({ count: 1 }, stack, 90, true)).dimmed).toBe(true)
    expect('dimmed' in JSON.parse(encodeSnapshot({ count: 1 }, stack, 90, false))).toBe(false)
  })

  it('keeps the two line separators as JSON.stringify writes them, and round-trips them', () => {
    const text = encodeSnapshot({ note: 'a\u2028b\u2029c' }, stack, 90)
    expect(text).toMatch(/\u2028/)
    expect(text).toMatch(/\u2029/)
    expect(JSON.parse(text).state.note).toBe('a\u2028b\u2029c')
  })

  it('measures the limit in bytes of UTF-8', () => {
    expect(() => encodeSnapshot({ note: 'x'.repeat(MAX_SNAPSHOT_BYTES) }, stack, 90)).toThrow(
      'the app state and navigation stack take more than 256 kB',
    )
    // Fewer characters than the limit, more bytes.
    expect(() =>
      encodeSnapshot({ note: 'é'.repeat(MAX_SNAPSHOT_BYTES / 2 + 100) }, stack, 90),
    ).toThrow('more than 256 kB')
    expect(() => encodeSnapshot({ note: 'x'.repeat(1000) }, stack, 90)).not.toThrow()
  })

  it('throws for a state that cannot be serialized', () => {
    const cyclic: Record<string, unknown> = {}
    cyclic.self = cyclic
    expect(() => encodeSnapshot(cyclic, stack, 90)).toThrow()
  })
})
