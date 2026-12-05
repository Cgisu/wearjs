import { bannerLines, outputFor, tileLines } from './banner'
import type { Terminal } from './banner'
import { cliVersion } from './version'

/**
 * What the bins print before they load the CLI's entry point, which loads
 * the bundler and the compiler: the banner of `wear init` and
 * `npm create wear`, the name tile of the everyday commands.
 */

/** The commands that print the name tile. */
export const TILE_COMMANDS: readonly string[] = [
  'add',
  'sync',
  'build',
  'run',
  'dev',
  'open',
  'doctor',
  'devices',
  'push',
  'test',
  'replay',
]

/** Flags whose output a program reads, or that print the help or the version alone. */
const QUIET_FLAGS = ['--json', '--help', '-h', '--version', '-V']

const processTerminal = (): Terminal => ({
  isTTY: process.stdout.isTTY,
  columns: process.stdout.columns,
  env: process.env,
})

/** The first lines of `wear <argv>`: the banner for `init`, the tile for the everyday commands. */
export function leadLines(
  argv: readonly string[],
  terminal: Terminal,
  version: string = cliVersion(),
): string[] {
  const command = argv.find(arg => !arg.startsWith('-'))
  if (command === undefined || argv.some(arg => QUIET_FLAGS.includes(arg))) return []
  const output = outputFor({ ...terminal, argv })
  if (command === 'init') return bannerLines(version, output)
  return TILE_COMMANDS.includes(command) ? tileLines(command, version, output) : []
}

/** Prints the first lines of `wear <argv>` (the arguments after the script). */
export function printLead(argv: readonly string[], terminal: Terminal = processTerminal()): void {
  const lines = leadLines(argv, terminal)
  if (lines.length > 0) process.stdout.write(`${lines.join('\n')}\n`)
}

/**
 * Prints the banner of `npm create wear` in a terminal, and says whether it
 * did. In a CI job or a pipe the initializer prints its one plain line itself,
 * after it has read the arguments; with `--help` nothing is printed.
 */
export function printCreateLead(
  argv: readonly string[],
  terminal: Terminal = processTerminal(),
): boolean {
  if (argv.some(arg => arg === '--help' || arg === '-h')) return false
  const output = outputFor({ ...terminal, argv })
  if (!output.fancy) return false
  process.stdout.write(`${bannerLines(cliVersion(), output).join('\n')}\n`)
  return true
}
