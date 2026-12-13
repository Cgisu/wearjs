import {
  createStore,
  getNamedStores,
  observeStores,
  shallowEqual,
  type StateSlot,
  type StoreChange,
} from './index'

// A collection opened and closed the way the UI runtime does it, through the
// global slot alone (wearx imports nothing, and neither do these specs).
type Collection = NonNullable<StateSlot['r']>
const slot = (): StateSlot => {
  const scope = globalThis as { __WEAR_STATE__?: StateSlot }
  return (scope.__WEAR_STATE__ ??= { v: 1, r: undefined, s: new Map(), o: new Set() })
}
const waiting: (Collection | undefined)[] = []
const beginReads = () => {
  waiting.push(slot().r)
  slot().r = new Map()
}
/** The reads of the collection, with the store each belongs to, in the order first read. */
const endReads = () => {
  const reads = slot().r
  if (!reads) return []
  slot().r = waiting.pop()
  return Array.from(reads.entries()).map(([store, read]) => ({
    store,
    changed: () => read.changed(),
    subscribe: read.subscribe,
  }))
}

// The stores a collection read, in the order they were first read.
const storesOf = (reads: ReturnType<typeof endReads>) => reads.map(read => read.store)

interface Session {
  workoutId: string | undefined
  hr: number
}

const makeStore = () =>
  createStore({
    state: { workoutId: undefined, hr: 0 } as Session,
    computed: {
      inWorkout: (s: Session) => s.workoutId !== undefined,
    },
    actions: {
      startWorkout(set, id: string) {
        set({ workoutId: id })
      },
      setHr(set, hr: number) {
        set({ hr })
      },
    },
  })

describe('createStore', () => {
  it('reads state and merges partials through setState', () => {
    const store = makeStore()
    expect(store.getState()).toEqual({ workoutId: undefined, hr: 0 })
    store.setState({ hr: 72 })
    expect(store.getState().hr).toBe(72)
    // Functional updater sees current state.
    store.setState(s => ({ hr: s.hr + 1 }))
    expect(store.getState().hr).toBe(73)
  })

  it('recomputes computed getters lazily from current state', () => {
    const store = makeStore()
    expect(store.computed.inWorkout).toBe(false)
    store.setState({ workoutId: 'run' })
    expect(store.computed.inWorkout).toBe(true)
  })

  it('runs actions with set injected ahead of caller args', () => {
    const store = makeStore()
    store.actions.startWorkout('swim')
    store.actions.setHr(88)
    expect(store.getState()).toEqual({ workoutId: 'swim', hr: 88 })
  })

  it('notifies subscribers on change and stops after unsubscribe', () => {
    const store = makeStore()
    let calls = 0
    const unsubscribe = store.subscribe(() => {
      calls++
    })
    store.setState({ hr: 1 })
    store.setState({ hr: 2 })
    expect(calls).toBe(2)
    unsubscribe()
    store.setState({ hr: 3 })
    expect(calls).toBe(2)
  })

  it('whenever fires only when the selected slice changes, with next and prev', () => {
    const store = makeStore()
    const calls: Array<[number, number]> = []
    const stop = store.whenever(
      s => s.hr,
      (next, prev) => calls.push([next, prev]),
    )

    store.actions.setHr(70)
    store.actions.startWorkout('run') // hr unchanged — must not fire
    store.actions.setHr(70) // same value — must not fire
    store.actions.setHr(74)
    expect(calls).toEqual([
      [70, 0],
      [74, 70],
    ])

    stop()
    store.actions.setHr(99)
    expect(calls).toHaveLength(2)
  })

  it('runs every subscriber when one throws, then throws the first error', () => {
    const store = createStore({ state: { n: 0 } })
    const seen: string[] = []
    store.whenever(
      s => s.n,
      () => {
        seen.push('first')
        throw new Error('first failed')
      },
    )
    store.subscribe(() => {
      seen.push('second')
      throw new Error('second failed')
    })
    store.subscribe(() => seen.push('third'))
    expect(() => store.setState({ n: 1 })).toThrow('first failed')
    expect(seen).toEqual(['first', 'second', 'third'])
    expect(store.getState().n).toBe(1)
  })

  it('select reads a slice and registers the store with an active collector', () => {
    const store = makeStore()
    store.setState({ hr: 65 })

    // Outside a render: reads, tracks nothing.
    expect(store.select(s => s.hr)).toBe(65)

    // During a render: the store is collected so the screen can subscribe.
    beginReads()
    const value = store.select(s => s.hr)
    const tracked = endReads()
    expect(value).toBe(65)
    expect(storesOf(tracked)).toEqual([store])
  })

  it('registers the store when a render reads a computed value', () => {
    const store = makeStore()

    // Outside a render: reads, tracks nothing.
    expect(store.computed.inWorkout).toBe(false)

    // A screen that renders only from a computed value must still re-render
    // when the store changes, so the read is collected like a select.
    beginReads()
    const value = store.computed.inWorkout
    const tracked = endReads()
    expect(value).toBe(false)
    expect(storesOf(tracked)).toEqual([store])
  })

  it('collects only the stores a render actually reads', () => {
    const a = makeStore()
    const b = makeStore()
    beginReads()
    a.select(s => s.hr)
    a.select(s => s.workoutId)
    const tracked = endReads()
    // One entry per store, however many reads.
    expect(storesOf(tracked)).toEqual([a])
    expect(storesOf(tracked)).not.toContain(b)
  })

  it('hands the outer collection back when a nested one ends', () => {
    const outer = makeStore()
    const inner = makeStore()
    const later = makeStore()
    beginReads()
    outer.select(s => s.hr)
    beginReads()
    inner.select(s => s.hr)
    expect(storesOf(endReads())).toEqual([inner])
    // The outer collection is active again and keeps what it had.
    later.select(s => s.hr)
    expect(storesOf(endReads())).toEqual([outer, later])
    // Nothing is active any more: a read is not tracked, and an end without
    // a begin returns nothing.
    outer.select(s => s.hr)
    expect(endReads()).toEqual([])
  })
})

