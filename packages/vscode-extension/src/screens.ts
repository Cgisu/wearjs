/**
 * Finds the screens of `defineApp({ screens: { … } })` in an app source file,
 * for the Preview lens. The TypeScript compiler is not part of the extension,
 * so this is a small scanner: it reads JavaScript and TypeScript tokens,
 * never looks inside strings, template literals, comments or regular
 * expressions, and gives up (no lens) on any shape it does not know rather
 * than guess: `screens` given as a variable, a computed key, a spread.
 */

type TokenKind = 'ident' | 'string' | 'number' | 'template' | 'regex' | 'punct'

interface Token {
  kind: TokenKind
  /** The text; for a string, its value without quotes. */
  text: string
  start: number
  line: number
}

/** Keywords after which a `/` starts a regular expression, not a division. */
const BEFORE_EXPRESSION = new Set([
  'return',
  'typeof',
  'instanceof',
  'in',
  'of',
  'new',
  'delete',
  'void',
  'throw',
  'case',
  'do',
  'else',
  'yield',
  'await',
])

const IDENT_START = /[A-Za-z_$\u00a0-\uffff]/
const IDENT_PART = /[\w$\u00a0-\uffff]/

/** Tokens of `text`; comments and whitespace are dropped, unterminated literals end the text. */
export function tokenize(text: string): Token[] {
  const tokens: Token[] = []
  let at = 0
  let line = 0
  const advance = (to: number): void => {
    for (let i = at; i < to && i < text.length; i++) {
      if (text[i] === '\n') line++
    }
    at = Math.min(to, text.length)
  }
  const regexAllowed = (): boolean => {
    const previous = tokens[tokens.length - 1]
    if (!previous) return true
    if (previous.kind === 'punct') return !/^[)\]}]$/.test(previous.text)
    return previous.kind === 'ident' && BEFORE_EXPRESSION.has(previous.text)
  }
  /** The end of a quoted string that starts at `from`. */
  const stringEnd = (from: number, quote: string): number => {
    let i = from + 1
    while (i < text.length && text[i] !== quote && text[i] !== '\n') {
      i += text[i] === '\\' ? 2 : 1
    }
    return Math.min(i + 1, text.length)
  }
  /** The end of a template literal that starts at `from`, past its `${ }` parts. */
  const templateEnd = (from: number): number => {
    let i = from + 1
    while (i < text.length) {
      const char = text[i]
      if (char === '\\') {
        i += 2
      } else if (char === '`') {
        return i + 1
      } else if (char === '$' && text[i + 1] === '{') {
        i = expressionEnd(i + 2)
      } else {
        i++
      }
    }
    return text.length
  }
  /** The end of a `${ … }` part: after its closing brace, braces, strings and comments counted. */
  const expressionEnd = (from: number): number => {
    let depth = 1
    let i = from
    while (i < text.length) {
      const char = text[i]
      if (char === '{') {
        depth++
        i++
      } else if (char === '}') {
        depth--
        i++
        if (depth === 0) return i
      } else if (char === '"' || char === "'") {
        i = stringEnd(i, char)
      } else if (char === '`') {
        i = templateEnd(i)
      } else if (text.startsWith('//', i)) {
        const end = text.indexOf('\n', i)
        i = end < 0 ? text.length : end
      } else if (text.startsWith('/*', i)) {
        const end = text.indexOf('*/', i + 2)
        i = end < 0 ? text.length : end + 2
      } else {
        i++
      }
    }
    return text.length
  }
  /** The end of a regular expression literal at `from`, or undefined when it is not one. */
  const regexEnd = (from: number): number | undefined => {
    let i = from + 1
    let inClass = false
    while (i < text.length && text[i] !== '\n') {
      const char = text[i]
      if (char === '\\') {
        i += 2
        continue
      }
      if (char === '[') inClass = true
      else if (char === ']') inClass = false
      else if (char === '/' && !inClass) {
        i++
        while (i < text.length && IDENT_PART.test(text[i])) i++
        return i
      }
      i++
    }
    return undefined
  }

  while (at < text.length) {
    const char = text[at]
    if (/\s/.test(char)) {
      advance(at + 1)
      continue
    }
    if (text.startsWith('//', at)) {
      const end = text.indexOf('\n', at)
      advance(end < 0 ? text.length : end)
      continue
    }
    if (text.startsWith('/*', at)) {
      const end = text.indexOf('*/', at + 2)
      advance(end < 0 ? text.length : end + 2)
      continue
    }
    const start = at
    const startLine = line
    const push = (kind: TokenKind, end: number, value?: string): void => {
      tokens.push({ kind, text: value ?? text.slice(start, end), start, line: startLine })
      advance(end)
    }
    if (char === '"' || char === "'") {
      const end = stringEnd(at, char)
      push('string', end, text.slice(at + 1, Math.max(at + 1, end - 1)))
    } else if (char === '`') {
      push('template', templateEnd(at))
    } else if (char === '/' && regexAllowed()) {
      const end = regexEnd(at)
      push(end === undefined ? 'punct' : 'regex', end ?? at + 1)
    } else if (IDENT_START.test(char)) {
      let end = at + 1
      while (end < text.length && IDENT_PART.test(text[end])) end++
      push('ident', end)
    } else if (/\d/.test(char)) {
      let end = at + 1
      while (end < text.length && /[\w.]/.test(text[end])) end++
      push('number', end)
    } else if (text.startsWith('...', at)) {
      push('punct', at + 3)
    } else if (text.startsWith('=>', at) || text.startsWith('?.', at)) {
      push('punct', at + 2)
    } else {
      push('punct', at + 1)
    }
  }
  return tokens
}

