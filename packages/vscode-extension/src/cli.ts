/**
 * Command-line construction for the wear CLI. Everything here is data in,
 * data out: the editor-facing code turns an `Invocation` into a task.
 */

export const PLATFORMS = ['watchos', 'wearos'] as const
export type Platform = (typeof PLATFORMS)[number]

// `--no` makes npx refuse to install: the bare name `wear` on the registry
// belongs to an unrelated package, so a project without the CLI installed
// must get an error, not somebody else's code. `--` ends npx's own options,
// so flags that follow reach the CLI.
export const DEFAULT_CLI_COMMAND = 'npx --no -- wear'

/** One argument of a command line. `strong` arguments are quoted by the shell layer. */
export interface Arg {
  value: string
  /** Data that must reach the CLI unchanged (device names): never interpreted by a shell. */
  strong: boolean
}

export interface Invocation {
  /** The executable: the first token of the `wearjs.cliCommand` setting. */
  command: Arg
  args: Arg[]
}

/** A wear subcommand ready to run: the label names the task (`wear: <label>`). */
export interface Subcommand {
  label: string
  args: Arg[]
}

export interface Target {
  platform: Platform
  name: string
  kind: 'physical' | 'simulator'
  state: string
  id: string
}

const plain = (value: string): Arg => ({ value, strong: false })
const data = (value: string): Arg => ({ value, strong: true })

/**
 * Split the `wearjs.cliCommand` setting into tokens on whitespace; a token in
 * single or double quotes keeps its spaces. Every token is passed as data
 * (strong quoting): the setting names an executable and its leading arguments,
 * so no shell syntax in it (expansion, `;`, `&&`) is ever interpreted.
 */
export const splitCommand = (setting: string): Arg[] => {
  const tokens: Arg[] = []
  const pattern = /"([^"]*)"|'([^']*)'|(\S+)/g
  let match: RegExpExecArray | null
  while ((match = pattern.exec(setting)) !== null) {
    tokens.push(data(match[1] ?? match[2] ?? match[3] ?? ''))
  }
  return tokens
}

/** Build the full command line: the setting's tokens, then the subcommand's arguments. */
export const buildInvocation = (setting: string, subcommand: Subcommand): Invocation => {
  const tokens = splitCommand(setting.trim() === '' ? DEFAULT_CLI_COMMAND : setting)
  const [command, ...leading] = tokens
  if (!command) {
    throw new Error('The wearjs.cliCommand setting is empty.')
  }
  return { command, args: [...leading, ...subcommand.args] }
}

/** The command line as text, for logs and tests. Not used to run anything. */
export const describeInvocation = (invocation: Invocation): string =>
  [invocation.command, ...invocation.args]
    .map(arg => (arg.strong ? JSON.stringify(arg.value) : arg.value))
    .join(' ')

const words = (label: string, ...rest: Arg[]): Subcommand => ({
  label,
  args: [...label.split(' ').map(plain), ...rest],
})

export const syncCommand = (): Subcommand => words('sync')
/** `wear --version`: starts no tooling, so it shows whether the CLI command starts at all. */
export const versionCommand = (): Subcommand => words('--version')
export const doctorCommand = (): Subcommand => words('doctor')
/** `wear doctor --json`: the configuration findings shown on `wear.config.json`. */
export const doctorJsonCommand = (): Subcommand => words('doctor', plain('--json'))
/** `wear sync --check --json`: the bundle's errors and warnings, with nothing written. */
export const syncCheckCommand = (): Subcommand => words('sync', plain('--check'), plain('--json'))
export const addCommand = (platform: Platform): Subcommand => words(`add ${platform}`)
export const devicesCommand = (): Subcommand => ({
  label: 'devices',
  args: words('devices', plain('--json')).args,
})

/**
 * `--device=<name>` is one argument so a name that starts with a dash cannot be
 * read as another option. Without a name the flag stands alone.
 */
const deviceFlag = (name: string | undefined): Arg[] =>
  name === undefined ? [plain('--device')] : [data(`--device=${name}`)]

/** `wear run <platform>` on the simulator or emulator the CLI picks. */
export const runSimulatorCommand = (platform: Platform): Subcommand => words(`run ${platform}`)

/** `wear run <platform> --device[=name]` on a real watch. */
export const runWatchCommand = (platform: Platform, name?: string): Subcommand =>
  words(`run ${platform}`, ...deviceFlag(name))

/** Run on the selected target: a physical watch carries its name, a simulator only the platform. */
export const runTargetCommand = (target: Target): Subcommand =>
  target.kind === 'physical'
    ? runWatchCommand(target.platform, target.name)
    : runSimulatorCommand(target.platform)

export const buildCommand = (platform: Platform, physical = false): Subcommand =>
  words(`build ${platform}`, ...(physical ? [plain('--device')] : []))

export const buildReleaseCommand = (platform: Platform): Subcommand =>
  words(`build ${platform}`, plain('--release'))

/** The dev server run by Open Preview; `--port 0` lets the OS pick a free port. */
export const previewCommand = (): Subcommand => ({
  label: 'dev',
  args: [plain('dev'), plain('--port'), plain('0'), plain('--embed')],
})

/**
 * The dev server with a development build on the selected target, which
 * joins as a device session: a physical watch carries its name, a simulator
 * or emulator only the platform (the CLI picks one).
 */
export const previewTargetCommand = (target: Target): Subcommand => ({
  label: `dev --target ${target.platform}`,
  args: [
    ...previewCommand().args,
    plain('--target'),
    plain(target.platform),
    ...(target.kind === 'physical' ? deviceFlag(target.name) : []),
  ],
})

export const isPlatform = (value: string): value is Platform =>
  (PLATFORMS as readonly string[]).includes(value)