describe('what a collection read', () => {
  it('has not changed after a write to a slice it did not read', () => {
    const store = makeStore()
    beginReads()
    store.select(s => s.hr)
    const [reads] = endReads()
    store.setState({ workoutId: 'run' })
    expect(reads.changed()).toBe(false)
    // A write of the same value is no change either.
    store.setState({ hr: 0 })
    expect(reads.changed()).toBe(false)
  })

  it('has changed after a write to a slice it read, compared with the value read', () => {
    const store = makeStore()
    beginReads()
    store.select(s => s.workoutId)
    store.select(s => s.hr)
    const [reads] = endReads()
    store.setState({ hr: 72 })
    expect(reads.changed()).toBe(true)
    // Back to the value read: no difference any more.
    store.setState({ hr: 0 })
    expect(reads.changed()).toBe(false)
  })

  it('compares a computed value with the value read', () => {
    const store = makeStore()
    beginReads()
    expect(store.computed.inWorkout).toBe(false)
    const [reads] = endReads()
    store.setState({ hr: 99 })
    expect(reads.changed()).toBe(false)
    store.actions.startWorkout('run')
    expect(reads.changed()).toBe(true)
  })

  it('compares the end of a nested path, not the objects on the way', () => {
    const store = createStore({ state: { user: { zones: { max: 190 } }, synced: 0 } })
    beginReads()
    store.select(s => s.user.zones.max)
    const [reads] = endReads()
    store.setState({ user: { zones: { max: 190 } } })
    expect(reads.changed()).toBe(false)
    store.setState({ user: { zones: { max: 185 } } })
    expect(reads.changed()).toBe(true)
  })

  it('has changed after every write when the whole state or a new object was read', () => {
    const whole = makeStore()
    beginReads()
    whole.select(s => s)
    const [wholeReads] = endReads()
    whole.setState({})
    expect(wholeReads.changed()).toBe(true)

    const built = makeStore()
    beginReads()
    built.select(s => ({ hr: s.hr }))
    const [builtReads] = endReads()
    built.setState({ workoutId: 'run' })
    expect(builtReads.changed()).toBe(true)
  })

  it('has changed when a selector read now throws', () => {
    const store = createStore({ state: { list: [{ name: 'a' }] as { name: string }[] } })
    beginReads()
    store.select(s => s.list[0].name)
    const [reads] = endReads()
    store.setState({ list: [] })
    expect(reads.changed()).toBe(true)
  })

  it('collects nothing while it compares', () => {
    const store = makeStore()
    const other = makeStore()
    beginReads()
    store.select(s => s.hr + other.select(o => o.hr))
    const [first, second] = endReads()
    expect([first.store, second.store]).toEqual([other, store])

    beginReads()
    store.setState({ hr: 1 })
    expect(second.changed()).toBe(true)
    expect(endReads()).toEqual([])
  })
})

