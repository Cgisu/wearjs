/**
 * The look of the command line: the welcome banner of `npm create wear` and
 * `wear init`, the name tile of the other commands, and the rules that decide
 * colour and characters. The file imports nothing, so the bins print the
 * banner or the tile before the CLI's entry point loads the bundler and the
 * compiler.
 */

/** The one-line description of wear.js. */
export const DESCRIPTION = 'A JavaScript runtime for smartwatch apps.'

/**
 * The logo, a round dial in a rounded-square case between two band ends, in
 * terminal pixels: 14 columns by 22 rows, two rows to a line. `a` is a green
 * pixel, `.` an empty one.
 */
export const LOGO: readonly string[] = [
  '....aaaaaa....',
  '...aaaaaaaa...',
  '...aaaaaaaa...',
  '..............',
  '..aaaaaaaaaa..',
  '.aaaaaaaaaaaa.',
  'aaaaaaaaaaaaaa',
  'aaaaa....aaaaa',
  'aaaa......aaaa',
  'aaa........aaa',
  'aaa........aaa',
  'aaa........aaa',
  'aaa........aaa',
  'aaaa......aaaa',
  'aaaaa....aaaaa',
  'aaaaaaaaaaaaaa',
  '.aaaaaaaaaaaa.',
  '..aaaaaaaaaa..',
  '..............',
  '...aaaaaaaa...',
  '...aaaaaaaa...',
  '....aaaaaa....',
]

/** The name in terminal pixels, 50 by 8: `wear` in green (`a`), `.js` in the text colour (`b`). */
export const WORDMARK: readonly string[] = [
  'aa..aa..aa..aaaaa...aaaaa..aa.aaa.......bb..bbbbbb',
  'aa..aa..aa.aa...aa......aa.aaa.............bb.....',
  'aa..aa..aa.aaaaaaa..aaaaaa.aa...........bb..bbbbb.',
  'aa..aa..aa.aa......aa...aa.aa...........bb......bb',
  'aaaaaaaaaa.aa...aa.aa...aa.aa.....bb....bb......bb',
  '.aaa..aaa...aaaaa...aaaaaa.aa.....bb....bb.bbbbbb.',
  '.....................................bb.bb........',
  '......................................bbb.........',
]

/** From this width the banner is the logo with the name in pixels beside it. */
export const WIDE_BANNER_COLUMNS = 70
/** From this width, and below the wide one, it is the logo with the name as text. */
export const NARROW_BANNER_COLUMNS = 58

/** What the process knows about where its output goes. */
export interface Terminal {
  /** Whether standard output is a terminal. */
  isTTY?: boolean
  /** Its width; 80 when unknown. */
  columns?: number
  env: Readonly<Record<string, string | undefined>>
  /** The command line, read for `--no-color` and `--no-banner`. */
  argv?: readonly string[]
}

/**
 * `color` paints in colour, `mono` keeps bold, dim and inverse but no colour
 * (`NO_COLOR`, `--no-color`), `plain` writes no escape sequence at all.
 */
export type Paint = 'color' | 'mono' | 'plain'

export interface Output {
  /** A terminal that is not a CI log: symbols, the tile, the banner and questions. */
  fancy: boolean
  paint: Paint
  /** The locale is UTF-8, so the half blocks and the symbols can be printed. */
  unicode: boolean
  /** The pixel banner may be printed: a UTF-8 terminal without `--no-banner` or `WEAR_NO_BANNER`. */
  pixels: boolean
  columns: number
}

const isSet = (value: string | undefined): boolean =>
  value !== undefined && value !== '' && value !== '0' && value.toLowerCase() !== 'false'

/** Whether the process runs in a CI service, which sets `CI`. */
export const isCI = (env: Terminal['env']): boolean => isSet(env.CI)

/**
 * The locale decides the characters: the first of `LC_ALL`, `LC_CTYPE` and
 * `LANG` that is set must name UTF-8. Without any of them the terminal is
 * taken to be UTF-8.
 */
