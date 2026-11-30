/** The kind of a JSON-like value, as shown in the value tree. `more` marks the "… N more" row of a capped container. */
export type ValueKind =
  'string' | 'number' | 'boolean' | 'null' | 'undefined' | 'array' | 'object' | 'more'

export interface ValueRow {
  /** Unique within one flattening: the escaped segments joined by `/` (a JSON Pointer; the root is the empty string). */
  readonly path: string
  /** The keys from the root to this value (`['profile', 'tags', '0']`). */
  readonly segments: readonly string[]
  readonly depth: number
  /** Property name or array index; empty for the root and for a `more` row. */
  readonly key: string
  readonly kind: ValueKind
  /** One-line rendering: the value for a leaf, a size summary for a container. */
  readonly preview: string
  /** The untruncated text when `preview` was cut short. */
  readonly full?: string
  /** A container with at least one child that the options allow to open. */
  readonly expandable: boolean
  readonly expanded: boolean
  /** On a `more` row: how many children are not listed. */
  readonly more?: number
  /** The raw value, for leaves and containers alike (absent on a `more` row). */
  readonly value?: unknown
}

export interface FlattenOptions {
  /** Children listed per container before a "… N more" row. Default 100. */
  maxChildren?: number
  /** Containers deeper than this are listed but cannot be opened. Default 12. */
  maxDepth?: number
  /** Characters of a string shown before it is cut. Default 80. */
  maxString?: number
  /** List the root itself as a row. Default false: a container root lists its children. */
  includeRoot?: boolean
}

export const DEFAULT_FLATTEN: Required<FlattenOptions> = {
  maxChildren: 100,
  maxDepth: 12,
  maxString: 80,
  includeRoot: false,
}

export function valueKind(value: unknown): Exclude<ValueKind, 'more'> {
  if (value === null) {
    return 'null'
  }
  if (Array.isArray(value)) {
    return 'array'
  }
  switch (typeof value) {
    case 'string':
      return 'string'
    case 'number':
      return 'number'
    case 'boolean':
      return 'boolean'
    case 'object':
      return 'object'
    default:
      // undefined, functions, symbols and bigints do not occur in JSON data.
      return 'undefined'
  }
}

const escapeSegment = (segment: string): string => segment.replace(/~/g, '~0').replace(/\//g, '~1')

/** The path string for a list of segments. */
export function pathOf(segments: readonly string[]): string {
  return segments.map(segment => `/${escapeSegment(segment)}`).join('')
}

const childEntries = (value: unknown, kind: ValueKind): [string, unknown][] =>
  kind === 'array'
    ? (value as unknown[]).map((item, index) => [String(index), item])
    : kind === 'object'
      ? Object.entries(value as Record<string, unknown>)
      : []

const plural = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`

function describe(
  value: unknown,
  kind: ValueKind,
  maxString: number,
): { preview: string; full?: string } {
  switch (kind) {
    case 'string': {
      const text = value as string
      const json = JSON.stringify(text)
      if (text.length <= maxString) {
        return { preview: json }
      }
      return { preview: `${JSON.stringify(text.slice(0, maxString))}…`, full: text }
    }
    case 'number':
    case 'boolean':
      return { preview: String(value) }
    case 'null':
      return { preview: 'null' }
    case 'array': {
      const size = (value as unknown[]).length
      return { preview: size === 0 ? '[]' : `[${plural(size, 'item', 'items')}]` }
    }
    case 'object': {
      const size = Object.keys(value as object).length
      return { preview: size === 0 ? '{}' : `{${plural(size, 'key', 'keys')}}` }
    }
    default:
      return { preview: 'undefined' }
  }
}

/**
 * Flatten a JSON-like value into the rows a tree shows, depth first. A
 * container lists its children only when its path is in `expanded`; a
 * container root (without `includeRoot`) always lists its children. The data
 * of the protocol cannot contain cycles; size is bounded by `maxChildren` and
 * `maxDepth` instead.
 */
export function flattenValue(
  value: unknown,
  expanded: ReadonlySet<string> = new Set(),
  options: FlattenOptions = {},
): ValueRow[] {
  const { maxChildren, maxDepth, maxString, includeRoot } = { ...DEFAULT_FLATTEN, ...options }
  const rows: ValueRow[] = []

  const visit = (
    item: unknown,
    segments: readonly string[],
    depth: number,
    open: boolean,
    listed: boolean,
  ): void => {
    const kind = valueKind(item)
    const children = childEntries(item, kind)
    const expandable = children.length > 0 && depth < maxDepth
    const path = pathOf(segments)
    const isOpen = expandable && open
    if (listed) {
      rows.push({
        path,
        segments,
        depth,
        key: segments[segments.length - 1] ?? '',
        kind,
        ...describe(item, kind, maxString),
        expandable,
        expanded: isOpen,
        value: item,
      })
    }
    if (!isOpen) {
      return
    }
    const shown = children.slice(0, maxChildren)
    for (const [key, child] of shown) {
      const next = [...segments, key]
      visit(child, next, listed ? depth + 1 : depth, expanded.has(pathOf(next)), true)
    }
    if (children.length > shown.length) {
      const more = children.length - shown.length
      rows.push({
        path: `${path}/…more`,
        segments: [...segments, '…more'],
        depth: listed ? depth + 1 : depth,
        key: '',
        kind: 'more',
        preview: `… ${more} more`,
        expandable: false,
        expanded: false,
        more,
      })
    }
  }

  const rootKind = valueKind(value)
  const container = rootKind === 'array' || rootKind === 'object'
  visit(value, [], 0, true, includeRoot || !container)
  return rows
}

/**
 * Paths of the containers to open for an initial view: those at most `depth`
 * levels below the root, where the root's own children are level 1. Depth 0
 * opens nothing; depth 1 opens the containers listed directly under the root.
 */
export function expandToDepth(
  value: unknown,
  depth: number,
  options: Pick<FlattenOptions, 'maxChildren'> = {},
): Set<string> {
  const { maxChildren } = { ...DEFAULT_FLATTEN, ...options }
  const open = new Set<string>()
  const visit = (item: unknown, segments: readonly string[], level: number): void => {
    for (const [key, child] of childEntries(item, valueKind(item)).slice(0, maxChildren)) {
      const next = [...segments, key]
      const childKind = valueKind(child)
      if ((childKind === 'array' || childKind === 'object') && level + 1 <= depth) {
        open.add(pathOf(next))
        visit(child, next, level + 1)
      }
    }
  }
  visit(value, [], 0)
  return open
}

/** Structural equality for JSON-like values. */
export function isEqualValue(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) {
    return true
  }
  const kind = valueKind(a)
  if (kind !== valueKind(b) || (kind !== 'array' && kind !== 'object')) {
    return false
  }
  const left = childEntries(a, kind)
  const right = childEntries(b, kind)
  if (left.length !== right.length) {
    return false
  }
  if (kind === 'array') {
    return left.every(([, item], index) => isEqualValue(item, right[index][1]))
  }
  const other = b as Record<string, unknown>
  return left.every(([key, item]) => key in other && isEqualValue(item, other[key]))
}
