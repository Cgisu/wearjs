export type StoreListener = () => void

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
    for (const listener of Array.from(this.listeners)) {
      listener()
    }
  }

  subscribe(listener: StoreListener): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }
}
