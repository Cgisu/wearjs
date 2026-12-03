/**
 * Where a key path is in the text of a JSON file, for diagnostics on
 * `wear.config.json`. A small scanner, not `JSON.parse`, because the parse
 * result has no positions. Positions are 0-based lines and UTF-16 columns,
 * as the editor counts them.
 */

export interface TextPosition {
  line: number
  character: number
}

export interface TextRange {
  start: TextPosition
  end: TextPosition
}

/** Keys and array indexes from the top of the document, e.g. `['network', 'allow', 1]`. */
export type KeyPath = readonly (string | number)[]

interface Span {
  start: number
  end: number
}

type JsonNode =
  | ({ kind: 'object'; properties: { key: string; keySpan: Span; value: JsonNode }[] } & Span)
  | ({ kind: 'array'; items: JsonNode[] } & Span)
  | ({ kind: 'value' } & Span)

class ScanError extends Error {}

const LITERAL = /^(?:true|false|null|-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?)$/

/** Parse `text` into nodes with offsets; throws `ScanError` for text that is not JSON. */
function scan(text: string): JsonNode {
  let at = text.charCodeAt(0) === 0xfeff ? 1 : 0

  const skipWhitespace = (): void => {
    while (at < text.length && ' \t\n\r'.includes(text[at])) at++
  }
  const expect = (char: string): void => {
    if (text[at] !== char) throw new ScanError(`expected ${char} at ${at}`)
    at++
  }
  const stringToken = (): Span => {
    const start = at
    expect('"')
    while (at < text.length && text[at] !== '"') {
      if (text.charCodeAt(at) < 0x20) throw new ScanError(`control character at ${at}`)
      at += text[at] === '\\' ? 2 : 1
    }
    expect('"')
    return { start, end: at }
  }
  const value = (): JsonNode => {
    skipWhitespace()
    const start = at
    const char = text[at]
    if (char === '{') {
      at++
      const properties: { key: string; keySpan: Span; value: JsonNode }[] = []
      skipWhitespace()
      if (text[at] === '}') {
        at++
        return { kind: 'object', properties, start, end: at }
      }
      for (;;) {
        skipWhitespace()
        const keySpan = stringToken()
        const key = JSON.parse(text.slice(keySpan.start, keySpan.end)) as string
        skipWhitespace()
        expect(':')
        properties.push({ key, keySpan, value: value() })
        skipWhitespace()
        if (text[at] === ',') {
          at++
          continue
        }
        expect('}')
        return { kind: 'object', properties, start, end: at }
      }
    }
    if (char === '[') {
      at++
      const items: JsonNode[] = []
      skipWhitespace()
      if (text[at] === ']') {
        at++
        return { kind: 'array', items, start, end: at }
      }
      for (;;) {
        items.push(value())
        skipWhitespace()
        if (text[at] === ',') {
          at++
          continue
        }
        expect(']')
        return { kind: 'array', items, start, end: at }
      }
    }
    if (char === '"') {
      return { kind: 'value', ...stringToken() }
    }
    while (at < text.length && /[\w+\-.]/.test(text[at])) at++
    if (!LITERAL.test(text.slice(start, at))) throw new ScanError(`unexpected token at ${start}`)
    return { kind: 'value', start, end: at }
  }

  const root = value()
  skipWhitespace()
  if (at !== text.length) throw new ScanError(`unexpected text at ${at}`)
  return root
}

/** Offsets of the starts of lines; `\r\n`, `\n` and `\r` each end a line. */
const lineStarts = (text: string): number[] => {
  const starts = [0]
  for (let i = 0; i < text.length; i++) {
    const char = text[i]
    if (char === '\r' && text[i + 1] === '\n') i++
    if (char === '\r' || char === '\n') starts.push(i + 1)
  }
  return starts
}

const toPosition = (starts: number[], offset: number): TextPosition => {
  let low = 0
  let high = starts.length - 1
  while (low < high) {
    const middle = Math.ceil((low + high) / 2)
    if (starts[middle] <= offset) low = middle
    else high = middle - 1
  }
  return { line: low, character: offset - starts[low] }
}

/** The whole first line, where a finding goes when its key is not in the file. */
export const firstLineRange = (text: string): TextRange => {
  const end = text.search(/\r|\n/)
  const start = text.charCodeAt(0) === 0xfeff ? 1 : 0
  return {
    start: { line: 0, character: start },
    end: { line: 0, character: end === -1 ? text.length : end },
  }
}

/** True when `JSON.parse`, which the CLI reads the file with, accepts `text`. */
export const isJson = (text: string): boolean => {
  try {
    JSON.parse(text)
    return true
  } catch {
    return false
  }
}

/**
 * The range of `path` in `text`: the key of the last property (the property
 * that holds the value), or the element for an array index. When the key is
 * not in the file (a finding about a missing key), or the text is not JSON,
 * the first line. A duplicate key resolves to its last occurrence, the one
 * `JSON.parse` keeps.
 */
export function locateKeyPath(text: string, path: KeyPath): TextRange {
  let root: JsonNode
  try {
    root = scan(text)
  } catch (error) {
    if (error instanceof ScanError || error instanceof SyntaxError) return firstLineRange(text)
    throw error
  }
  let node: JsonNode = root
  let found: Span | undefined
  for (const segment of path) {
    if (node.kind === 'object' && typeof segment === 'string') {
      const property = node.properties.filter(candidate => candidate.key === segment).pop()
      if (!property) return firstLineRange(text)
      found = property.keySpan
      node = property.value
    } else if (node.kind === 'array' && typeof segment === 'number') {
      const item = node.items[segment]
      if (!item) return firstLineRange(text)
      found = item
      node = item
    } else {
      return firstLineRange(text)
    }
  }
  if (!found) return firstLineRange(text)
  const starts = lineStarts(text)
  return { start: toPosition(starts, found.start), end: toPosition(starts, found.end) }
}
