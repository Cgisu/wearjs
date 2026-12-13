/**
 * wearx — explicit, selector-based global state for wear.js apps.
 *
 * No Proxy: state is a plain object, `setState` merges and
 * notifies, `select` reads a slice (and records it with the active render,
 * so the screen re-renders when a value it read changes). Computed values
 * are lazy ES5 getters, so everything runs on the most constrained engine
 * wear.js targets.
 */

export type Listener = () => void

export type SetState<S> = (partial: Partial<S> | ((state: Readonly<S>) => Partial<S>)) => void

/** Map each computed selector to its return type: `store.computed.key`. */
export type Computed<C> = {
  readonly [K in keyof C]: C[K] extends (state: never) => infer R ? R : never
}

/** Strip the injected `set` first arg: `store.actions.key(...args)`. */
export type BoundActions<A> = {
  [K in keyof A]: A[K] extends (set: never, ...args: infer P) => infer R ? (...args: P) => R : never
}

export interface StoreConfig<S extends object, C, A> {
  /**
   * Optional name. Named stores can be observed (see {@link observeStores})
   * and are entered in the state slot (see {@link StateSlot}), which is how
   * developer tools show and patch them. Unnamed stores are never reported.
   */
  name?: string
  state: S
  /** Derived values, recomputed on read from current state. */
  computed?: C & Record<string, (state: Readonly<S>) => unknown>
  /** Mutations; each receives `set` first, then the caller's arguments. */
  actions?: A & Record<string, (set: SetState<S>, ...args: never[]) => unknown>
}

export interface WearxStore<S extends object> {
  /** Current state snapshot. */
  getState(): Readonly<S>
  /** Merge a partial (or updater) into state and notify subscribers. */
  setState: SetState<S>
  /**
   * Read a slice. During a render the selector and its value are recorded,
   * and the screen renders again when the selector returns another value
   * (by `Object.is`, or by `equal` when given: it receives the new and the
   * recorded value and returns whether they are the same) after a write.
   */
  select<R>(selector: (state: Readonly<S>) => R, equal?: (next: R, prev: R) => boolean): R
  /**
   * Run a side effect when the selected slice changes (by `Object.is`, or by
   * `equal` when given), receiving the new and previous values. For reacting
   * to state — start a stream, buzz a haptic — not for rendering. Returns an
   * unsubscribe.
   */
  whenever<R>(
    selector: (state: Readonly<S>) => R,
    callback: (next: R, prev: R) => void,
    equal?: (next: R, prev: R) => boolean,
  ): () => void
  /** Subscribe to any change; returns an unsubscribe. */
  subscribe(listener: Listener): () => void
}

export type Store<S extends object, C, A> = WearxStore<S> & {
  computed: Computed<C>
  actions: BoundActions<A>
}

/** A state change in a named store. */
export interface StoreChange {
  name: string
  state: Readonly<object>
  changedKeys: string[]
}

/**
 * The global slot through which state sources and the UI runtime meet
 * (`globalThis.__WEAR_STATE__`, owned and documented by `@wearjs/core` as
 * `WearStateSlot`). wearx imports nothing: it declares the slot's form here
 * and makes the slot when it needs it first.
 */
export interface StateSlot {
  /** The version of the slot's form. */
  v: 1
  /**
   * The reads: during a render, the open collection, where `select` and
   * computed values register one read per store; otherwise undefined.
   */
  r: Map<object, { subscribe(listener: Listener): () => void; changed(): boolean }> | undefined
  /** The named sources: named stores are entered here for the developer tools. */
  s: Map<string, { getState(): Readonly<object>; setState(partial: object): void }>
  /** The observers, told of every change of a named store. */
  o: Set<(change: StoreChange) => void>
}

function stateSlot(): StateSlot {
  const scope = globalThis as { __WEAR_STATE__?: StateSlot }
  return (
    scope.__WEAR_STATE__ ||
    (scope.__WEAR_STATE__ = { v: 1, r: undefined, s: new Map(), o: new Set() })
  )
}

// The named stores of this copy of wearx, and the observers of observeStores.
const namedStores = new Map<string, WearxStore<never>>()
const observers = new Set<(change: StoreChange) => void>()

/** Observe every change to a named store; returns an unsubscribe. */
export function observeStores(observer: (change: StoreChange) => void): () => void {
  observers.add(observer)
  return () => {
    observers.delete(observer)
  }
}

/** The named stores created so far, by name (a later store reuses a name). */
export function getNamedStores(): { name: string; store: WearxStore<object> }[] {
  return Array.from(namedStores.entries()).map(([name, store]) => ({
    name,
    store: store as unknown as WearxStore<object>,
  }))
}

/**
 * Whether two values are the same for `select` and `whenever` as their
 * `equal` argument: identical (`Object.is`), or arrays of one length, or
 * plain objects with the same own enumerable keys, whose entries are
 * identical one by one. Map, Set, Date, class instances and an array against
 * an object are different unless identical. An entry changed in place is not
 * seen.
 */
export function shallowEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) {
    return true
  }
  if (typeof a !== 'object' || typeof b !== 'object' || !a || !b) {
    return false
  }
  const list = Array.isArray(a)
  if (list !== Array.isArray(b)) {
    return false
  }
  const x = a as Record<string, unknown>
  const y = b as Record<string, unknown>
  if (list) {
    if (x.length !== y.length) {
      return false
    }
    for (let i = 0; i < (x as unknown as unknown[]).length; i++) {
      if (!Object.is(x[i], y[i])) {
        return false
      }
    }
    return true
  }
  const plain = (o: object) => {
    const proto = Object.getPrototypeOf(o)
    return proto === Object.prototype || proto === null
  }
  if (!plain(x) || !plain(y)) {
    return false
  }
  const keys = Object.keys(x)
  if (keys.length !== Object.keys(y).length) {
    return false
  }
  for (const key of keys) {
    if (!Object.prototype.hasOwnProperty.call(y, key) || !Object.is(x[key], y[key])) {
      return false
    }
  }
  return true
}

