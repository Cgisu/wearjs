/**
 * Source map v3 reader: answers "generated line and column -> source, line,
 * column, name". It needs no dependency, never throws on a map it cannot read
 * and never guesses: a position the map does not cover has no answer.
 *
 * Lines and columns here follow the form of a browser stack: lines count from
 * 1 and columns count from 1.
 */

export interface OriginalPosition {
  /** The entry of the map's `sources`, with `sourceRoot` in front when the map has one. */
  source: string
  /** 1-based. */
  line: number
  /** 1-based. */
  column: number
  name?: string
}

export interface SourceMapIndex {
  readonly sources: readonly string[]
  /** The map's `sourcesContent` entry for `source`, when the map carries one. */
  contentOf(source: string): string | undefined
  /** `undefined` when the map does not cover the position. */
  lookup(line: number, column: number): OriginalPosition | undefined
  /**
   * Every mapping of one generated line that points into a source, left to
   * right, with the 1-based generated column it starts at. Empty for a line
   * the map does not cover.
   */
  onLine(line: number): (OriginalPosition & { generatedColumn: number })[]
}

const BASE64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
const DIGITS: Record<string, number> = {}
for (let i = 0; i < BASE64.length; i++) {
  DIGITS[BASE64[i]] = i
}

const CONTINUATION = 32
const VALUE_MASK = 31
// Beyond 32 bits of payload a value would not stay exact in a JavaScript number.
const MAX_SHIFT = 30

/**
 * Decode the base64 VLQ values of one segment string (`AAgBC`) into numbers.
 * Returns `undefined` for a character outside the alphabet or a value that
 * stops in the middle.
 */
export const decodeVlq = (text: string): number[] | undefined => {
  const values: number[] = []
  let value = 0
  let shift = 0
  for (let i = 0; i < text.length; i++) {
    const digit = DIGITS[text[i]]
    if (digit === undefined) {
      return undefined
    }
    if (shift > MAX_SHIFT) {
      return undefined
    }
    value += (digit & VALUE_MASK) * 2 ** shift
    if (digit & CONTINUATION) {
      shift += 5
    } else {
      // The lowest bit is the sign.
      const magnitude = Math.floor(value / 2)
      values.push(value % 2 === 1 && magnitude !== 0 ? -magnitude : magnitude)
      value = 0
      shift = 0
    }
  }
  return shift === 0 ? values : undefined
}

// One segment is stored as [generatedColumn, source, line, column, name], with
// -1 for "absent"; a segment with a single field maps to nothing.
const STRIDE = 5

const decodeMappings = (mappings: string): Int32Array[] | undefined => {
  const lines: Int32Array[] = []
  let source = 0
  let originalLine = 0
  let originalColumn = 0
  let name = 0
  for (const text of mappings.split(';')) {
    let generatedColumn = 0
    const segments: number[] = []
    if (text !== '') {
      for (const part of text.split(',')) {
        if (part === '') {
          continue
        }
        const fields = decodeVlq(part)
        if (
          fields === undefined ||
          (fields.length !== 1 && fields.length !== 4 && fields.length !== 5)
        ) {
          return undefined
        }
        generatedColumn += fields[0]
        if (fields.length === 1) {
          segments.push(generatedColumn, -1, -1, -1, -1)
          continue
        }
        source += fields[1]
        originalLine += fields[2]
        originalColumn += fields[3]
        if (fields.length === 5) {
          name += fields[4]
        }
        segments.push(
          generatedColumn,
          source,
          originalLine,
          originalColumn,
          fields.length === 5 ? name : -1,
        )
      }
    }
    lines.push(Int32Array.from(segments))
  }
  return lines
}

interface RawMap {
  version?: unknown
  sources?: unknown
  sourcesContent?: unknown
  sourceRoot?: unknown
  names?: unknown
  mappings?: unknown
}

const isStringArray = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every(item => typeof item === 'string')

const joinRoot = (root: string, source: string): string => {
  if (root === '' || /^[a-z][a-z0-9+.-]*:/i.test(source) || source.startsWith('/')) {
    return source
  }
  return `${root.replace(/\/+$/, '')}/${source}`
}

/**
 * Read a source map (its JSON text or the parsed object). Returns `undefined`
 * for anything that is not a version 3 map with readable mappings; index maps
 * (`sections`) are not supported.
 */
