/**
 * wearx — explicit, selector-based global state for wear.js apps.
 *
 * No Proxy, no magic: state is a plain object, `setState` merges and
 * notifies, `select` reads a slice (and registers the store with the active
 * render so the screen re-renders when that store changes). Computed values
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
   * Optional name. Named stores can be observed (see {@link observeStores}),
   * which is how developer tools show and patch them. Unnamed stores are
   * never reported.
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
  /** Read a slice; during a render it also subscribes the screen to changes. */
  select<R>(selector: (state: Readonly<S>) => R): R
  /**
   * Run a side effect when the selected slice changes (by `Object.is`),
   * receiving the new and previous values. For reacting to state — start a
   * stream, buzz a haptic — not for rendering. Returns an unsubscribe.
   */
  whenever<R>(selector: (state: Readonly<S>) => R, callback: (next: R, prev: R) => void): () => void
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

// Named stores and their observers live here, not in a dependency on the
// core runtime: wearx stays standalone and the UI layer (which depends on
// both) connects stores to the developer-tools hook.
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

// The view layer sets a collector around each render; `select` registers the
// stores it touched so exactly those screens re-render on change. Each
// collector keeps the one that was active when it began, so a collection that
// starts inside another hands the outer one back when it ends.
interface Collector {
  stores: Set<WearxStore<object>>
  outer: Collector | undefined
}
let activeCollector: Collector | undefined

/**
 * Begin tracking which stores a render reads (called by the view layer). A
 * collection begun while another is active is nested: reads go to the new
 * one until {@link endCollect}, which makes the outer one active again.
 */
export function beginCollect(): void {
  activeCollector = { stores: new Set(), outer: activeCollector }
}

/**
 * End tracking and return the stores read since the matching
 * {@link beginCollect}; the collection that was active before it is active
 * again. Without an active collection it returns an empty list.
 */
export function endCollect(): WearxStore<object>[] {
  const collector = activeCollector
  if (!collector) {
    return []
  }
  activeCollector = collector.outer
  return Array.from(collector.stores)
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
    if (name !== undefined && observers.size > 0) {
      const changedKeys = Object.keys(next).filter(
        key => !Object.is(previous[key as keyof S], state[key as keyof S]),
      )
      for (const observer of Array.from(observers)) {
        try {
          observer({ name, state, changedKeys })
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

  store.select = <R>(selector: (state: Readonly<S>) => R): R => {
    if (activeCollector) {
      activeCollector.stores.add(store)
    }
    return selector(state)
  }

  store.whenever = <R>(
    selector: (state: Readonly<S>) => R,
    callback: (next: R, prev: R) => void,
  ): (() => void) => {
    let prev = selector(state)
    return subscribe(() => {
      const next = selector(state)
      if (!Object.is(next, prev)) {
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
      Object.defineProperty(computed, key, {
        get: () => {
          // A computed value is derived from this store's state, so reading
          // one during a render subscribes the screen exactly as `select` does.
          if (activeCollector) {
            activeCollector.stores.add(store)
          }
          return (config.computed as Record<string, (s: Readonly<S>) => unknown>)[key](state)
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
    namedStores.set(name, store as unknown as WearxStore<never>)
  }

  return store
}