// One read: the function that produced the value (a selector, or a computed
// definition), the value it returned, and the `equal` of the `select` that
// made it (`Object.is` without one).
interface Read {
  evaluate: (state: never) => unknown
  value: unknown
  equal?: (next: never, prev: never) => boolean
}

// What one collection read from one store. `changed` runs each selector and
// computed function that was read again on the current state and compares
// the result with the value read, by `Object.is` or the read's `equal`: true
// at the first difference, and when one of them throws (the render that runs
// it again reports the error). Nothing is collected while it runs.
interface StoreRead {
  subscribe(listener: Listener): () => void
  changed(): boolean
  list: Read[]
}

// `select` and computed getters record each read with the open collection,
// under its store, so a screen re-renders only when a value it read changes.
function record(
  store: WearxStore<object>,
  evaluate: (state: never) => unknown,
  value: unknown,
  equal?: (next: never, prev: never) => boolean,
) {
  const reads = stateSlot().r
  if (!reads) {
    return
  }
  let read = reads.get(store) as StoreRead | undefined
  if (!read) {
    read = readOf(store)
    reads.set(store, read)
  }
  read.list.push({ evaluate, value, equal })
}

function readOf(store: WearxStore<object>): StoreRead {
  const list: Read[] = []
  return {
    list,
    subscribe: listener => store.subscribe(listener),
    changed: () => {
      // A selector may read other stores; those reads belong to no render.
      const slot = stateSlot()
      const reads = slot.r
      slot.r = undefined
      try {
        const state = store.getState() as never
        for (const read of list) {
          const next = read.evaluate(state)
          if (
            !(read.equal
              ? read.equal(next as never, read.value as never)
              : Object.is(next, read.value))
          ) {
            return true
          }
        }
        return false
      } catch {
        return true
      } finally {
        slot.r = reads
      }
    },
  }
}

/** Create a wearx store. */
export function createStore<S extends object, C = object, A = object>(
  config: StoreConfig<S, C, A>,
): Store<S, C, A> {
  let state: S = config.state
  const name = config.name
  const listeners = new Set<Listener>()

  const getState = (): Readonly<S> => state
  const setState: SetState<S> = partial => {
    const next =
      typeof partial === 'function' ? (partial as (s: Readonly<S>) => Partial<S>)(state) : partial
    const previous = state
    state = { ...state, ...next }
    // A named store tells the observers of observeStores and those of the slot.
    const told = name === undefined ? [] : Array.from(observers).concat(Array.from(stateSlot().o))
    if (told.length > 0) {
      const changedKeys = Object.keys(next).filter(
        key => !Object.is(previous[key as keyof S], state[key as keyof S]),
      )
      for (const observer of told) {
        try {
          observer({ name: name as string, state, changedKeys })
        } catch {
          // An observer must not break the store it watches.
        }
      }
    }
    // Every subscriber runs, so a failing `whenever` cannot keep a screen
    // from re-rendering; the first failure is thrown once all have run.
    let failure: { error: unknown } | undefined
    for (const listener of Array.from(listeners)) {
      try {
        listener()
      } catch (error) {
        if (!failure) failure = { error }
      }
    }
    if (failure) throw failure.error
  }
  const subscribe = (listener: Listener): (() => void) => {
    listeners.add(listener)
    return () => {
      listeners.delete(listener)
    }
  }

  const store = { getState, setState, subscribe } as Store<S, C, A>

  store.select = <R>(
    selector: (state: Readonly<S>) => R,
    equal?: (next: R, prev: R) => boolean,
  ): R => {
    const value = selector(state)
    record(
      store as unknown as WearxStore<object>,
      selector as (state: never) => unknown,
      value,
      equal as ((next: never, prev: never) => boolean) | undefined,
    )
    return value
  }

  store.whenever = <R>(
    selector: (state: Readonly<S>) => R,
    callback: (next: R, prev: R) => void,
    equal?: (next: R, prev: R) => boolean,
  ): (() => void) => {
    let prev = selector(state)
    return subscribe(() => {
      const next = selector(state)
      if (!(equal ? equal(next, prev) : Object.is(next, prev))) {
        const old = prev
        prev = next
        callback(next, old)
      }
    })
  }

  // Computed: lazy getters (ES5, Proxy-free) recomputed from current state.
  const computed = {} as Computed<C>
  if (config.computed) {
    for (const key of Object.keys(config.computed)) {
      const evaluate = (config.computed as Record<string, (s: Readonly<S>) => unknown>)[key]
      Object.defineProperty(computed, key, {
        get: () => {
          // A computed value is derived from this store's state, so reading
          // one during a render is recorded exactly as a `select` is.
          const value = evaluate(state)
          record(
            store as unknown as WearxStore<object>,
            evaluate as (state: never) => unknown,
            value,
          )
          return value
        },
        enumerable: true,
      })
    }
  }
  store.computed = computed

  // Actions: bound with `set` injected ahead of the caller's arguments.
  const actions = {} as BoundActions<A>
  if (config.actions) {
    const defs = config.actions as Record<string, (set: SetState<S>, ...args: unknown[]) => unknown>
    for (const key of Object.keys(defs)) {
      ;(actions as Record<string, (...args: unknown[]) => unknown>)[key] = (...args: unknown[]) =>
        defs[key](setState, ...args)
    }
  }
  store.actions = actions

  if (name !== undefined) {
    stateSlot().s.set(name, store as unknown as WearxStore<object>)
    namedStores.set(name, store as unknown as WearxStore<never>)
  }

  return store
}
