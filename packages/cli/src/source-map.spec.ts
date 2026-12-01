import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'
import { build } from 'esbuild'
import { decodeVlq, extractInlineSourceMap, parseSourceMap } from './source-map'

const BASE64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'

/** The encoder, for building maps by hand. */
const vlq = (...values: number[]): string =>
  values
    .map(value => {
      let rest = value < 0 ? (-value << 1) | 1 : value << 1
      let out = ''
      do {
        let digit = rest & 31
        rest >>>= 5
        if (rest > 0) {
          digit |= 32
        }
        out += BASE64[digit]
      } while (rest > 0)
      return out
    })
    .join('')

const mapOf = (mappings: string, extra: object = {}): string =>
  JSON.stringify({
    version: 3,
    sources: ['a.js', 'b.js'],
    names: ['alpha', 'beta'],
    mappings,
    ...extra,
  })

describe('decodeVlq', () => {
  it('reads single digits, signs and zero', () => {
    expect(decodeVlq('A')).toEqual([0])
    expect(decodeVlq('C')).toEqual([1])
    expect(decodeVlq('D')).toEqual([-1])
    expect(decodeVlq('AAgBC')).toEqual([0, 0, 16, 1])
  })

  it('reads multi-byte values in both directions', () => {
    expect(decodeVlq('gB')).toEqual([16])
    expect(decodeVlq('hB')).toEqual([-16])
    expect(decodeVlq(vlq(1000, -1000, 123456, -123456))).toEqual([1000, -1000, 123456, -123456])
  })

  it('round-trips a range of values', () => {
    const values = [0, 1, -1, 15, -15, 16, -16, 511, -512, 65535, -65536, 2 ** 24, -(2 ** 24)]
    expect(decodeVlq(vlq(...values))).toEqual(values)
  })

  it('refuses a character outside the alphabet and a value that stops early', () => {
    expect(decodeVlq('A*')).toBeUndefined()
    expect(decodeVlq('g')).toBeUndefined()
  })

  it('refuses a value too large to stay exact', () => {
    expect(decodeVlq('ggggggggggggB')).toBeUndefined()
  })
})

describe('parseSourceMap', () => {
  it('rejects what is not a version 3 map', () => {
    expect(parseSourceMap('not json')).toBeUndefined()
    expect(parseSourceMap('null')).toBeUndefined()
    expect(
      parseSourceMap(JSON.stringify({ version: 2, sources: [], mappings: '' })),
    ).toBeUndefined()
    expect(parseSourceMap(JSON.stringify({ version: 3, sources: [] }))).toBeUndefined()
    expect(
      parseSourceMap(JSON.stringify({ version: 3, sources: [1], mappings: '' })),
    ).toBeUndefined()
    expect(parseSourceMap(JSON.stringify({ version: 3, sections: [] }))).toBeUndefined()
  })

  it('rejects mappings with a bad segment', () => {
    // Two and three fields are not valid segments.
    expect(parseSourceMap(mapOf(vlq(0, 0)))).toBeUndefined()
    expect(parseSourceMap(mapOf(vlq(0, 0, 0)))).toBeUndefined()
    expect(parseSourceMap(mapOf('A*AA'))).toBeUndefined()
  })

  it('accepts a parsed object as well as text', () => {
    const map = parseSourceMap({ version: 3, sources: ['a.js'], mappings: 'AAAA' })
    expect(map?.lookup(1, 1)).toEqual({ source: 'a.js', line: 1, column: 1 })
  })

  it('resolves segments with four and five fields, with deltas carried across lines', () => {
    // line 1: col 0 -> a.js 1:1 (4 fields); col 4 -> a.js 1:5 name alpha (5 fields)
    // line 2: col 2 -> b.js 3:1 name beta (source +1, line +2, column -4, name +1)
    const mappings = [`${vlq(0, 0, 0, 0)},${vlq(4, 0, 0, 4, 0)}`, vlq(2, 1, 2, -4, 1)].join(';')
    const map = parseSourceMap(mapOf(mappings))
    expect(map?.lookup(1, 1)).toEqual({ source: 'a.js', line: 1, column: 1 })
    expect(map?.lookup(1, 5)).toEqual({ source: 'a.js', line: 1, column: 5, name: 'alpha' })
    expect(map?.lookup(2, 3)).toEqual({ source: 'b.js', line: 3, column: 1, name: 'beta' })
  })

  it('lets a segment cover the columns up to the next one', () => {
    const map = parseSourceMap(mapOf(`${vlq(0, 0, 0, 0)},${vlq(10, 0, 4, 0)}`))
    expect(map?.lookup(1, 1)).toMatchObject({ line: 1 })
    expect(map?.lookup(1, 10)).toMatchObject({ line: 1 })
    expect(map?.lookup(1, 11)).toMatchObject({ line: 5 })
    // After the last segment of the line, that segment still applies.
    expect(map?.lookup(1, 500)).toMatchObject({ line: 5 })
  })

  it('has no answer before the first segment of a line', () => {
    const map = parseSourceMap(mapOf(vlq(3, 0, 0, 0)))
    expect(map?.lookup(1, 1)).toBeUndefined()
    expect(map?.lookup(1, 3)).toBeUndefined()
    expect(map?.lookup(1, 4)).toMatchObject({ source: 'a.js' })
  })

  it('has no answer on lines without mappings, past the last line or off the grid', () => {
    const map = parseSourceMap(mapOf(`${vlq(0, 0, 0, 0)};;${vlq(0, 0, 1, 0)}`))
    expect(map?.lookup(2, 1)).toBeUndefined()
    expect(map?.lookup(3, 1)).toMatchObject({ line: 2 })
    expect(map?.lookup(4, 1)).toBeUndefined()
    expect(map?.lookup(0, 1)).toBeUndefined()
    expect(map?.lookup(1, 0)).toBeUndefined()
    expect(map?.lookup(-1, -1)).toBeUndefined()
    expect(map?.lookup(1.5, 1)).toBeUndefined()
    expect(map?.lookup(Number.NaN, 1)).toBeUndefined()
  })

  it('treats a one-field segment as the end of the covered range', () => {
    const map = parseSourceMap(mapOf(`${vlq(0, 0, 0, 0)},${vlq(5)},${vlq(3, 0, 1, 0)}`))
    expect(map?.lookup(1, 3)).toMatchObject({ line: 1 })
    expect(map?.lookup(1, 6)).toBeUndefined()
    expect(map?.lookup(1, 9)).toMatchObject({ line: 2 })
  })

  it('has no answer when the segment names a source that is not listed', () => {
    const map = parseSourceMap(mapOf(vlq(0, 5, 0, 0)))
    expect(map?.lookup(1, 1)).toBeUndefined()
  })

  it('leaves a name out when the index is out of range', () => {
    const map = parseSourceMap(mapOf(vlq(0, 0, 0, 0, 9)))
    expect(map?.lookup(1, 1)).toEqual({ source: 'a.js', line: 1, column: 1 })
  })

  it('keeps sourcesContent and puts sourceRoot in front of the sources', () => {
    const map = parseSourceMap(
      mapOf(vlq(0, 0, 0, 0), {
        sourceRoot: 'src/',
        sourcesContent: ['let a = 1\n', null],
      }),
    )
    expect(map?.sources).toEqual(['src/a.js', 'src/b.js'])
    expect(map?.contentOf('src/a.js')).toBe('let a = 1\n')
    expect(map?.contentOf('src/b.js')).toBeUndefined()
    expect(map?.contentOf('other.js')).toBeUndefined()
    expect(map?.lookup(1, 1)?.source).toBe('src/a.js')
  })
})