export const isUnicode = (env: Terminal['env']): boolean => {
  const locale = [env.LC_ALL, env.LC_CTYPE, env.LANG].find(
    value => value !== undefined && value !== '',
  )
  return locale === undefined || /utf-?8/i.test(locale)
}

/** How the process writes: decided once from the terminal, the environment and the flags. */
export function outputFor(terminal: Terminal): Output {
  const { env } = terminal
  const argv = terminal.argv ?? []
  const fancy = Boolean(terminal.isTTY) && !isCI(env) && env.TERM !== 'dumb'
  const noColor = (env.NO_COLOR !== undefined && env.NO_COLOR !== '') || argv.includes('--no-color')
  const unicode = isUnicode(env)
  return {
    fancy,
    paint: !fancy ? 'plain' : noColor ? 'mono' : 'color',
    unicode,
    pixels: fancy && unicode && !isSet(env.WEAR_NO_BANNER) && !argv.includes('--no-banner'),
    columns: terminal.columns !== undefined && terminal.columns > 0 ? terminal.columns : 80,
  }
}

export interface Painter {
  green(text: string): string
  yellow(text: string): string
  red(text: string): string
  blue(text: string): string
  dim(text: string): string
  bold(text: string): string
  /** The name tile: dark text on green, or inverse without colour. */
  tile(text: string): string
}

const sgr =
  (open: string, close: string) =>
  (text: string): string =>
    text === '' ? '' : `\x1b[${open}m${text}\x1b[${close}m`
const same = (text: string): string => text

/** The escape sequences of one paint mode. */
export function painter(paint: Paint): Painter {
  if (paint === 'plain') {
    return { green: same, yellow: same, red: same, blue: same, dim: same, bold: same, tile: same }
  }
  const bold = sgr('1', '22')
  const dim = sgr('2', '22')
  if (paint === 'mono') {
    return {
      green: same,
      yellow: same,
      red: same,
      blue: same,
      dim,
      bold,
      tile: text => sgr('7', '27')(bold(text)),
    }
  }
  return {
    green: sgr('32', '39'),
    yellow: sgr('33', '39'),
    red: sgr('31', '39'),
    blue: sgr('34', '39'),
    dim,
    bold,
    tile: text => `\x1b[1;30;42m${text}\x1b[0m`,
  }
}

/** The symbols of the output, and the ASCII ones a terminal that is not UTF-8 gets. */
export interface Symbols {
  ok: string
  warn: string
  error: string
  note: string
  step: string
  reload: string
  /** A question being answered, and one answered. */
  active: string
  done: string
  bar: string
  end: string
  pending: string
  radioOn: string
  radioOff: string
  checkOn: string
  checkOff: string
  pointer: string
}

const UNICODE_SYMBOLS: Symbols = {
  ok: '✔',
  warn: '▲',
  error: '✖',
  note: '●',
  step: '›',
  reload: '↻',
  active: '◆',
  done: '◇',
  bar: '│',
  end: '└',
  pending: '…',
  radioOn: '●',
  radioOff: '○',
  checkOn: '■',
  checkOff: '□',
  pointer: '›',
}

const ASCII_SYMBOLS: Symbols = {
  ok: '+',
  warn: '!',
  error: 'x',
  note: '*',
  step: '>',
  reload: '~',
  active: '*',
  done: 'o',
  bar: '|',
  end: '`',
  pending: '.',
  radioOn: '(*)',
  radioOff: '( )',
  checkOn: '[x]',
  checkOff: '[ ]',
  pointer: '>',
}

export const symbolsFor = (output: Pick<Output, 'unicode'>): Symbols =>
  output.unicode ? UNICODE_SYMBOLS : ASCII_SYMBOLS

/**
 * Pixel rows as terminal lines: two rows to a line, drawn with the half
 * blocks. Each column of a pair has one colour (`a` green, `b` the text
 * colour). Every line is as wide as the table.
 */
