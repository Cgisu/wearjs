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

// The view layer sets a collector around each render; `select` registers the
// stores it touched so exactly those screens re-render on change.
let activeCollector: Set<WearxStore<object>> | undefined

/** Begin tracking which stores a render reads (called by the view layer). */
export function beginCollect(): void {
  activeCollector = new Set()
}

/** End tracking and return the stores read since {@link beginCollect}. */
export function endCollect(): WearxStore<object>[] {
  const stores = activeCollector ? Array.from(activeCollector) : []
  activeCollector = undefined
  return stores
}

/** Create a wearx store. */
export function createStore<S extends object, C = object, A = object>(
  config: StoreConfig<S, C, A>,
): Store<S, C, A> {
  let state: S = config.state
  const listeners = new Set<Listener>()

  const getState = (): Readonly<S> => state
  const setState: SetState<S> = partial => {
    const next =
      typeof partial === 'function' ? (partial as (s: Readonly<S>) => Partial<S>)(state) : partial
    state = { ...state, ...next }
    for (const listener of Array.from(listeners)) {
      listener()
    }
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
      activeCollector.add(store)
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
            activeCollector.add(store)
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

  return store
}