describe('extractInlineSourceMap', () => {
  it('reads the map at the end of a bundle and nothing else', () => {
    const json = mapOf('AAAA')
    const code = `var a = 1\n//# sourceMappingURL=data:application/json;base64,${Buffer.from(json).toString('base64')}\n`
    expect(extractInlineSourceMap(code)).toBe(json)
    expect(extractInlineSourceMap('var a = 1\n')).toBeUndefined()
    expect(extractInlineSourceMap('//# sourceMappingURL=app.js.map\n')).toBeUndefined()
  })
})

describe('against esbuild', () => {
  let dir: string

  beforeAll(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wear-source-map-'))
    fs.mkdirSync(path.join(dir, 'app'))
    fs.writeFileSync(
      path.join(dir, 'app/app.js'),
      [
        "import { shout } from './helper'",
        '',
        'export function press(label) {',
        '  const out = shout(label)',
        '  return out + "!"',
        '}',
        'globalThis.pressed = press("ok") // APP_MARKER',
        '',
      ].join('\n'),
    )
    fs.writeFileSync(
      path.join(dir, 'app/helper.js'),
      [
        '// first line',
        'export function shout(text) {',
        '  return text.toUpperCase() + "?" // HELPER_MARKER',
        '}',
        '',
      ].join('\n'),
    )
  })

  afterAll(() => fs.rmSync(dir, { recursive: true, force: true }))

  const positionOf = (code: string, marker: string): { line: number; column: number } => {
    const lines = code.split('\n')
    const line = lines.findIndex(text => text.includes(marker))
    return { line: line + 1, column: lines[line].indexOf(marker) + 1 }
  }

  it('maps a token of the bundle back to its source file and line', async () => {
    const result = await build({
      entryPoints: ['app/app.js'],
      bundle: true,
      format: 'iife',
      sourcemap: 'inline',
      write: false,
      absWorkingDir: dir,
      logLevel: 'silent',
    })
    const code = result.outputFiles[0].text
    const text = extractInlineSourceMap(code)
    expect(text).toBeDefined()
    const map = parseSourceMap(text as string)
    expect(map).toBeDefined()
    expect(map?.sources).toEqual(expect.arrayContaining(['app/app.js', 'app/helper.js']))

    // `"?"` and the string `"ok"` are unique tokens of the generated code.
    const question = positionOf(code, '"?"')
    expect(map?.lookup(question.line, question.column)).toMatchObject({
      source: 'app/helper.js',
      line: 3,
    })
    const ok = positionOf(code, '"ok"')
    expect(map?.lookup(ok.line, ok.column)).toMatchObject({ source: 'app/app.js', line: 7 })
    const bang = positionOf(code, '"!"')
    expect(map?.lookup(bang.line, bang.column)).toMatchObject({ source: 'app/app.js', line: 5 })
    // The identifier of a declaration carries its name.
    const declared = positionOf(code, 'function shout')
    expect(map?.lookup(declared.line, declared.column + 'function '.length)).toMatchObject({
      source: 'app/helper.js',
      line: 2,
    })
    expect(map?.contentOf('app/helper.js')).toContain('HELPER_MARKER')
  })
})
