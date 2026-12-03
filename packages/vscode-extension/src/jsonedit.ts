/**
 * Reading and changing one property of `wear.config.json` as text, so an edit
 * keeps the rest of the file as it was: its indentation, line endings, key
 * order and comments. The parser accepts comments and trailing commas (what
 * an editor tolerates while the file is being written); an edit is refused,
 * never guessed, when the text is not an object or the path crosses a value
 * that is not an object.
 */

/** A replacement of `length` characters at `offset` with `text`. */
export interface TextEdit {
  offset: number
  length: number
  text: string
}

interface Span {
  start: number
  /** Offset after the node's last character. */
  end: number
}

export interface JsonProperty {
  key: string
  keySpan: Span
  value: JsonNode
}

export type JsonNode =
  | ({
      kind: 'object'
      properties: JsonProperty[]
      /** End of the last token or comment before the closing brace. */
      contentEnd: number
      /** Offset of a comma after the last property, when there is one. */
      trailingComma?: number
    } & Span)
  | ({ kind: 'array'; items: JsonNode[] } & Span)
  | ({ kind: 'value'; value: unknown } & Span)

class ParseError extends Error {}

const LITERAL = /^(?:true|false|null|-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?)$/

/** Parse JSON with comments and trailing commas into nodes with offsets; undefined when it is not. */
export const parseJsonc = (text: string): JsonNode | undefined => {
  try {
    return parse(text)
  } catch (error) {
    if (error instanceof ParseError) {
      return undefined
    }
    throw error
  }
}

function parse(text: string): JsonNode {
  let at = text.charCodeAt(0) === 0xfeff ? 1 : 0
  /** End of the last token or comment consumed. */
  let lastContent = at

  const skipTrivia = (): void => {
    for (;;) {
      while (at < text.length && ' \t\n\r'.includes(text[at])) at++
      if (text.startsWith('//', at)) {
        while (at < text.length && text[at] !== '\n' && text[at] !== '\r') at++
        lastContent = at
      } else if (text.startsWith('/*', at)) {
        const close = text.indexOf('*/', at + 2)
        if (close < 0) throw new ParseError('unterminated comment')
        at = close + 2
        lastContent = at
      } else {
        return
      }
    }
  }
  const expect = (char: string): void => {
    if (text[at] !== char) throw new ParseError(`expected ${char} at ${at}`)
    at++
    lastContent = at
  }
  const stringToken = (): Span & { value: string } => {
    const start = at
    expect('"')
    while (at < text.length && text[at] !== '"') {
      if (text.charCodeAt(at) < 0x20) throw new ParseError(`control character at ${at}`)
      at += text[at] === '\\' ? 2 : 1
    }
    expect('"')
    let value: string
    try {
      value = JSON.parse(text.slice(start, at)) as string
    } catch {
      throw new ParseError(`bad string at ${start}`)
    }
    return { start, end: at, value }
  }
  const value = (): JsonNode => {
    skipTrivia()
    const start = at
    const char = text[at]
    if (char === '{') {
      at++
      lastContent = at
      const properties: JsonProperty[] = []
      let trailingComma: number | undefined
      for (;;) {
        skipTrivia()
        if (text[at] === '}') break
        const key = stringToken()
        skipTrivia()
        expect(':')
        properties.push({
          key: key.value,
          keySpan: { start: key.start, end: key.end },
          value: value(),
        })
        skipTrivia()
        if (text[at] === ',') {
          trailingComma = at
          expect(',')
          continue
        }
        trailingComma = undefined
        if (text[at] !== '}') throw new ParseError(`expected , or } at ${at}`)
      }
      const contentEnd = lastContent
      expect('}')
      return { kind: 'object', properties, contentEnd, trailingComma, start, end: at }
    }
    if (char === '[') {
      at++
      lastContent = at
      const items: JsonNode[] = []
      for (;;) {
        skipTrivia()
        if (text[at] === ']') break
        items.push(value())
        skipTrivia()
        if (text[at] === ',') {
          expect(',')
          continue
        }
        if (text[at] !== ']') throw new ParseError(`expected , or ] at ${at}`)
      }
      expect(']')
      return { kind: 'array', items, start, end: at }
    }
    if (char === '"') {
      const token = stringToken()
      return { kind: 'value', value: token.value, start, end: at }
    }
    while (at < text.length && /[\w.+-]/.test(text[at])) at++
    const literal = text.slice(start, at)
    if (!LITERAL.test(literal)) throw new ParseError(`unexpected token at ${start}`)
    lastContent = at
    return { kind: 'value', value: JSON.parse(literal) as unknown, start, end: at }
  }

  const root = value()
  skipTrivia()
  if (at !== text.length) throw new ParseError(`unexpected text at ${at}`)
  return root
}