const OPEN: Record<string, string> = { '(': ')', '[': ']', '{': '}' }

/** True for the punctuation token `text` (a string token with the same text is not one). */
const isPunct = (token: Token | undefined, text: string): boolean =>
  token !== undefined && token.kind === 'punct' && token.text === text

/** The index of the token that closes the bracket at `open`, or -1. */
const closing = (tokens: readonly Token[], open: number): number => {
  const stack: string[] = []
  for (let i = open; i < tokens.length; i++) {
    const token = tokens[i]
    if (token.kind !== 'punct') continue
    if (OPEN[token.text]) {
      stack.push(OPEN[token.text])
    } else if (token.text === ')' || token.text === ']' || token.text === '}') {
      if (stack.pop() !== token.text) return -1
      if (stack.length === 0) return i
    }
  }
  return -1
}

/** The index of the first token at or after `from` that is `,` or `}` outside any bracket, or `end`. */
const memberEnd = (tokens: readonly Token[], from: number, end: number): number => {
  for (let i = from; i < end; i++) {
    const token = tokens[i]
    if (token.kind !== 'punct') continue
    if (OPEN[token.text]) {
      const close = closing(tokens, i)
      if (close < 0) return end
      i = close
    } else if (token.text === '<') {
      // Type arguments (`(): Pair<A, B> =>`, `pick<A, B>(x)`) hold commas of their own.
      const close = angleClose(tokens, i, end)
      if (close >= 0) i = close
    } else if (token.text === ',' || token.text === '}' || token.text === ')') {
      return i
    }
  }
  return end
}

/** Punctuation that can stand inside type arguments. */
const TYPE_PUNCT = new Set([',', '.', '[', ']', '|', '&', '(', ')', ':', '?', '=>', '{', '}', ';'])

/**
 * The `>` that closes type arguments opened by the `<` at `open`, or -1 when
 * the `<` is a comparison: what lies between holds only names, literals and
 * the punctuation of types, and the brackets balance before `end`.
 */
const angleClose = (tokens: readonly Token[], open: number, end: number): number => {
  let depth = 0
  for (let i = open; i < end; i++) {
    const token = tokens[i]
    if (token.kind === 'punct') {
      if (token.text === '<') {
        depth++
      } else if (token.text === '>') {
        depth--
        if (depth === 0) return i
      } else if (OPEN[token.text]) {
        const close = closing(tokens, i)
        if (close < 0 || close >= end) return -1
        i = close
      } else if (!TYPE_PUNCT.has(token.text)) {
        return -1
      }
    } else if (token.kind === 'template' || token.kind === 'regex') {
      return -1
    }
  }
  return -1
}

interface Member {
  /** Undefined for a computed key or a spread. */
  key?: string
  keyToken?: Token
  kind: 'property' | 'shorthand' | 'method' | 'other'
  /** Token range of the value (the whole member for a method). */
  from: number
  to: number
}

const isKeyToken = (token: Token | undefined): boolean =>
  token !== undefined &&
  (token.kind === 'ident' || token.kind === 'string' || token.kind === 'number')