describe('select with equal', () => {
  const makeLog = () =>
    createStore({
      state: {
        hr: 60,
        runs: [
          { id: 1, done: true },
          { id: 2, done: false },
        ],
      },
    })
  const doneRuns = (s: { runs: { id: number; done: boolean }[] }) => s.runs.filter(r => r.done)

  it('is not changed by an unrelated write when equal accepts the new array', () => {
    const log = makeLog()
    beginReads()
    log.select(doneRuns, shallowEqual)
    const [reads] = endReads()
    log.setState({ hr: 61 })
    expect(reads.changed()).toBe(false)
  })

  it('is changed when an entry differs', () => {
    const log = makeLog()
    beginReads()
    log.select(doneRuns, shallowEqual)
    const [reads] = endReads()
    log.setState({
      runs: [
        { id: 1, done: true },
        { id: 2, done: true },
      ],
    })
    expect(reads.changed()).toBe(true)
  })

  it('does not see an entry changed in place', () => {
    const log = makeLog()
    beginReads()
    log.select(s => s.runs, shallowEqual)
    const [reads] = endReads()
    log.getState().runs[1].done = true
    log.setState({ hr: 61 })
    expect(reads.changed()).toBe(false)
  })

  it('keeps the default without equal', () => {
    const log = makeLog()
    beginReads()
    log.select(doneRuns)
    const [reads] = endReads()
    log.setState({ hr: 61 })
    expect(reads.changed()).toBe(true)
  })

  it('keeps the equal of each read of one selector', () => {
    const log = makeLog()
    beginReads()
    log.select(doneRuns, shallowEqual)
    log.select(doneRuns, () => false)
    const [reads] = endReads()
    log.setState({ hr: 61 })
    expect(reads.changed()).toBe(true)

    beginReads()
    log.select(doneRuns, () => false)
    log.select(doneRuns, shallowEqual)
    const [again] = endReads()
    log.setState({ hr: 62 })
    expect(again.changed()).toBe(true)

    beginReads()
    log.select(doneRuns, () => true)
    log.select(doneRuns, shallowEqual)
    const [both] = endReads()
    log.setState({ hr: 63 })
    expect(both.changed()).toBe(false)
  })

  it('passes the new and the recorded value to equal', () => {
    const log = makeLog()
    const seen: number[][] = []
    beginReads()
    log.select(
      s => [s.hr],
      (next, prev) => {
        seen.push([next[0], prev[0]])
        return true
      },
    )
    const [reads] = endReads()
    log.setState({ hr: 70 })
    reads.changed()
    expect(seen).toEqual([[70, 60]])
  })

  it('counts a throwing equal as changed', () => {
    const log = makeLog()
    beginReads()
    log.select(doneRuns, () => {
      throw new Error('equal failed')
    })
    const [reads] = endReads()
    log.setState({ hr: 61 })
    expect(reads.changed()).toBe(true)
  })

  it('collects nothing while equal runs, also when it reads another store', () => {
    const log = makeLog()
    const other = makeStore()
    beginReads()
    log.select(doneRuns, (next, prev) => other.select(o => o.hr) >= 0 && shallowEqual(next, prev))
    const [reads] = endReads()
    log.setState({ hr: 61 })

    beginReads()
    expect(reads.changed()).toBe(false)
    expect(endReads()).toEqual([])
  })

  it('does not change the type of the selected value', () => {
    const log = makeLog()
    const done: { id: number; done: boolean }[] = log.select(doneRuns, shallowEqual)
    expect(done).toHaveLength(1)
  })
})