export const parseSourceMap = (input: string | object): SourceMapIndex | undefined => {
  let raw: RawMap
  try {
    raw = (typeof input === 'string' ? JSON.parse(input) : input) as RawMap
  } catch {
    return undefined
  }
  if (
    typeof raw !== 'object' ||
    raw === null ||
    raw.version !== 3 ||
    typeof raw.mappings !== 'string' ||
    !isStringArray(raw.sources)
  ) {
    return undefined
  }
  const root = typeof raw.sourceRoot === 'string' ? raw.sourceRoot : ''
  const sources = raw.sources.map(source => joinRoot(root, source))
  const names = isStringArray(raw.names) ? raw.names : []
  const contents = Array.isArray(raw.sourcesContent) ? raw.sourcesContent : []
  const lines = decodeMappings(raw.mappings)
  if (lines === undefined) {
    return undefined
  }
  const resolveAt = (segments: Int32Array, at: number): OriginalPosition | undefined => {
    const sourceIndex = segments[at + 1]
    if (sourceIndex < 0 || sourceIndex >= sources.length) {
      return undefined
    }
    const nameIndex = segments[at + 4]
    const name = nameIndex >= 0 ? names[nameIndex] : undefined
    return {
      source: sources[sourceIndex],
      line: segments[at + 2] + 1,
      column: segments[at + 3] + 1,
      ...(name === undefined ? {} : { name }),
    }
  }
  return {
    sources,
    onLine(line) {
      const segments = Number.isInteger(line) && line >= 1 ? lines[line - 1] : undefined
      const found: (OriginalPosition & { generatedColumn: number })[] = []
      for (let at = 0; segments !== undefined && at < segments.length; at += STRIDE) {
        const position = resolveAt(segments, at)
        if (position) {
          found.push({ generatedColumn: segments[at] + 1, ...position })
        }
      }
      return found
    },
    contentOf(source) {
      const content = contents[sources.indexOf(source)]
      return typeof content === 'string' ? content : undefined
    },
    lookup(line, column) {
      if (!Number.isInteger(line) || !Number.isInteger(column) || line < 1 || column < 1) {
        return undefined
      }
      const segments = lines[line - 1]
      if (segments === undefined || segments.length === 0) {
        return undefined
      }
      // The last segment that starts at or before the column covers it.
      const target = column - 1
      let low = 0
      let high = segments.length / STRIDE - 1
      let found = -1
      while (low <= high) {
        const mid = (low + high) >> 1
        if (segments[mid * STRIDE] <= target) {
          found = mid
          low = mid + 1
        } else {
          high = mid - 1
        }
      }
      if (found < 0) {
        return undefined
      }
      return resolveAt(segments, found * STRIDE)
    },
  }
}

const INLINE_MAP =
  /\/\/# sourceMappingURL=data:application\/json(?:;charset=[^;,]+)?;base64,([A-Za-z0-9+/=]+)\s*$/

/** The JSON text of the source map an esbuild `inline` bundle ends with. */
export const extractInlineSourceMap = (code: string): string | undefined => {
  // Only the tail can hold it; a search over the whole bundle would be slow.
  const start = code.lastIndexOf('//# sourceMappingURL=')
  if (start < 0) {
    return undefined
  }
  const match = INLINE_MAP.exec(code.slice(start))
  return match ? Buffer.from(match[1], 'base64').toString('utf8') : undefined
}

/** The base64 VLQ text of `values`, one segment: the inverse of {@link decodeVlq}. */
export const encodeVlq = (values: readonly number[]): string => {
  let out = ''
  for (const value of values) {
    // The lowest bit is the sign. Arithmetic, not shifts, so a value above
    // 2 ** 30 keeps its bits.
    let rest = value < 0 ? -value * 2 + 1 : value * 2
    do {
      let digit = rest % 32
      rest = Math.floor(rest / 32)
      if (rest > 0) {
        digit += CONTINUATION
      }
      out += BASE64[digit]
    } while (rest > 0)
  }
  return out
}

/** A source map v3 as JSON writes it. */
export interface EncodedSourceMap {
  version: 3
  sources: string[]
  sourcesContent?: (string | null)[]
  names: string[]
  mappings: string
}

/** One mapped segment of a generated line, with 0-based columns and lines as the format counts. */
interface Segment {
  generatedColumn: number
  source: number
  line: number
  column: number
  name?: number
}