/** The members of the object literal whose `{` is at `open`; undefined when it does not close. */
const objectMembers = (tokens: readonly Token[], open: number): Member[] | undefined => {
  const close = closing(tokens, open)
  if (close < 0 || !isPunct(tokens[open], '{')) return undefined
  const members: Member[] = []
  let i = open + 1
  while (i < close) {
    if (tokens[i].kind === 'punct' && tokens[i].text === ',') {
      i++
      continue
    }
    const end = memberEnd(tokens, i, close)
    let at = i
    // Method modifiers: `async name()`, `get name()`, `*name()`.
    while (
      at < end - 1 &&
      ((tokens[at].kind === 'ident' && /^(async|get|set)$/.test(tokens[at].text)) ||
        (tokens[at].kind === 'punct' && tokens[at].text === '*')) &&
      (isKeyToken(tokens[at + 1]) || isPunct(tokens[at + 1], '*'))
    ) {
      at++
    }
    const keyToken = tokens[at]
    const next = tokens[at + 1]
    if (!isKeyToken(keyToken) || at >= end) {
      members.push({ kind: 'other', from: i, to: end })
    } else if (at + 1 === end) {
      members.push({
        key: keyToken.text,
        keyToken,
        kind: keyToken.kind === 'ident' ? 'shorthand' : 'other',
        from: at,
        to: end,
      })
    } else if (next.kind === 'punct' && next.text === ':') {
      members.push({ key: keyToken.text, keyToken, kind: 'property', from: at + 2, to: end })
    } else if (next.kind === 'punct' && (next.text === '(' || next.text === '<')) {
      members.push({ key: keyToken.text, keyToken, kind: 'method', from: at + 1, to: end })
    } else {
      members.push({ kind: 'other', from: i, to: end })
    }
    i = end
  }
  return members
}

/** The token range of the type arguments of a call: `<` at `open` to its `>`; -1 when unbalanced. */
const typeArgumentsEnd = (tokens: readonly Token[], open: number): number => {
  let depth = 0
  for (let i = open; i < tokens.length; i++) {
    const token = tokens[i]
    if (token.kind !== 'punct') continue
    if (token.text === '<') depth++
    else if (token.text === '>') {
      depth--
      if (depth === 0) return i
    } else if (token.text === ';') {
      // Not type arguments: a comparison that never closed.
      return -1
    }
  }
  return -1
}

/** The names of the type arguments that are a single identifier; undefined for any other. */
const typeArgumentNames = (
  tokens: readonly Token[],
  open: number,
  close: number,
): (string | undefined)[] => {
  const names: (string | undefined)[] = []
  let depth = 0
  let current: Token[] = []
  const flush = (): void => {
    names.push(current.length === 1 && current[0].kind === 'ident' ? current[0].text : undefined)
    current = []
  }
  for (let i = open + 1; i < close; i++) {
    const token = tokens[i]
    if (token.kind === 'punct' && /^[<([{]$/.test(token.text)) depth++
    if (token.kind === 'punct' && /^[>)\]}]$/.test(token.text)) depth--
    if (depth === 0 && token.kind === 'punct' && token.text === ',') {
      flush()
    } else {
      current.push(token)
    }
  }
  flush()
  return names
}

/** Whether a route's type takes no params: `undefined`, `void`, or a union with one of them. */
const typeAllowsNoParams = (type: readonly Token[]): boolean => {
  let depth = 0
  const alternatives: Token[][] = [[]]
  for (const token of type) {
    if (token.kind === 'punct' && /^[<([{]$/.test(token.text)) depth++
    if (token.kind === 'punct' && /^[>)\]}]$/.test(token.text)) depth--
    if (depth === 0 && token.kind === 'punct' && token.text === '|') {
      alternatives.push([])
    } else {
      alternatives[alternatives.length - 1].push(token)
    }
  }
  return alternatives.some(
    alternative =>
      alternative.length === 1 &&
      alternative[0].kind === 'ident' &&
      (alternative[0].text === 'undefined' || alternative[0].text === 'void'),
  )
}

/**
 * For each member of the type literal at `open`, whether the route needs
 * params: false when it is optional or its type allows `undefined`.
 */
const routeMembers = (tokens: readonly Token[], open: number): Map<string, boolean> => {
  const routes = new Map<string, boolean>()
  const close = closing(tokens, open)
  if (close < 0) return routes
  let i = open + 1
  while (i < close) {
    if (isPunct(tokens[i], ';') || isPunct(tokens[i], ',')) {
      i++
      continue
    }
    // `readonly name: …`: the key is the token after the modifier.
    const modified =
      tokens[i].kind === 'ident' && tokens[i].text === 'readonly' && isKeyToken(tokens[i + 1])
    const keyIndex = modified ? i + 1 : i
    const key = tokens[keyIndex]
    let at = keyIndex + 1
    const optional = isPunct(tokens[at], '?')
    if (optional) at++
    const property = isKeyToken(key) && isPunct(tokens[at], ':')
    // An index signature or a method is skipped to the next separator.
    at = property ? at + 1 : i + 1
    const type: Token[] = []
    let depth = 0
    for (; at < close; at++) {
      const token = tokens[at]
      if (token.kind === 'punct' && /^[<([{]$/.test(token.text)) depth++
      if (token.kind === 'punct' && /^[>)\]}]$/.test(token.text)) depth--
      if (depth === 0 && token.kind === 'punct' && (token.text === ';' || token.text === ',')) {
        break
      }
      // A member on a new line without a separator: `name: Type` starts the next one.
      const following = tokens[at + 1]
      if (
        depth === 0 &&
        type.length > 0 &&
        token.line > type[type.length - 1].line &&
        isKeyToken(token) &&
        following?.kind === 'punct' &&
        (following.text === ':' || following.text === '?')
      ) {
        break
      }
      type.push(token)
    }
    if (property && type.length > 0) {
      routes.set(key.text, !(optional || typeAllowsNoParams(type)))
    }
    i = at
  }
  return routes
}

