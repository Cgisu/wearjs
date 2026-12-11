/**
 * The read contract between a state source and the UI runtime.
 *
 * While a screen renders, the runtime keeps a collection open; each source
 * the screen reads registers one {@link RenderRead} in it. When the render is
 * committed, the runtime subscribes to each of them, and after a write asks
 * {@link RenderRead.changed} whether a value read then differs now. wearx is
 * the built-in source; any other source registers through {@link trackRead}.
 *
 * The rules a source and the runtime keep:
 *
 * 1. `changed()` is called only from a listener of the same read's
 *    `subscribe`, outside any collection. It must not write.
 * 2. A `changed()` that throws counts as changed.
 * 3. A write that arrives while a render runs renders again, whatever
 *    `changed()` would say.
 * 4. Subscriptions are renewed at the commit of a render: the old ones end,
 *    then those of the committed render start.
 * 5. A render that throws commits nothing: its reads are dropped and the
 *    subscriptions of the last good render stay.
 * 6. A source that commits on its own schedule causes a render through a
 *    read whose `changed()` returns true.
 *
 * The collection and the named sources live in one slot on the global
 * object, {@link WearStateSlot}, which is made on first use. A source that
 * wants no dependency on this package writes to the slot directly, so that
 * two copies of a package in one bundle still share one collection.
 */

/** One source's reads during one collection. */
export interface RenderRead {
  /** Tell `listener` after each write to the source; returns an unsubscribe. */
  subscribe(listener: () => void): () => void
  /** Whether a value read in that collection differs now. */
  changed(): boolean
}

/** A source the developer tools show and patch, by its name. */
export interface NamedSource {
  getState(): Readonly<object>
  setState(partial: object): void
}

/** A change of a named source, as the developer tools receive it. */
export interface SourceChange {
  name: string
  state: Readonly<object>
  changedKeys: string[]
}

/**
 * The global slot, `globalThis.__WEAR_STATE__`; whoever needs it first makes
 * it. Every app bundles the code that reads it, so its keys are one letter.
 */
export interface WearStateSlot {
  /** The version of the slot's form. */
  v: 1
  /** The reads: the active collection, or undefined; one entry per source key. */
  r: Map<object, RenderRead> | undefined
  /** The named sources, for the developer tools. */
  s: Map<string, NamedSource>
  /** The observers, told of every change of a named source. */
  o: Set<(change: SourceChange) => void>
}

/** The slot on the global object, made on first use. */
export function stateSlot(): WearStateSlot {
  const scope = globalThis as { __WEAR_STATE__?: WearStateSlot }
  return (
    scope.__WEAR_STATE__ ||
    (scope.__WEAR_STATE__ = { v: 1, r: undefined, s: new Map(), o: new Set() })
  )
}

// The collections that wait for a nested one to end, innermost last.
const outer: (Map<object, RenderRead> | undefined)[] = []

/**
 * Open a collection. One opened while another is active nests: reads go to
 * the new one until {@link endReads}, which makes the outer one active again.
 */
export function beginReads(): void {
  const slot = stateSlot()
  outer.push(slot.r)
  slot.r = new Map()
}

/**
 * Close the collection opened by the matching {@link beginReads} and return
 * its reads, in the order the sources were first read. Without an open
 * collection it returns an empty list.
 */
export function endReads(): RenderRead[] {
  const slot = stateSlot()
  const reads = slot.r
  if (!reads) {
    return []
  }
  slot.r = outer.pop()
  return Array.from(reads.values())
}

/**
 * Register a read of the source `key` with the active collection: the read
 * already registered under `key`, or the one `make` returns. Undefined when
 * no collection is active, so a read outside a render records nothing. The
 * source keeps what it read in the returned read.
 */
export function trackRead<R extends RenderRead>(key: object, make: () => R): R | undefined {
  const reads = stateSlot().r
  if (!reads) {
    return undefined
  }
  let read = reads.get(key) as R | undefined
  if (!read) {
    read = make()
    reads.set(key, read)
  }
  return read
}

/** Run `run` with no active collection: what it reads is not recorded. */
export function untracked<T>(run: () => T): T {
  const slot = stateSlot()
  const reads = slot.r
  slot.r = undefined
  try {
    return run()
  } finally {
    slot.r = reads
  }
}
