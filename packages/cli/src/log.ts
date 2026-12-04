import { outputFor, painter, symbolsFor } from './banner'
import type { Output, Painter } from './banner'

/**
 * The result lines of the commands. In a terminal each line starts with a
 * symbol in its colour: ✔ done, ▲ needs attention, ✖ failed, › a step. In a
 * CI log or a pipe the line starts with a status word instead (`ok`, `warn`,
 * `error`, `step`) and has no colour. Plain information lines are printed as
 * they are: programs read some of them (`wear dev: <url>`).
 */

type Stream = 'stdout' | 'stderr'

const outputOf = (stream: Stream): Output =>
  outputFor({
    isTTY: process[stream].isTTY,
    columns: process[stream].columns,
    env: process.env,
    argv: process.argv,
  })

/** The colours of standard output: none in a CI log, a pipe, or under `NO_COLOR`. */
export const colors = (): Painter => painter(outputOf('stdout').paint)

type Level = 'success' | 'warn' | 'error' | 'step'

const WORDS: Record<Level, string> = { success: 'ok', warn: 'warn', error: 'error', step: 'step' }

/** One result line, as the output shows it. */
export function formatLine(level: Level, message: string, output: Output): string {
  const lines = message.split('\n')
  if (!output.fancy) {
    return lines.map((line, at) => `${(at === 0 ? WORDS[level] : '').padEnd(8)}${line}`).join('\n')
  }
  const paint = painter(output.paint)
  const symbols = symbolsFor(output)
  const mark = {
    success: paint.green(symbols.ok),
    warn: paint.yellow(symbols.warn),
    error: paint.red(symbols.error),
    step: paint.dim(symbols.step),
  }[level]
  const indent = ' '.repeat(symbols.ok.length + 1)
  return lines.map((line, at) => (at === 0 ? `${mark} ${line}` : `${indent}${line}`)).join('\n')
}

export const log = {
  info(message: string): void {
    console.log(message)
  },
  success(message: string): void {
    console.log(formatLine('success', message, outputOf('stdout')))
  },
  warn(message: string): void {
    console.warn(formatLine('warn', message, outputOf('stderr')))
  },
  error(message: string): void {
    console.error(formatLine('error', message, outputOf('stderr')))
  },
  step(message: string): void {
    console.log(formatLine('step', message, outputOf('stdout')))
  },
}

/**
 * The lines of a command that stopped with an error: what stopped, the
 * message, and the fix when the error carries one (`ConfigError.fix`).
 */
export function failureLines(argv: readonly string[], error: unknown, output: Output): string[] {
  const message = error instanceof Error ? error.message : String(error)
  const remedy =
    typeof error === 'object' && error !== null ? (error as { fix?: unknown }).fix : undefined
  const fix = typeof remedy === 'string' ? remedy : undefined
  if (!output.fancy) {
    return [formatLine('error', message, output), ...(fix ? [`fix     ${fix}`] : [])]
  }
  const paint = painter(output.paint)
  const symbols = symbolsFor(output)
  const command = argv.find(arg => !arg.startsWith('-'))
  const title = command === undefined ? 'wear stopped' : `wear ${command} stopped`
  return [
    `${paint.red(symbols.error)}  ${paint.bold(title)}`,
    '',
    ...message.split('\n').map(line => `   ${line}`.trimEnd()),
    ...(fix ? ['', `   ${paint.bold('Fix')}  ${fix}`] : []),
  ]
}

/** Prints the error a command stopped with, on standard error. */
export function reportFailure(argv: readonly string[], error: unknown): void {
  console.error(failureLines(argv, error, outputOf('stderr')).join('\n'))
}