/** The last property named `key` (the one `JSON.parse` keeps), when `node` is an object. */
export const propertyOf = (node: JsonNode | undefined, key: string): JsonProperty | undefined =>
  node?.kind === 'object' ? node.properties.filter(p => p.key === key).pop() : undefined

/** The plain value of a node: objects and arrays as `JSON.parse` would give them. */
export const valueOf = (node: JsonNode): unknown => {
  switch (node.kind) {
    case 'value':
      return node.value
    case 'array':
      return node.items.map(valueOf)
    case 'object':
      return Object.fromEntries(node.properties.map(p => [p.key, valueOf(p.value)]))
  }
}

const lineStart = (text: string, offset: number): number => text.lastIndexOf('\n', offset - 1) + 1

/** The whitespace in front of `offset` when nothing else precedes it on its line. */
const indentBefore = (text: string, offset: number): string | undefined => {
  const before = text.slice(lineStart(text, offset), offset)
  return /^[ \t]*$/.test(before) ? before : undefined
}

/** The whitespace at the start of the line that holds `offset`. */
const lineIndent = (text: string, offset: number): string =>
  (/^[ \t]*/.exec(text.slice(lineStart(text, offset))) ?? [''])[0]

const hasNewline = (text: string, from: number, to: number): boolean =>
  /[\r\n]/.test(text.slice(from, to))

/** One level of indentation, as the document uses it: from its first nested key, else two spaces. */
const indentUnit = (text: string, root: JsonNode): string => {
  if (root.kind === 'object') {
    for (const property of root.properties) {
      const indent = indentBefore(text, property.keySpan.start)
      if (indent) return indent
    }
  }
  return '  '
}

export type EditResult = { ok: true; edits: TextEdit[] } | { ok: false; reason: string }

/** Edits that add `"key": valueText` as the last property of `object`. */
const insertProperty = (
  text: string,
  object: Extract<JsonNode, { kind: 'object' }>,
  key: string,
  valueText: (indent: string) => string,
  unit: string,
  eol: string,
): TextEdit[] => {
  const close = object.end - 1
  const entry = (indent: string): string => `${JSON.stringify(key)}: ${valueText(indent)}`
  const last = object.properties[object.properties.length - 1]
  if (last) {
    const multiline = hasNewline(text, object.contentEnd, close)
    if (multiline) {
      // The indentation of the last key's line, also when a comment precedes the key.
      const indent = lineIndent(text, last.keySpan.start)
      const added = `${eol}${indent}${entry(indent)}`
      if (object.trailingComma !== undefined) {
        return [{ offset: object.contentEnd, length: 0, text: added }]
      }
      // The comma goes right after the value, before a comment that follows it.
      return object.contentEnd === last.value.end
        ? [{ offset: last.value.end, length: 0, text: `,${added}` }]
        : [
            { offset: last.value.end, length: 0, text: ',' },
            { offset: object.contentEnd, length: 0, text: added },
          ]
    }
    return object.trailingComma === undefined
      ? [{ offset: last.value.end, length: 0, text: `, ${entry('')}` }]
      : [{ offset: object.trailingComma + 1, length: 0, text: ` ${entry('')}` }]
  }
  // An empty object: keep it on one line when the document is on one line.
  const objectIndent = lineIndent(text, object.start)
  const childIndent = `${objectIndent}${unit}`
  const inner = text.slice(object.start + 1, close)
  if (inner.trim() !== '') {
    // Only comments inside: add after them.
    return hasNewline(text, object.contentEnd, close)
      ? [
          {
            offset: object.contentEnd,
            length: 0,
            text: `${eol}${childIndent}${entry(childIndent)}`,
          },
        ]
      : [{ offset: object.contentEnd, length: 0, text: ` ${entry('')}` }]
  }
  if (!hasNewline(text, 0, text.length)) {
    return [{ offset: object.start + 1, length: inner.length, text: ` ${entry('')} ` }]
  }
  return [
    {
      offset: object.start + 1,
      length: inner.length,
      text: `${eol}${childIndent}${entry(childIndent)}${eol}${objectIndent}`,
    },
  ]
}