/** The routes declared as `interface <name> { … }` or `type <name> = { … }` in the same file. */
const findRoutes = (tokens: readonly Token[], name: string): Map<string, boolean> | undefined => {
  for (let i = 0; i < tokens.length - 2; i++) {
    const keyword = tokens[i]
    if (keyword.kind !== 'ident' || tokens[i + 1].text !== name || tokens[i + 1].kind !== 'ident') {
      continue
    }
    if (keyword.text === 'interface') {
      // Past `extends …` to the body.
      let at = i + 2
      while (at < tokens.length && !isPunct(tokens[at], '{')) at++
      if (at < tokens.length) return routeMembers(tokens, at)
    } else if (
      keyword.text === 'type' &&
      isPunct(tokens[i + 2], '=') &&
      isPunct(tokens[i + 3], '{')
    ) {
      return routeMembers(tokens, i + 3)
    }
  }
  return undefined
}

export interface ScreenEntry {
  /** The screen id, as `navigate` takes it. */
  id: string
  /** Offset of the screen's key in the text. */
  offset: number
  /**
   * Whether the screen expects route params: from the routes type when the
   * app declares one in this file (`defineApp<State, Routes>`), otherwise
   * whether the screen's code reads `params`.
   */
  needsParams: boolean
}

/** The screens of every `defineApp({ screens: { … } })` call in `text`. */
export function findScreens(text: string): ScreenEntry[] {
  const tokens = tokenize(text)
  const screens: ScreenEntry[] = []
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i]
    if (token.kind !== 'ident' || token.text !== 'defineApp') continue
    const previous = tokens[i - 1]
    if (previous && previous.kind === 'ident' && previous.text === 'function') continue
    let at = i + 1
    let routes: Map<string, boolean> | undefined
    if (isPunct(tokens[at], '<')) {
      const close = typeArgumentsEnd(tokens, at)
      if (close < 0) continue
      const routesName = typeArgumentNames(tokens, at, close)[1]
      routes = routesName === undefined ? undefined : findRoutes(tokens, routesName)
      at = close + 1
    }
    if (!isPunct(tokens[at], '(') || !isPunct(tokens[at + 1], '{')) continue
    const app = objectMembers(tokens, at + 1)
    const member = app?.find(entry => entry.key === 'screens' && entry.kind === 'property')
    if (!member || !isPunct(tokens[member.from], '{')) continue
    const list = objectMembers(tokens, member.from)
    if (!list) continue
    for (const screen of list) {
      if (screen.key === undefined || screen.keyToken === undefined || screen.kind === 'other') {
        continue
      }
      const declared = routes?.get(screen.key)
      const readsParams = tokens
        .slice(screen.from, screen.to)
        .some(item => item.kind === 'ident' && item.text === 'params')
      screens.push({
        id: screen.key,
        offset: screen.keyToken.start,
        needsParams: declared ?? readsParams,
      })
    }
  }
  return screens
}

/** The line and character of an offset. */
export const positionAt = (text: string, offset: number): { line: number; character: number } => {
  const before = text.slice(0, offset)
  const line = before.split('\n').length - 1
  return { line, character: offset - (before.lastIndexOf('\n') + 1) }
}

/**
 * The params a developer typed for a screen: empty text for none, otherwise
 * a JSON object. Returns the reason when the text is not one.
 */
export const parseParams = (
  input: string,
): { ok: true; params?: Record<string, unknown> } | { ok: false; reason: string } => {
  if (input.trim() === '') {
    return { ok: true }
  }
  let value: unknown
  try {
    value = JSON.parse(input)
  } catch {
    return { ok: false, reason: 'Type a JSON object, for example {"id": "run"}.' }
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return { ok: false, reason: 'The params are a JSON object, for example {"id": "run"}.' }
  }
  return { ok: true, params: value as Record<string, unknown> }
}