/** The `mappings` text of `lines`, each a list of segments in column order. */
const encodeMappings = (lines: readonly (readonly Segment[])[]): string => {
  let source = 0
  let line = 0
  let column = 0
  let name = 0
  return lines
    .map(segments => {
      let generatedColumn = 0
      return segments
        .map(segment => {
          const fields = [
            segment.generatedColumn - generatedColumn,
            segment.source - source,
            segment.line - line,
            segment.column - column,
          ]
          generatedColumn = segment.generatedColumn
          source = segment.source
          line = segment.line
          column = segment.column
          if (segment.name !== undefined) {
            fields.push(segment.name - name)
            name = segment.name
          }
          return encodeVlq(fields)
        })
        .join(',')
    })
    .join(';')
}

/**
 * One map from two stages: `outer` maps the final text to an intermediate
 * one, `inner` maps that intermediate text to the sources (the lowering's map
 * and esbuild's map of a development device bundle). Every segment of
 * `outer` whose position `inner` covers becomes a segment of the result,
 * which points where `inner` points, with `inner`'s name; a segment that
 * `inner` does not cover is left out. `lineOffset` empty lines come first,
 * for lines a script carries in front of the text `outer` describes. Each
 * source keeps `inner`'s content when `inner` has it. Undefined when either
 * map cannot be read.
 */
export function composeMaps(
  outer: string | object,
  inner: string | object,
  options: { lineOffset?: number } = {},
): EncodedSourceMap | undefined {
  const first = parseSourceMap(outer)
  const second = parseSourceMap(inner)
  if (first === undefined || second === undefined) {
    return undefined
  }
  const raw = (typeof outer === 'string' ? JSON.parse(outer) : outer) as RawMap
  const lineCount = (raw.mappings as string).split(';').length
  const sources: string[] = []
  const names: string[] = []
  const indexIn = (list: string[], value: string): number => {
    const at = list.indexOf(value)
    if (at >= 0) {
      return at
    }
    list.push(value)
    return list.length - 1
  }
  const lines: Segment[][] = []
  for (let i = 0; i < (options.lineOffset ?? 0); i++) {
    lines.push([])
  }
  for (let line = 1; line <= lineCount; line++) {
    const segments: Segment[] = []
    for (const step of first.onLine(line)) {
      const original = second.lookup(step.line, step.column)
      if (original === undefined) {
        continue
      }
      segments.push({
        generatedColumn: step.generatedColumn - 1,
        source: indexIn(sources, original.source),
        line: original.line - 1,
        column: original.column - 1,
        ...(original.name === undefined ? {} : { name: indexIn(names, original.name) }),
      })
    }
    lines.push(segments)
  }
  const contents = sources.map(source => second.contentOf(source) ?? null)
  return {
    version: 3,
    sources,
    ...(contents.some(content => content !== null) ? { sourcesContent: contents } : {}),
    names,
    mappings: encodeMappings(lines),
  }
}

/**
 * `map` with `lineOffset` empty lines in front, for a script that carries
 * lines in front of the text the map describes. Undefined when the map
 * cannot be read.
 */
export function offsetMap(map: string | object, lineOffset: number): EncodedSourceMap | undefined {
  if (parseSourceMap(map) === undefined) {
    return undefined
  }
  const raw = (typeof map === 'string' ? JSON.parse(map) : map) as RawMap
  return {
    ...(raw as EncodedSourceMap),
    version: 3,
    mappings: ';'.repeat(lineOffset) + (raw.mappings as string),
  }
}

/**
 * The map of a device bundle's final text: the lowering's map composed with
 * esbuild's, or esbuild's alone for the `stage1` form, with `lineOffset`
 * lines in front.
 */
export function composeBuildMaps(
  maps: { bundle: string | object; lowering?: string | object },
  options: { lineOffset?: number } = {},
): EncodedSourceMap | undefined {
  return maps.lowering === undefined
    ? offsetMap(maps.bundle, options.lineOffset ?? 0)
    : composeMaps(maps.lowering, maps.bundle, options)
}

// Kept off the start of a line: a tool that reads this file, such as the
// test runner's transform, takes a comment there for the map of the file.
const INLINE_MAP_PREFIX = '//# sourceMappingURL=data:application/json;charset=utf-8;base64,'

/** The comment that carries `map` inline at the end of a script. */
export const inlineSourceMapComment = (map: object): string =>
  `${INLINE_MAP_PREFIX}${Buffer.from(JSON.stringify(map)).toString('base64')}`
