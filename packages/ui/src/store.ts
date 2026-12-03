export type StoreListener = () => void

/**
 * Call every listener, even after one throws, then throw the first error: a
 * failing subscriber must not keep the others (a screen's render) from running.
 */
export function notifyAll(listeners: Iterable<() => void>): void {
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

/**
 * A tiny reactive store: `set` merges partial state and notifies
 * subscribers once per call. Watch apps are small; there is no need for
 * selectors or batching machinery.
 */
export class Store<S extends object> {
  private listeners = new Set<StoreListener>()

  constructor(private state: S) {}

  get(): Readonly<S> {
    return this.state
  }

  set(partial: Partial<S>): void {
    this.state = { ...this.state, ...partial }
    notifyAll(this.listeners)
  }

  subscribe(listener: StoreListener): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }
}