export function pixelLines(rows: readonly string[], colors: Painter): string[] {
  const width = rows[0]?.length ?? 0
  const lines: string[] = []
  for (let y = 0; y < rows.length; y += 2) {
    const top = rows[y]
    const bottom = rows[y + 1] ?? '.'.repeat(width)
    let line = ''
    let run = ''
    let runClass = ''
    const flush = (): void => {
      line += runClass === 'a' ? colors.green(run) : run
      run = ''
    }
    for (let x = 0; x < width; x += 1) {
      const up = top[x] !== '.'
      const down = bottom[x] !== '.'
      const cell = up && down ? '█' : up ? '▀' : down ? '▄' : ' '
      const cellClass = up ? top[x] : down ? bottom[x] : ''
      if (cellClass !== runClass) {
        flush()
        runClass = cellClass
      }
      run += cell
    }
    flush()
    lines.push(line)
  }
  return lines
}

const trimEnd = (line: string): string => line.replace(/ +$/, '')

/** The text without its escape sequences: what the terminal shows. */
export const visibleText = (text: string): string =>
  text.replace(new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*m`, 'g'), '')

/** Two columns side by side, two spaces apart; the left one is `leftWidth` wide. */
const beside = (left: string[], leftWidth: number, right: string[]): string[] =>
  Array.from({ length: Math.max(left.length, right.length) }, (_, index) => {
    const cell = left[index] ?? ''
    const visible = visibleText(cell).length
    return trimEnd(`${cell}${' '.repeat(Math.max(0, leftWidth - visible))}  ${right[index] ?? ''}`)
  })

const blankRows = (count: number, width: number): string[] =>
  Array.from({ length: count }, () => '.'.repeat(width))

/**
 * The welcome banner, as lines. In a terminal 70 columns wide or more (as
 * wide as the version line needs, for a long version) it is the logo with the
 * name in pixels, the version and the description; from 58
 * columns the logo with the name, the version and the description as text;
 * narrower, with `--no-banner` or `WEAR_NO_BANNER=1`, or without UTF-8, the
 * name and the description as text. A CI log or a pipe gets one plain line.
 */
export function bannerLines(version: string, output: Output): string[] {
  const colors = painter(output.paint)
  if (!output.fancy) return [`wear.js ${version}`]
  const text = [`${colors.bold('wear.js')}  ${colors.dim(version)}`, DESCRIPTION]
  if (!output.pixels || output.columns < NARROW_BANNER_COLUMNS) return [...text, '']
  const logo = pixelLines(LOGO, colors)
  const logoWidth = LOGO[0].length
  const versionLine = `${version}  ${DESCRIPTION}`
  // A long version (a pre-release) widens the line under the name.
  const wide = Math.max(WIDE_BANNER_COLUMNS, logoWidth + 2 + versionLine.length)
  if (output.columns < wide) {
    const top = Math.floor((logo.length - 2) / 2)
    return [...beside(logo, logoWidth, [...Array<string>(top).fill(''), ...text]), '']
  }
  // The name starts on the third line, as high as the case.
  const top = Math.max(0, Math.floor((logo.length - 6) / 2))
  const name = pixelLines([...blankRows(top * 2, WORDMARK[0].length), ...WORDMARK], colors)
  const right = [...name, '', `${colors.dim(version)}  ${DESCRIPTION}`]
  return [...beside(logo, logoWidth, right), '']
}

/**
 * The first line of an everyday command: the name tile, the command and the
 * version, then an empty line. As text with `--no-banner` or `WEAR_NO_BANNER`,
 * and in a CI log or a pipe.
 */
export function tileLines(command: string, version: string, output: Output): string[] {
  const colors = painter(output.paint)
  if (!output.fancy) return [`wear ${command} ${version}`]
  if (!output.pixels) return [`${colors.bold(`wear ${command}`)}  ${colors.dim(version)}`, '']
  return [` ${colors.tile(' wear ')} ${colors.bold(command)}  ${colors.dim(version)}`, '']
}
