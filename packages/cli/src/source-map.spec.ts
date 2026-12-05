import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'
import { build } from 'esbuild'
import { createDeviceFrameResolver } from './commands/dev-frames'
import { starterAppJs } from './commands/init'
import { BUNDLE_ID_LINES, buildDeviceBundleDetailed } from './commands/sync'
import {
  composeMaps,
  decodeVlq,
  encodeVlq,
  extractInlineSourceMap,
  inlineSourceMapComment,
  parseSourceMap,
} from './source-map'
import { APPS, stageApp } from '../conformance/inputs'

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

describe('encodeVlq', () => {
  it('writes what decodeVlq reads, as the hand encoder does', () => {
    const values = [0, 1, -1, 15, -16, 511, -512, 65535, -65536, 2 ** 24, -(2 ** 24), 2 ** 31]
    expect(decodeVlq(encodeVlq(values))).toEqual(values)
    expect(encodeVlq([0, 0, 16, 1])).toBe('AAgBC')
    expect(encodeVlq([1000, -1000, 123456])).toBe(vlq(1000, -1000, 123456))
  })
})

/**
 * Composes the two maps of the development device bundle of `dir` and asks
 * the composed map, and the device frame resolver, about every position the
 * lowering's map has a segment at. Both must give the same line and column
 * and, for a file of the project, the same file. Returns how many positions
 * both answered, and the composed map.
 */
function compareWithResolver(
  dir: string,
  entry?: string,
): { checked: number; composed: NonNullable<ReturnType<typeof composeMaps>> } {
  const built = buildDeviceBundleDetailed(dir, { dev: true, ...(entry ? { entry } : {}) })
  const composed = composeMaps(built.maps!.lowering, built.maps!.bundle, {
    lineOffset: BUNDLE_ID_LINES,
  })!
  const map = parseSourceMap(composed)!
  const resolver = createDeviceFrameResolver({ code: built.code, maps: built.maps! }, dir)
  const lowering = parseSourceMap(built.maps!.lowering)!
  const lines = built.code.split('\n')
  let checked = 0
  for (let line = BUNDLE_ID_LINES + 1; line <= lines.length; line++) {
    for (const step of lowering.onLine(line - BUNDLE_ID_LINES)) {
      const [resolved] = resolver.resolve([{ file: 'app.js', line, column: step.generatedColumn }])
      const found = map.lookup(line, step.generatedColumn)
      expect({ line, column: step.generatedColumn, found: found && found.line }).toEqual({
        line,
        column: step.generatedColumn,
        found: resolved ? resolved.line : undefined,
      })
      if (resolved && found) {
        expect(found.column).toBe(resolved.column)
        if (resolved.inProject) {
          expect(found.source).toBe(resolved.file)
        }
        checked++
      }
    }
  }
  return { checked, composed }
}

