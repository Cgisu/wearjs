import * as fs from 'fs'
import * as path from 'path'
import {
  DESCRIPTION,
  LOGO,
  WORDMARK,
  bannerLines,
  outputFor,
  painter,
  symbolsFor,
  tileLines,
  visibleText as strip,
} from './banner'
import type { Terminal } from './banner'

const VERSION = '0.2.0'
const UTF8 = { LANG: 'en_US.UTF-8' }
const terminal = (columns: number, env: Terminal['env'] = {}, argv: string[] = []): Terminal => ({
  isTTY: true,
  columns,
  env: { ...UTF8, ...env },
  argv,
})
const banner = (t: Terminal): string[] => bannerLines(VERSION, outputFor(t))

describe('the pixel tables', () => {
  it('draw the logo 14 columns by 22 rows, eleven lines, and the name 50 by 8', () => {
    expect(LOGO).toHaveLength(22)
    expect(new Set(LOGO.map(row => row.length))).toEqual(new Set([14]))
    expect(WORDMARK).toHaveLength(8)
    expect(new Set(WORDMARK.map(row => row.length))).toEqual(new Set([50]))
    expect(LOGO.join('')).toMatch(/^[a.]+$/)
    expect(WORDMARK.join('')).toMatch(/^[ab.]+$/)
  })

  it('are symmetric, like the drawing', () => {
    for (const row of LOGO) expect(row).toBe([...row].reverse().join(''))
    expect([...LOGO].reverse()).toEqual(LOGO)
  })

  it('keep one colour per column of the name, so a half block needs one colour', () => {
    for (let x = 0; x < WORDMARK[0].length; x += 1) {
      const classes = new Set(WORDMARK.map(row => row[x]).filter(cell => cell !== '.'))
      expect(classes.size).toBeLessThanOrEqual(1)
    }
  })

  it('are a table of a few hundred bytes in a file that imports nothing', () => {
    const source = fs.readFileSync(path.join(__dirname, 'banner.ts'), 'utf8')
    expect(source).not.toMatch(/^\s*import\s/m)
    expect(source).not.toMatch(/require\(/)
    expect([...LOGO, ...WORDMARK].join('').length).toBeLessThan(800)
  })
})

describe('the banner', () => {
  it('is the logo with the name in pixels in a colour terminal 70 columns wide', () => {
    expect(banner(terminal(80))).toEqual([
      '   \x1b[32m▄██████▄\x1b[39m',
      '   \x1b[32m▀▀▀▀▀▀▀▀\x1b[39m',
      ' \x1b[32m▄██████████▄\x1b[39m   \x1b[32m██\x1b[39m  \x1b[32m██\x1b[39m  \x1b[32m██\x1b[39m \x1b[32m▄█▀▀▀█▄\x1b[39m  \x1b[32m▀▀▀▀█▄\x1b[39m \x1b[32m██▄▀▀▀\x1b[39m       ▀▀ ▄█▀▀▀▀▀',
      '\x1b[32m█████▀▀▀▀█████\x1b[39m  \x1b[32m██\x1b[39m  \x1b[32m██\x1b[39m  \x1b[32m██\x1b[39m \x1b[32m██▀▀▀▀▀\x1b[39m \x1b[32m▄█▀▀▀██\x1b[39m \x1b[32m██\x1b[39m           ██  ▀▀▀▀█▄',
      '\x1b[32m███▀\x1b[39m      \x1b[32m▀███\x1b[39m  \x1b[32m▀███▀▀███▀\x1b[39m \x1b[32m▀█▄▄▄█▀\x1b[39m \x1b[32m▀█▄▄▄██\x1b[39m \x1b[32m██\x1b[39m     ██    ██ ▄▄▄▄▄█▀',
      '\x1b[32m███\x1b[39m        \x1b[32m███\x1b[39m                                       ▀█▄█▀',
      '\x1b[32m███▄\x1b[39m      \x1b[32m▄███\x1b[39m',
      '\x1b[32m█████▄▄▄▄█████\x1b[39m  \x1b[2m0.2.0\x1b[22m  A JavaScript runtime for smartwatch apps.',
      ' \x1b[32m▀██████████▀\x1b[39m',
      '   \x1b[32m▄▄▄▄▄▄▄▄\x1b[39m',
      '   \x1b[32m▀██████▀\x1b[39m',
      '',
    ])
  })

  it('is the logo with the name as text from 58 to 69 columns', () => {
    const narrow = [
      '   \x1b[32m▄██████▄\x1b[39m',
      '   \x1b[32m▀▀▀▀▀▀▀▀\x1b[39m',
      ' \x1b[32m▄██████████▄\x1b[39m',
      '\x1b[32m█████▀▀▀▀█████\x1b[39m',
      '\x1b[32m███▀\x1b[39m      \x1b[32m▀███\x1b[39m  \x1b[1mwear.js\x1b[22m  \x1b[2m0.2.0\x1b[22m',
      '\x1b[32m███\x1b[39m        \x1b[32m███\x1b[39m  A JavaScript runtime for smartwatch apps.',
      '\x1b[32m███▄\x1b[39m      \x1b[32m▄███\x1b[39m',
      '\x1b[32m█████▄▄▄▄█████\x1b[39m',
      ' \x1b[32m▀██████████▀\x1b[39m',
      '   \x1b[32m▄▄▄▄▄▄▄▄\x1b[39m',
      '   \x1b[32m▀██████▀\x1b[39m',
      '',
    ]
    expect(banner(terminal(69))).toEqual(narrow)
    expect(banner(terminal(58))).toEqual(narrow)
    expect(banner(terminal(70))).not.toEqual(narrow)
  })

  it('is the name and the description as text below 58 columns', () => {
    expect(banner(terminal(57))).toEqual([
      '\x1b[1mwear.js\x1b[22m  \x1b[2m0.2.0\x1b[22m',
      DESCRIPTION,
      '',
    ])
  })

  it('keeps the pixels without colour under NO_COLOR and --no-color', () => {
    const mono = [
      '   ▄██████▄',
      '   ▀▀▀▀▀▀▀▀',
      ' ▄██████████▄   ██  ██  ██ ▄█▀▀▀█▄  ▀▀▀▀█▄ ██▄▀▀▀       ▀▀ ▄█▀▀▀▀▀',
      '█████▀▀▀▀█████  ██  ██  ██ ██▀▀▀▀▀ ▄█▀▀▀██ ██           ██  ▀▀▀▀█▄',
      '███▀      ▀███  ▀███▀▀███▀ ▀█▄▄▄█▀ ▀█▄▄▄██ ██     ██    ██ ▄▄▄▄▄█▀',
      '███        ███                                       ▀█▄█▀',
      '███▄      ▄███',
      '█████▄▄▄▄█████  \x1b[2m0.2.0\x1b[22m  A JavaScript runtime for smartwatch apps.',
      ' ▀██████████▀',
      '   ▄▄▄▄▄▄▄▄',
      '   ▀██████▀',
      '',
    ]
    expect(banner(terminal(80, { NO_COLOR: '1' }))).toEqual(mono)
    expect(banner(terminal(80, {}, ['--no-color']))).toEqual(mono)
    // An empty NO_COLOR does not count.
    expect(banner(terminal(80, { NO_COLOR: '' }))).toEqual(banner(terminal(80)))
  })

  it('is the name as text with --no-banner or WEAR_NO_BANNER=1', () => {
    const text = ['\x1b[1mwear.js\x1b[22m  \x1b[2m0.2.0\x1b[22m', DESCRIPTION, '']
    expect(banner(terminal(80, {}, ['--no-banner']))).toEqual(text)
    expect(banner(terminal(80, { WEAR_NO_BANNER: '1' }))).toEqual(text)
    expect(banner(terminal(80, { WEAR_NO_BANNER: 'true' }))).toEqual(text)
    expect(banner(terminal(80, { WEAR_NO_BANNER: '0' }))).toEqual(banner(terminal(80)))
    expect(banner(terminal(80, { WEAR_NO_BANNER: '1', NO_COLOR: '1' }))).toEqual([
      '\x1b[1mwear.js\x1b[22m  \x1b[2m0.2.0\x1b[22m',
      DESCRIPTION,
      '',
    ])
  })

  it('is one plain line when the output is not a terminal, in CI, and for TERM=dumb', () => {
    const plain = ['wear.js 0.2.0']
    expect(banner({ isTTY: false, columns: 80, env: UTF8 })).toEqual(plain)
    expect(banner({ isTTY: undefined, env: {} })).toEqual(plain)
    expect(banner(terminal(80, { CI: 'true' }))).toEqual(plain)
    expect(banner(terminal(80, { TERM: 'dumb' }))).toEqual(plain)
    expect(banner(terminal(80, { CI: 'false' }))).toEqual(banner(terminal(80)))
  })

  it('is text in a terminal whose locale is not UTF-8', () => {
    expect(banner(terminal(80, { LANG: 'C' }))).toEqual([
      '\x1b[1mwear.js\x1b[22m  \x1b[2m0.2.0\x1b[22m',
      DESCRIPTION,
      '',
    ])
    expect(banner(terminal(80, { LC_ALL: 'en_US.UTF-8', LANG: 'C' }))[0]).toContain('▄')
    expect(banner({ isTTY: true, columns: 80, env: {} })[0]).toContain('▄')
  })

  it('needs more width for a long version, and falls back to the text beside the logo', () => {
    const long = '0.2.0-alpha.12'
    const at = (columns: number): string[] =>
      bannerLines(long, outputFor(terminal(columns))).map(strip)
    expect(at(73)[7]).toBe(`█████▄▄▄▄█████  ${long}  ${DESCRIPTION}`)
    expect(at(72)[4]).toBe(`███▀      ▀███  wear.js  ${long}`)
    for (const columns of [58, 69, 73, 80, 120]) {
      for (const line of at(columns)) expect([...line].length).toBeLessThanOrEqual(columns)
    }
  })
})

describe('the name tile', () => {
  it('is the tile, the command and the version in a colour terminal', () => {
    expect(tileLines('doctor', VERSION, outputFor(terminal(80)))).toEqual([
      ' \x1b[1;30;42m wear \x1b[0m \x1b[1mdoctor\x1b[22m  \x1b[2m0.2.0\x1b[22m',
      '',
    ])
  })

  it('is inverse without colour', () => {
    expect(tileLines('doctor', VERSION, outputFor(terminal(80, { NO_COLOR: '1' })))).toEqual([
      ' \x1b[7m\x1b[1m wear \x1b[22m\x1b[27m \x1b[1mdoctor\x1b[22m  \x1b[2m0.2.0\x1b[22m',
      '',
    ])
  })

  it('is text with --no-banner or WEAR_NO_BANNER=1, and plain when not a terminal', () => {
    expect(tileLines('dev', VERSION, outputFor(terminal(80, { WEAR_NO_BANNER: '1' })))).toEqual([
      '\x1b[1mwear dev\x1b[22m  \x1b[2m0.2.0\x1b[22m',
      '',
    ])
    expect(tileLines('dev', VERSION, outputFor(terminal(80, {}, ['--no-banner'])))).toEqual([
      '\x1b[1mwear dev\x1b[22m  \x1b[2m0.2.0\x1b[22m',
      '',
    ])
    expect(tileLines('dev', VERSION, outputFor({ isTTY: false, env: UTF8 }))).toEqual([
      'wear dev 0.2.0',
    ])
    expect(tileLines('dev', VERSION, outputFor(terminal(80, { CI: '1' })))).toEqual([
      'wear dev 0.2.0',
    ])
  })
})

describe('paint and symbols', () => {
  it('writes no escape sequence when plain', () => {
    const plain = painter('plain')
    const all = [
      plain.green,
      plain.yellow,
      plain.red,
      plain.blue,
      plain.dim,
      plain.bold,
      plain.tile,
    ]
    expect(all.map(paint => paint('x'))).toEqual(['x', 'x', 'x', 'x', 'x', 'x', 'x'])
  })

  it('keeps bold and dim but no colour in mono', () => {
    const mono = painter('mono')
    expect([mono.green('x'), mono.red('x'), mono.bold('x'), mono.dim('x')]).toEqual([
      'x',
      'x',
      '\x1b[1mx\x1b[22m',
      '\x1b[2mx\x1b[22m',
    ])
  })

  it('has ASCII symbols for a terminal that is not UTF-8', () => {
    const ascii = symbolsFor({ unicode: false })
    for (const symbol of Object.values(ascii)) expect(symbol).toMatch(/^[\x20-\x7e]+$/)
    const unicode = symbolsFor({ unicode: true })
    expect(Object.keys(ascii).sort()).toEqual(Object.keys(unicode).sort())
  })
})