describe('whenever with equal', () => {
  it('calls back only when equal says the value differs', () => {
    const log = createStore({ state: { hr: 60, runs: [1, 2, 3] } })
    const calls: number[][] = []
    log.whenever(
      s => s.runs.filter(n => n > 1),
      next => calls.push(next),
      shallowEqual,
    )
    log.setState({ hr: 61 })
    expect(calls).toEqual([])
    log.setState({ runs: [1, 2, 3] })
    expect(calls).toEqual([])
    log.setState({ runs: [1, 2, 3, 4] })
    expect(calls).toEqual([[2, 3, 4]])
  })

  it('keeps Object.is without equal', () => {
    const log = createStore({ state: { hr: 60, runs: [1] } })
    let calls = 0
    log.whenever(
      s => s.runs.slice(),
      () => calls++,
    )
    log.setState({ hr: 61 })
    expect(calls).toBe(1)
  })
})

describe('shallowEqual', () => {
  class Point {
    constructor(public x: number) {}
  }
  const when = new Date(0)
  const map = new Map()
  const holes = new Array<unknown>(2)
  holes[1] = 1
  const cases: [string, unknown, unknown, boolean][] = [
    ['the same value', 1, 1, true],
    ['NaN with NaN', NaN, NaN, true],
    ['+0 with -0', 0, -0, false],
    ['null with undefined', null, undefined, false],
    ['null with an object', null, {}, false],
    ['equal arrays', [1, 'a', when], [1, 'a', when], true],
    ['arrays of NaN', [NaN], [NaN], true],
    ['arrays with +0 and -0', [0], [-0], false],
    ['arrays of different lengths', [1], [1, 2], false],
    ['a sparse array of the same length', holes, [undefined, 1], true],
    ['a sparse array of another length', new Array<unknown>(2), new Array<unknown>(1), false],
    ['a different entry', [1, 2], [1, 3], false],
    ['nested arrays', [[1]], [[1]], false],
    ['equal objects', { a: 1, b: when }, { b: when, a: 1 }, true],
    ['null prototype objects', Object.assign(Object.create(null), { a: 1 }), { a: 1 }, true],
    ['objects of other key names', { a: 1, b: 2 }, { a: 1, c: 2 }, false],
    ['objects of other sizes', { a: 1 }, { a: 1, b: 2 }, false],
    ['a missing key against undefined', { a: undefined }, { b: undefined }, false],
    ['an array against an object', [], {}, false],
    ['an array against an array-like', [1], { 0: 1, length: 1 }, false],
    ['two maps', new Map([[1, 2]]), new Map([[1, 2]]), false],
    ['two sets', new Set([1]), new Set([1]), false],
    ['the same map', map, map, true],
    ['two dates', new Date(0), new Date(0), false],
    ['two class instances', new Point(1), new Point(1), false],
    ['a class instance with an object', new Point(1), { x: 1 }, false],
    ['a function with an object', () => 1, {}, false],
  ]
  for (const [name, a, b, expected] of cases) {
    it(`${name}: ${expected}`, () => {
      expect(shallowEqual(a, b)).toBe(expected)
      expect(shallowEqual(b, a)).toBe(expected)
    })
  }
})