/**
 * The edits that set `path` (object keys from the top) to `value`, a JSON
 * literal. An existing value is replaced in place; a missing key is added as
 * the last property of its object, with the objects on the way created, in
 * the indentation and line endings the file already uses.
 */
export const setValueEdits = (
  text: string,
  path: readonly string[],
  value: unknown,
): EditResult => {
  const root = parseJsonc(text)
  if (!root) {
    return { ok: false, reason: 'wear.config.json is not valid JSON.' }
  }
  if (root.kind !== 'object') {
    return { ok: false, reason: 'wear.config.json does not hold a JSON object.' }
  }
  if (path.length === 0) {
    return { ok: false, reason: 'No key to set.' }
  }
  const eol = text.includes('\r\n') ? '\r\n' : '\n'
  const unit = indentUnit(text, root)
  const literal = jsonLiteral(value)
  if (literal === undefined) {
    return { ok: false, reason: 'The value is not JSON.' }
  }
  let object: Extract<JsonNode, { kind: 'object' }> = root
  for (let depth = 0; depth < path.length; depth++) {
    const key = path[depth]
    const property = propertyOf(object, key)
    if (depth === path.length - 1) {
      if (property) {
        const { start, end } = property.value
        return { ok: true, edits: [{ offset: start, length: end - start, text: literal }] }
      }
      return { ok: true, edits: insertProperty(text, object, key, () => literal, unit, eol) }
    }
    if (!property) {
      // Build the missing objects for the rest of the path as one nested value.
      const rest = path.slice(depth + 1)
      const multiline = hasNewline(text, 0, text.length)
      const nested = (indent: string, keys: readonly string[]): string => {
        const [head, ...tail] = keys
        const inner = tail.length === 0 ? literal : nested(`${indent}${unit}`, tail)
        return multiline
          ? `{${eol}${indent}${unit}${JSON.stringify(head)}: ${inner}${eol}${indent}}`
          : `{ ${JSON.stringify(head)}: ${inner} }`
      }
      return {
        ok: true,
        edits: insertProperty(text, object, key, indent => nested(indent, rest), unit, eol),
      }
    }
    if (property.value.kind !== 'object') {
      return {
        ok: false,
        reason: `"${path.slice(0, depth + 1).join('.')}" in wear.config.json is not an object.`,
      }
    }
    object = property.value
  }
  return { ok: false, reason: 'No key to set.' }
}

/** A value as one line of JSON; undefined for what JSON cannot hold (a function, `undefined`, a cycle). */
const jsonLiteral = (value: unknown): string | undefined => {
  try {
    return typeof value === 'number' && !Number.isFinite(value) ? undefined : JSON.stringify(value)
  } catch {
    return undefined
  }
}