describe('composeMaps', () => {
  // The outer map: line 1 column 1 to line 1 column 5 of the middle text,
  // column 11 to line 2 column 1, column 21 to line 9 (which the inner map
  // does not cover); line 2 column 1 to line 2 column 3.
  const outer = JSON.stringify({
    version: 3,
    sources: ['middle.js'],
    names: ['outerName'],
    mappings: `${vlq(0, 0, 0, 4, 0)},${vlq(10, 0, 1, -4)},${vlq(10, 0, 7, 0)};${vlq(0, 0, -7, 2)}`,
  })
  // The inner map: the middle text to two sources.
  const inner = JSON.stringify({
    version: 3,
    sources: ['a.ts', 'b.ts'],
    sourcesContent: ['const alpha = 1', null],
    names: ['alpha'],
    mappings: `${vlq(4, 0, 2, 6, 0)};${vlq(0, 1, 2, -6)}`,
  })

  it('points each segment of the outer map where the inner map points', () => {
    const composed = composeMaps(outer, inner)!
    const map = parseSourceMap(composed)!
    expect(map.lookup(1, 1)).toEqual({ source: 'a.ts', line: 3, column: 7, name: 'alpha' })
    expect(map.lookup(1, 11)).toEqual({ source: 'b.ts', line: 5, column: 1 })
    expect(map.lookup(2, 1)).toEqual({ source: 'b.ts', line: 5, column: 1 })
  })

  it('leaves out a segment the inner map does not cover', () => {
    const map = parseSourceMap(composeMaps(outer, inner)!)!
    expect(map.onLine(1).map(segment => segment.generatedColumn)).toEqual([1, 11])
    // The segment before it covers the column now.
    expect(map.lookup(1, 25)).toEqual({ source: 'b.ts', line: 5, column: 1 })
  })

  it('puts empty lines first and keeps the sources content it has', () => {
    const composed = composeMaps(outer, inner, { lineOffset: 2 })!
    const map = parseSourceMap(composed)!
    expect(map.onLine(1)).toEqual([])
    expect(map.onLine(2)).toEqual([])
    expect(map.lookup(3, 1)).toMatchObject({ source: 'a.ts', line: 3 })
    expect(composed.sourcesContent).toEqual(['const alpha = 1', null])
    expect(map.contentOf('a.ts')).toBe('const alpha = 1')
  })

  it('has no answer for a map it cannot read', () => {
    expect(composeMaps('{}', inner)).toBeUndefined()
    expect(composeMaps(outer, '{"version":2}')).toBeUndefined()
  })

  it('carries the map inline at the end of a script', () => {
    const composed = composeMaps(outer, inner)!
    const comment = inlineSourceMapComment(composed)
    expect(JSON.parse(extractInlineSourceMap(`var a = 1\n${comment}\n`)!)).toEqual(composed)
  })

  describe('on a development device bundle', () => {
    let dir: string

    beforeAll(() => {
      // Real paths: esbuild writes the map's sources relative to the real folder.
      dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'wear-compose-')))
      fs.mkdirSync(path.join(dir, 'app'))
      fs.writeFileSync(
        path.join(dir, 'wear.config.json'),
        JSON.stringify({ appId: 'com.example.maps', appName: 'Maps', appDir: 'app' }),
      )
      fs.writeFileSync(
        path.join(dir, 'app/app.ts'),
        [
          "import { Counter, later } from './counter'",
          '',
          'const counter = new Counter(2)',
          'const { total = 0, ...rest } = { total: counter.add(3), extra: [1, 2] }',
          'later(total).then(value => console.log(value, rest))',
          '',
        ].join('\n'),
      )
      fs.writeFileSync(
        path.join(dir, 'app/counter.ts'),
        [
          'export class Counter {',
          '  constructor(private start: number) {}',
          '  add(by = 1): number {',
          '    return this.start + by',
          '  }',
          '}',
          '',
          'export async function later(value: number): Promise<number> {',
          '  await Promise.resolve()',
          '  return [...[value]].length + value',
          '}',
          '',
        ].join('\n'),
      )
    })

    afterAll(() => fs.rmSync(dir, { recursive: true, force: true }))

    it('answers every position of the lowered text as the device frame resolver does', () => {
      const { checked, composed } = compareWithResolver(dir)
      expect(checked).toBeGreaterThan(20)
      expect(composed.sources).toEqual(expect.arrayContaining(['app/app.ts', 'app/counter.ts']))
    })
  })
})

describe('composeMaps on the development bundles of the examples', () => {
  let work: string

  beforeAll(() => {
    // Real paths: esbuild writes the map's sources relative to the real folder.
    work = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'wear-compose-examples-')))
  })

  afterAll(() => fs.rmSync(work, { recursive: true, force: true }))

  it.each(['workouts', 'tempo'])(
    'answers every position of %s as the resolver does',
    name => {
      const app = APPS.find((candidate: { name: string }) => candidate.name === name)
      const { project, entry } = stageApp(work, app, starterAppJs) as {
        project: string
        entry: string
      }
      const { checked, composed } = compareWithResolver(project, entry)
      expect(checked).toBeGreaterThan(500)
      // The app's own files come through under their project paths.
      expect(composed.sources.some(source => source.startsWith('app/'))).toBe(true)
    },
    120_000,
  )
})