describe('named stores', () => {
  it('reports changes of a named store with the changed keys', () => {
    const changes: StoreChange[] = []
    const off = observeStores(change => changes.push(change))
    const store = createStore({ name: 'vitals', state: { hr: 60, spo2: 98 } })

    store.setState({ hr: 70, spo2: 98 })
    store.setState(s => ({ hr: s.hr + 1 }))
    off()
    store.setState({ hr: 80 })

    expect(changes).toEqual([
      { name: 'vitals', state: { hr: 70, spo2: 98 }, changedKeys: ['hr'] },
      { name: 'vitals', state: { hr: 71, spo2: 98 }, changedKeys: ['hr'] },
    ])
  })

  it('lets a tool find a named store and patch it', () => {
    const store = createStore({ name: 'session', state: { workoutId: 'a' } })
    const found = getNamedStores().find(entry => entry.name === 'session')

    found?.store.setState({ workoutId: 'b' })

    expect(store.getState().workoutId).toBe('b')
  })

  it('does not report unnamed stores', () => {
    const observer = vi.fn()
    const off = observeStores(observer)
    const before = getNamedStores().length
    const store = createStore({ state: { n: 0 } })

    store.setState({ n: 1 })
    off()

    expect(observer).not.toHaveBeenCalled()
    expect(getNamedStores()).toHaveLength(before)
  })

  it('survives an observer that throws', () => {
    const off = observeStores(() => {
      throw new Error('observer')
    })
    const store = createStore({ name: 'fragile', state: { n: 0 } })

    expect(() => store.setState({ n: 1 })).not.toThrow()
    off()
    expect(store.getState().n).toBe(1)
  })

  it('enters a named store in the slot and tells the observers of the slot', () => {
    const changes: StoreChange[] = []
    const observer = (change: StoreChange) => changes.push(change)
    slot().o.add(observer)
    const before = slot().s.size
    const store = createStore({ name: 'laps', state: { count: 0 } })
    createStore({ state: { unnamed: true } })

    expect(slot().s.size).toBe(before + 1)
    slot().s.get('laps')?.setState({ count: 2 })
    slot().o.delete(observer)
    store.setState({ count: 3 })

    expect(store.getState().count).toBe(3)
    expect(changes).toEqual([{ name: 'laps', state: { count: 2 }, changedKeys: ['count'] }])
  })

  it('makes the slot when it needs it first, and takes one another package made', () => {
    const scope = globalThis as { __WEAR_STATE__?: StateSlot }
    const kept = scope.__WEAR_STATE__
    delete scope.__WEAR_STATE__
    try {
      createStore({ state: { n: 0 } })
      expect(scope.__WEAR_STATE__).toBeUndefined()
      createStore({ name: 'first', state: { n: 0 } })
      expect(scope.__WEAR_STATE__).toEqual({
        v: 1,
        r: undefined,
        s: expect.any(Map),
        o: expect.any(Set),
      })
      const made: StateSlot = { v: 1, r: undefined, s: new Map(), o: new Set() }
      scope.__WEAR_STATE__ = made
      createStore({ name: 'second', state: { n: 0 } })
      expect(Array.from(made.s.keys())).toEqual(['second'])
    } finally {
      scope.__WEAR_STATE__ = kept
    }
  })
})

describe('a read in a collection', () => {
  it('subscribes through the store', () => {
    const store = makeStore()
    const subscribe = vi.spyOn(store, 'subscribe')
    beginReads()
    store.select(s => s.hr)
    const [read] = endReads()
    const listener = vi.fn()
    const off = read.subscribe(listener)
    store.setState({ hr: 1 })
    off()
    store.setState({ hr: 2 })
    expect(subscribe).toHaveBeenCalledTimes(1)
    expect(listener).toHaveBeenCalledTimes(1)
  })
})
