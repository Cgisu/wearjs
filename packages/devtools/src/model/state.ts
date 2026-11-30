import type { PatchStoreCommand, SetStateCommand } from '@wearjs/core/devtools'
import type { ParseResult } from './input'
import { isEqualValue, valueKind } from './value'

const isRecord = (value: unknown): value is Record<string, unknown> => valueKind(value) === 'object'

export type DiffStatus = 'added' | 'removed' | 'changed'

export interface DiffEntry {
  readonly key: string
  readonly status: DiffStatus
  readonly before?: unknown
  readonly after?: unknown
}

export interface StateDiff {
  /** Added, removed and changed top-level keys: keys of the later state first, then removed ones. */
  readonly entries: readonly DiffEntry[]
  readonly added: readonly string[]
  readonly removed: readonly string[]
  readonly changed: readonly string[]
  /** Keys present in both and equal. */
  readonly unchanged: number
}

/**
 * Compare two states by their top-level keys. A state that is not an object
 * counts as empty. Without `before`, every key of `after` is added.
 */
export function diffState(before: unknown, after: unknown): StateDiff {
  const previous = isRecord(before) ? before : {}
  const next = isRecord(after) ? after : {}
  const entries: DiffEntry[] = []
  let unchanged = 0
  for (const key of Object.keys(next)) {
    if (!(key in previous)) {
      entries.push({ key, status: 'added', after: next[key] })
    } else if (!isEqualValue(previous[key], next[key])) {
      entries.push({ key, status: 'changed', before: previous[key], after: next[key] })
    } else {
      unchanged++
    }
  }
  for (const key of Object.keys(previous)) {
    if (!(key in next)) {
      entries.push({ key, status: 'removed', before: previous[key] })
    }
  }
  const keysOf = (status: DiffStatus): string[] =>
    entries.filter(entry => entry.status === status).map(entry => entry.key)
  return {
    entries,
    added: keysOf('added'),
    removed: keysOf('removed'),
    changed: keysOf('changed'),
    unchanged,
  }
}

/** A copy of `value` with the leaf at `segments` replaced; containers on the way are copied, the rest is shared. */
export function setIn(value: unknown, segments: readonly string[], replacement: unknown): unknown {
  if (segments.length === 0) {
    return replacement
  }
  const [head, ...rest] = segments
  if (Array.isArray(value)) {
    const copy = value.slice()
    copy[Number(head)] = setIn(value[Number(head)], rest, replacement)
    return copy
  }
  const source = isRecord(value) ? value : {}
  return { ...source, [head]: setIn(source[head], rest, replacement) }
}

/**
 * The smallest top-level partial that carries an edit. The commands merge at
 * the top level only, so an edit inside a nested value sends the whole
 * changed top-level key.
 */
export function smallestPartial(
  state: unknown,
  segments: readonly string[],
  replacement: unknown,
): Record<string, unknown> {
  if (segments.length === 0) {
    throw new Error('An edit needs a key')
  }
  const key = segments[0]
  const current = isRecord(state) ? state[key] : undefined
  return { [key]: setIn(current, segments.slice(1), replacement) }
}

/** `setState` for the app state, `patchStore` for a named store. */
export function stateCommand(
  store: string | undefined,
  partial: Record<string, unknown>,
): SetStateCommand | PatchStoreCommand {
  return store === undefined
    ? { type: 'setState', partial }
    : { type: 'patchStore', store, partial }
}

/** The command for editing one leaf, or the reason the input was refused. */
export function editCommand(
  store: string | undefined,
  state: unknown,
  segments: readonly string[],
  parsed: ParseResult<unknown>,
): ParseResult<SetStateCommand | PatchStoreCommand> {
  if (!parsed.ok) {
    return parsed
  }
  if (segments.length === 0) {
    return { ok: false, message: 'Only a value inside the state can be edited.' }
  }
  return { ok: true, value: stateCommand(store, smallestPartial(state, segments, parsed.value)) }
}

export interface Restore {
  readonly command: SetStateCommand | PatchStoreCommand
  /** Keys the current state has and the snapshot lacks: the commands merge, so they keep their value. */
  readonly keptKeys: readonly string[]
}

/** Send a recorded snapshot back through the command that edits its scope. */
export function restoreCommand(
  store: string | undefined,
  snapshot: unknown,
  current: unknown,
): Restore | undefined {
  if (!isRecord(snapshot)) {
    return undefined
  }
  const now = isRecord(current) ? current : {}
  return {
    command: stateCommand(store, { ...snapshot }),
    keptKeys: Object.keys(now).filter(key => !(key in snapshot)),
  }
}