/** The offset of the comma that follows `offset` past whitespace and comments, if there is one. */
const commaAfter = (text: string, offset: number): number | undefined => {
  let at = offset
  for (;;) {
    while (at < text.length && ' \t\n\r'.includes(text[at])) at++
    if (text.startsWith('//', at)) {
      while (at < text.length && text[at] !== '\n' && text[at] !== '\r') at++
    } else if (text.startsWith('/*', at)) {
      const close = text.indexOf('*/', at + 2)
      if (close < 0) return undefined
      at = close + 2
    } else {
      return text[at] === ',' ? at : undefined
    }
  }
}

/** Where the line of `offset` starts when only whitespace precedes it there; otherwise `offset`. */
const lineStartIfAlone = (text: string, offset: number): number =>
  indentBefore(text, offset) === undefined ? offset : lineStart(text, offset)

/**
 * The edits that delete the property at `path` (object keys from the top),
 * with its comma, and its line when it has one of its own; the rest of the
 * file stays as it was. A key that is not there needs no edit.
 */
export const removeValueEdits = (text: string, path: readonly string[]): EditResult => {
  const root = parseJsonc(text)
  if (!root) {
    return { ok: false, reason: 'wear.config.json is not valid JSON.' }
  }
  if (root.kind !== 'object') {
    return { ok: false, reason: 'wear.config.json does not hold a JSON object.' }
  }
  if (path.length === 0) {
    return { ok: false, reason: 'No key to remove.' }
  }
  let object: Extract<JsonNode, { kind: 'object' }> = root
  for (let depth = 0; depth < path.length - 1; depth++) {
    const property = propertyOf(object, path[depth])
    if (!property) {
      return { ok: true, edits: [] }
    }
    if (property.value.kind !== 'object') {
      return {
        ok: false,
        reason: `"${path.slice(0, depth + 1).join('.')}" in wear.config.json is not an object.`,
      }
    }
    object = property.value
  }
  const key = path[path.length - 1]
  const indexes = object.properties
    .map((property, index) => (property.key === key ? index : -1))
    .filter(index => index >= 0)
  if (indexes.length === 0) {
    return { ok: true, edits: [] }
  }
  if (indexes.length > 1) {
    return { ok: false, reason: `"${path.join('.')}" appears more than once in wear.config.json.` }
  }
  const index = indexes[0]
  const property = object.properties[index]
  const next = object.properties[index + 1]
  const start = lineStartIfAlone(text, property.keySpan.start)
  if (next) {
    // Up to the next key: the comma and the comments of this property's line go with it.
    return {
      ok: true,
      edits: [
        { offset: start, length: lineStartIfAlone(text, next.keySpan.start) - start, text: '' },
      ],
    }
  }
  // The last property: its comma, its own line with the line break before it,
  // and the comma of the property before it.
  const end = object.trailingComma !== undefined ? object.trailingComma + 1 : property.value.end
  const from =
    start !== property.keySpan.start && start > 0
      ? start - (text[start - 2] === '\r' ? 2 : 1)
      : start
  const edits: TextEdit[] = [{ offset: from, length: end - from, text: '' }]
  const previous = object.properties[index - 1]
  const comma = previous ? commaAfter(text, previous.value.end) : undefined
  if (comma !== undefined) {
    edits.unshift({ offset: comma, length: 1, text: '' })
  }
  return { ok: true, edits }
}

/** Apply edits to a text. They must not overlap; inserts at one offset land in the given order. */
export const applyEdits = (text: string, edits: readonly TextEdit[]): string =>
  edits
    .map((edit, index) => ({ edit, index }))
    // From the end, so earlier offsets stay valid; edits at one offset keep their order.
    .sort((a, b) => b.edit.offset - a.edit.offset || b.index - a.index)
    .map(({ edit }) => edit)
    .reduce(
      (result, edit) =>
        result.slice(0, edit.offset) + edit.text + result.slice(edit.offset + edit.length),
      text,
    )
