import { ICONS, ICON_NAMES } from './icons'

/**
 * The icon table and its path data. Path data is the one string both the
 * preview and the Wear OS shell draw, and Compose's `addPathNodes` throws on
 * input it cannot parse, so the strings are checked here with a strict
 * tokenizer instead of on a watch.
 */

/** Absolute commands only, each documented for `addPathNodes`, with their argument counts. */
const ARGUMENTS: Readonly<Record<string, number>> = {
  M: 2,
  L: 2,
  H: 1,
  V: 1,
  C: 6,
  Q: 4,
  A: 7,
  Z: 0,
}

type Segment = { command: string; args: number[] }

const NUMBER = /^-?(?:\d+\.?\d*|\.\d+)$/

/** Splits path data into commands and numbers; throws on anything outside the grammar. */
const tokenize = (data: string): Segment[] => {
  const segments: Segment[] = []
  const tokens = data.match(/[A-Za-z]|[^A-Za-z\s,]+/g) ?? []
  let current: Segment | undefined
  for (const token of tokens) {
    if (/^[A-Za-z]$/.test(token)) {
      if (!(token in ARGUMENTS)) throw new Error(`command ${token} is not allowed`)
      current = { command: token, args: [] }
      segments.push(current)
    } else {
      if (!current) throw new Error('number before the first command')
      if (!NUMBER.test(token)) throw new Error(`"${token}" is not a plain decimal number`)
      current.args.push(Number(token))
    }
  }
  return segments
}

/** Splits a segment that repeats its arguments (`L 1 2 3 4`) into single commands. */
const expand = (segment: Segment): Segment[] => {
  const size = ARGUMENTS[segment.command]
  if (size === 0) {
    if (segment.args.length !== 0) throw new Error('Z takes no arguments')
    return [segment]
  }
  if (segment.args.length === 0 || segment.args.length % size !== 0) {
    throw new Error(
      `${segment.command} needs groups of ${size} numbers, got ${segment.args.length}`,
    )
  }
  const single: Segment[] = []
  for (let i = 0; i < segment.args.length; i += size) {
    single.push({ command: segment.command, args: segment.args.slice(i, i + size) })
  }
  return single
}

/** Every coordinate the path touches (control points and end points; arc flags and radii excluded). */
const coordinates = (data: string): number[] =>
  tokenize(data)
    .flatMap(expand)
    .flatMap(({ command, args }) => (command === 'A' ? [args[5], args[6]] : args))

const pathRows = ICON_NAMES.flatMap(name => {
  const glyph: { path?: string; fillRule?: string } = ICONS[name]
  return glyph.path === undefined ? [] : [[name, glyph.path, glyph.fillRule] as const]
})

describe('icon table', () => {
  it('has unique, lower-case names', () => {
    expect(new Set(ICON_NAMES).size).toBe(ICON_NAMES.length)
    for (const name of ICON_NAMES) expect(name).toMatch(/^[a-z]+(-[a-z]+)*$/)
  })

  it('gives every name an SF Symbol and exactly one of material and path', () => {
    for (const name of ICON_NAMES) {
      const glyph: Record<string, unknown> = ICONS[name]
      expect(typeof glyph.sf).toBe('string')
      expect([glyph.material, glyph.path].filter(value => value !== undefined)).toHaveLength(1)
      if (glyph.fillRule !== undefined) {
        expect(glyph.path).toBeDefined()
        expect(glyph.fillRule).toBe('evenodd')
      }
    }
  })

  it('has the seventeen drawn names, each with a path and no Material icon', () => {
    expect(pathRows.map(([name]) => name)).toEqual([
      'pause',
      'stop',
      'minus',
      'timer',
      'flame',
      'bolt',
      'walk',
      'run',
      'bike',
      'moon',
      'sun',
      'cloud',
      'drop',
      'music',
      'battery',
      'clock',
      'message',
    ])
  })

  it('uses no two identical paths', () => {
    expect(new Set(pathRows.map(([, data]) => data)).size).toBe(pathRows.length)
  })
})

describe('icon path data', () => {
  it.each(pathRows)('%s parses, uses allowed commands only and stays inside 0 to 24', (_, data) => {
    const segments = tokenize(data).flatMap(expand)
    expect(segments[0].command).toBe('M')
    expect(segments[segments.length - 1].command).toBe('Z')
    for (const value of coordinates(data)) {
      expect(value).toBeGreaterThanOrEqual(0)
      expect(value).toBeLessThanOrEqual(24)
    }
    for (const { command, args } of segments) {
      if (command === 'A') {
        expect(args[0]).toBeGreaterThan(0)
        expect(args[1]).toBeGreaterThan(0)
        expect([args[3], args[4]].every(flag => flag === 0 || flag === 1)).toBe(true)
      }
    }
  })

  it.each(pathRows)('%s closes every subpath it opens', (_, data) => {
    const commands = tokenize(data).map(segment => segment.command)
    const moves = commands.filter(command => command === 'M').length
    expect(commands.filter(command => command === 'Z')).toHaveLength(moves)
  })

  it('rejects commands outside the allowed set', () => {
    for (const bad of [
      'M1 1l2 2Z',
      'M1 1S2 2 3 3Z',
      'M1 1T2 2Z',
      'M1 1h2Z',
      'M1 1v2Z',
      'm1 1L2 2Z',
    ]) {
      expect(() => tokenize(bad)).toThrow(/not allowed/)
    }
  })

  it('rejects malformed input', () => {
    expect(() => tokenize('1 1M2 2')).toThrow(/before the first command/)
    expect(() => tokenize('M1 1L2 2e3Z')).toThrow()
    expect(() => tokenize('M1 1L2 2#Z')).toThrow(/plain decimal/)
    expect(() => tokenize('M1.2.3 4Z')).toThrow(/plain decimal/)
    expect(() => tokenize('M1 1L2Z').flatMap(expand)).toThrow(/groups of 2/)
    expect(() => tokenize('M1 1L2 2 3Z').flatMap(expand)).toThrow(/groups of 2/)
  })

  it('catches a coordinate outside the view box', () => {
    expect(coordinates('M1 1L25 2Z')).toContain(25)
    expect(coordinates('M1 1L-1 2Z')).toContain(-1)
    expect(coordinates('M1 1A5 5 0 0 1 3 30Z')).toEqual([1, 1, 3, 30])
  })
})
