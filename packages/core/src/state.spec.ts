import { beginReads, endReads, stateSlot, trackRead, untracked, type RenderRead } from './index'

const scope = globalThis as { __WEAR_STATE__?: unknown }

/** A read that records the values it was given. */
const makeRead = (values: string[]) => (): RenderRead & { values: string[] } => ({
  values,
  subscribe: () => () => undefined,
  changed: () => false,
})

describe('the state slot', () => {
  it('is made on first use, not when the package is loaded', () => {
    expect(scope.__WEAR_STATE__).toBeUndefined()
    const slot = stateSlot()
    expect(scope.__WEAR_STATE__).toBe(slot)
    expect(stateSlot()).toBe(slot)
    expect(slot.v).toBe(1)
    expect(slot.r).toBeUndefined()
  })

  it('takes a slot another package made', () => {
    const kept = scope.__WEAR_STATE__
    const made = { v: 1, r: undefined, s: new Map(), o: new Set() }
    scope.__WEAR_STATE__ = made
    try {
      expect(stateSlot()).toBe(made)
      beginReads()
      expect(made.r).toBeInstanceOf(Map)
      endReads()
      expect(made.r).toBeUndefined()
    } finally {
      scope.__WEAR_STATE__ = kept
    }
  })
})

describe('a collection', () => {
  it('holds one read per source key, in the order the sources were first read', () => {
    const a = {}
    const b = {}
    beginReads()
    const first = trackRead(a, makeRead([]))
    first?.values.push('a1')
    trackRead(b, makeRead([]))?.values.push('b1')
    const again = trackRead(a, makeRead([]))
    again?.values.push('a2')
    const reads = endReads() as (RenderRead & { values: string[] })[]
    expect(again).toBe(first)
    expect(reads.map(read => read.values)).toEqual([['a1', 'a2'], ['b1']])
  })

  it('records nothing when none is open, and an end without a begin returns nothing', () => {
    const make = jest.fn(makeRead([]))
    expect(trackRead({}, make)).toBeUndefined()
    expect(make).not.toHaveBeenCalled()
    expect(endReads()).toEqual([])
  })

  it('nests: the outer one waits and is active again when the inner one ends', () => {
    const outer = {}
    const inner = {}
    const later = {}
    beginReads()
    trackRead(outer, makeRead(['outer']))
    beginReads()
    trackRead(inner, makeRead(['inner']))
    expect(endReads().map(read => (read as { values: string[] }).values)).toEqual([['inner']])
    trackRead(later, makeRead(['later']))
    expect(endReads().map(read => (read as { values: string[] }).values)).toEqual([
      ['outer'],
      ['later'],
    ])
    expect(stateSlot().r).toBeUndefined()
  })

  it('is closed while untracked code runs, and open again after it, also when it throws', () => {
    beginReads()
    expect(untracked(() => trackRead({}, makeRead([])))).toBeUndefined()
    expect(() =>
      untracked(() => {
        throw new Error('inside')
      }),
    ).toThrow('inside')
    expect(trackRead({}, makeRead([]))).toBeDefined()
    expect(endReads()).toHaveLength(1)
  })
})
