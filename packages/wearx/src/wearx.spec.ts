import {
  beginCollect,
  createStore,
  endCollect,
  getNamedStores,
  observeStores,
  type StoreChange,
} from './index'

// The stores a collection read, in the order they were first read.
const storesOf = (reads: ReturnType<typeof endCollect>) => reads.map(read => read.store)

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
    beginCollect()
    const value = store.select(s => s.hr)
    const tracked = endCollect()
    expect(value).toBe(65)
    expect(storesOf(tracked)).toEqual([store])
  })

  it('registers the store when a render reads a computed value', () => {
    const store = makeStore()

    // Outside a render: reads, tracks nothing.
    expect(store.computed.inWorkout).toBe(false)

    // A screen that renders only from a computed value must still re-render
    // when the store changes, so the read is collected like a select.
    beginCollect()
    const value = store.computed.inWorkout
    const tracked = endCollect()
    expect(value).toBe(false)
    expect(storesOf(tracked)).toEqual([store])
  })

  it('collects only the stores a render actually reads', () => {
    const a = makeStore()
    const b = makeStore()
    beginCollect()
    a.select(s => s.hr)
    a.select(s => s.workoutId)
    const tracked = endCollect()
    // One entry per store, however many reads.
    expect(storesOf(tracked)).toEqual([a])
    expect(storesOf(tracked)).not.toContain(b)
  })

  it('hands the outer collection back when a nested one ends', () => {
    const outer = makeStore()
    const inner = makeStore()
    const later = makeStore()
    beginCollect()
    outer.select(s => s.hr)
    beginCollect()
    inner.select(s => s.hr)
    expect(storesOf(endCollect())).toEqual([inner])
    // The outer collection is active again and keeps what it had.
    later.select(s => s.hr)
    expect(storesOf(endCollect())).toEqual([outer, later])
    // Nothing is active any more: a read is not tracked, and an end without
    // a begin returns nothing.
    outer.select(s => s.hr)
    expect(endCollect()).toEqual([])
  })
})

describe('what a collection read', () => {
  it('has not changed after a write to a slice it did not read', () => {
    const store = makeStore()
    beginCollect()
    store.select(s => s.hr)
    const [reads] = endCollect()
    store.setState({ workoutId: 'run' })
    expect(reads.changed()).toBe(false)
    // A write of the same value is no change either.
    store.setState({ hr: 0 })
    expect(reads.changed()).toBe(false)
  })

  it('has changed after a write to a slice it read, compared with the value read', () => {
    const store = makeStore()
    beginCollect()
    store.select(s => s.workoutId)
    store.select(s => s.hr)
    const [reads] = endCollect()
    store.setState({ hr: 72 })
    expect(reads.changed()).toBe(true)
    // Back to the value read: no difference any more.
    store.setState({ hr: 0 })
    expect(reads.changed()).toBe(false)
  })

  it('compares a computed value with the value read', () => {
    const store = makeStore()
    beginCollect()
    expect(store.computed.inWorkout).toBe(false)
    const [reads] = endCollect()
    store.setState({ hr: 99 })
    expect(reads.changed()).toBe(false)
    store.actions.startWorkout('run')
    expect(reads.changed()).toBe(true)
  })

  it('compares the end of a nested path, not the objects on the way', () => {
    const store = createStore({ state: { user: { zones: { max: 190 } }, synced: 0 } })
    beginCollect()
    store.select(s => s.user.zones.max)
    const [reads] = endCollect()
    store.setState({ user: { zones: { max: 190 } } })
    expect(reads.changed()).toBe(false)
    store.setState({ user: { zones: { max: 185 } } })
    expect(reads.changed()).toBe(true)
  })

  it('has changed after every write when the whole state or a new object was read', () => {
    const whole = makeStore()
    beginCollect()
    whole.select(s => s)
    const [wholeReads] = endCollect()
    whole.setState({})
    expect(wholeReads.changed()).toBe(true)

    const built = makeStore()
    beginCollect()
    built.select(s => ({ hr: s.hr }))
    const [builtReads] = endCollect()
    built.setState({ workoutId: 'run' })
    expect(builtReads.changed()).toBe(true)
  })

  it('has changed when a selector read now throws', () => {
    const store = createStore({ state: { list: [{ name: 'a' }] as { name: string }[] } })
    beginCollect()
    store.select(s => s.list[0].name)
    const [reads] = endCollect()
    store.setState({ list: [] })
    expect(reads.changed()).toBe(true)
  })

  it('collects nothing while it compares', () => {
    const store = makeStore()
    const other = makeStore()
    beginCollect()
    store.select(s => s.hr + other.select(o => o.hr))
    const [first, second] = endCollect()
    expect([first.store, second.store]).toEqual([other, store])

    beginCollect()
    store.setState({ hr: 1 })
    expect(second.changed()).toBe(true)
    expect(endCollect()).toEqual([])
  })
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
    const observer = jest.fn()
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
})
