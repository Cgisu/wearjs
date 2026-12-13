import { spawn } from 'child_process'
import * as path from 'path'
import {
  KeyReader,
  PLATFORM_NAMES,
  PromptCancelled,
  addPlatform,
  askConfirm,
  askMultiselect,
  askSelect,
  askText,
  bannerLines,
  cliVersion,
  commandExists,
  doctor,
  outputFor,
  painter,
  spawnPlan,
  symbolsFor,
} from '@wearjs/cli'
import type { KeyInput, Output, PlatformName, PromptIo, Terminal } from '@wearjs/cli'
import {
  DEFAULT_PLUGINS,
  PLUGIN_NAMES,
  USAGE,
  appIdFrom,
  appIdProblem,
  appNameFrom,
  createProject,
  directoryProblem,
  parseArguments,
  pluginPlan,
} from './project'
import type { CreateOptions, CreateResult } from './project'

/**
 * The guided flow of `npm create wear`: the questions (folder, name, id,
 * language, watches, plugins, install), then the files, the dependencies,
 * the project of each watch and the toolchain check, and the commands to run
 * next. Each question has a flag; in a script or a CI job nothing is asked.
 */

export type PackageManager = 'npm' | 'pnpm' | 'yarn' | 'bun'

/** The package manager that runs the initializer, read from `npm_config_user_agent`. */
export const packageManagerFrom = (userAgent: string | undefined): PackageManager =>
  (/^(pnpm|yarn|bun)\//.exec(userAgent ?? '')?.[1] as PackageManager | undefined) ?? 'npm'

const runScript = (pm: PackageManager, script: string): string =>
  pm === 'npm' || pm === 'bun' ? `${pm} run ${script}` : `${pm} ${script}`

const WEAR_BIN: Record<PackageManager, string> = {
  npm: 'npx wear',
  pnpm: 'pnpm wear',
  yarn: 'yarn wear',
  bun: 'bunx wear',
}

const WATCHES: Record<PlatformName, { choice: string; project: string; builds: string }> = {
  watchos: { choice: 'Apple Watch', project: 'Apple Watch project', builds: 'watchOS builds' },
  wearos: { choice: 'Wear OS', project: 'Wear OS project', builds: 'Wear OS builds' },
}

export interface CreateDeps {
  /** Runs a command in `cwd`, without showing its output, and returns its exit code and output. */
  run(command: string, args: string[], cwd: string): Promise<{ code: number; output: string }>
  /** Generates the project of a watch under `platforms/`. */
  addPlatform(projectDir: string, name: PlatformName): unknown
  /** Whether a command is on the PATH, for the toolchain check. */
  checker(command: string): boolean
  packageManager: PackageManager
  /** Calls `handler` on Ctrl+C until the returned function is called. */
  onInterrupt(handler: () => void): () => void
}

export interface Io {
  out(line: string): void
  err(line: string): void
  cwd?: string
  /** Raw output, for the questions that redraw in place; in a terminal. */
  write?(text: string): void
  /** Where the output goes; without it the output is plain and nothing is asked. */
  terminal?: Terminal
  /** The keys, for the questions; asked only when this is a terminal too. */
  input?: KeyInput
}

export interface MainOptions {
  /** The bin printed the banner before it loaded the CLI. */
  bannerShown?: boolean
  deps?: Partial<CreateDeps>
}

/** Runs a command with its output captured; a command that cannot start ends with 127. */
const runQuietly: CreateDeps['run'] = (command, args, cwd) =>
  new Promise(resolve => {
    const plan = spawnPlan(
      process.platform === 'win32' && command !== 'bun' ? `${command}.cmd` : command,
      args,
    )
    let output = ''
    const child = spawn(plan.command, plan.args, {
      cwd,
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsVerbatimArguments: plan.windowsVerbatimArguments,
    })
    child.stdout.on('data', chunk => (output += String(chunk)))
    child.stderr.on('data', chunk => (output += String(chunk)))
    child.on('error', error => resolve({ code: 127, output: `${output}${error.message}\n` }))
    child.on('close', code => resolve({ code: code ?? 1, output }))
  })

const defaultDeps = (env: Terminal['env']): CreateDeps => ({
  run: runQuietly,
  addPlatform,
  checker: commandExists,
  packageManager: packageManagerFrom(env.npm_config_user_agent),
  onInterrupt: handler => {
    process.on('SIGINT', handler)
    return () => {
      process.removeListener('SIGINT', handler)
    }
  },
})

interface Answers {
  directory: string
  appName: string
  appId: string
  typescript: boolean
  platforms: PlatformName[]
  plugins: string[]
  install: boolean
}

/** Whether a question is left once the flags are read. */
const hasQuestions = (options: CreateOptions): boolean =>
  !options.yes &&
  (options.directory === undefined ||
    options.appName === undefined ||
    options.appId === undefined ||
    options.javascript !== true ||
    options.platforms === undefined ||
    options.plugins === undefined ||
    options.install === undefined)

/** The answers: from the flags, from the questions when `prompt` is given, else the defaults. */
async function answer(
  options: CreateOptions,
  prompt: PromptIo | undefined,
  cwd: string,
  pm: PackageManager,
): Promise<Answers> {
  const ask = options.yes ? undefined : prompt
  const directory =
    options.directory ??
    (await askText(ask!, {
      message: 'Folder',
      initial: 'wear-app',
      validate: value => (value === '' ? 'Enter a folder name.' : directoryProblem(value, cwd)),
    }))
  const base = path.basename(path.resolve(cwd, directory))
  const appName =
    options.appName ??
    (ask
      ? await askText(ask, {
          message: 'App name',
          initial: appNameFrom(base),
          validate: value => (value === '' ? 'Enter the name the watch shows.' : undefined),
        })
      : appNameFrom(base))
  const appId =
    options.appId ??
    (ask
      ? await askText(ask, { message: 'App id', initial: appIdFrom(base), validate: appIdProblem })
      : appIdFrom(base))
  const typescript = options.javascript
    ? false
    : ask
      ? (await askSelect(ask, {
          message: 'Language',
          choices: [
            { value: 'ts', label: 'TypeScript', hint: 'recommended' },
            { value: 'js', label: 'JavaScript' },
          ],
          initial: 'ts',
        })) === 'ts'
      : true
  const platforms =
    options.platforms ??
    (ask
      ? await askMultiselect(ask, {
          message: 'Watches',
          choices: PLATFORM_NAMES.map(name => ({ value: name, label: WATCHES[name].choice })),
          initial: PLATFORM_NAMES,
        })
      : [...PLATFORM_NAMES])
  const plugins =
    options.plugins ??
    (ask
      ? await askMultiselect(ask, {
          message: 'Plugins',
          choices: PLUGIN_NAMES.map(name => ({
            value: name,
            label: name,
            hint:
              pluginPlan([name], platforms).deferred.length > 0
                ? 'stays off until wear.config.json has its texts'
                : undefined,
          })),
          initial: DEFAULT_PLUGINS,
        })
      : [...DEFAULT_PLUGINS])
  const install =
    options.install ??
    (ask
      ? await askConfirm(ask, { message: `Install dependencies with ${pm}?`, initial: true })
      : true)
  return { directory, appName, appId, typescript, platforms, plugins, install }
}

const quoteDir = (directory: string): string =>
  /[\s"'$`\\]/.test(directory) ? `"${directory.replace(/(["$`\\])/g, '\\$1')}"` : directory

/**
 * The commands to run next, each with what it does. `pending` are the chosen
 * watches whose project waits for the install.
 */
export function nextLines(
  project: { directory: string; projectDir: string },
  done: {
    platforms: readonly PlatformName[]
    installed: boolean
    pending?: readonly PlatformName[]
  },
  pm: PackageManager,
  cwd: string = process.cwd(),
): { command: string; note: string }[] {
  const wear = WEAR_BIN[pm]
  const pending = done.pending ?? []
  return [
    ...(path.resolve(project.projectDir) === path.resolve(cwd)
      ? []
      : [{ command: `cd ${quoteDir(project.directory)}`, note: '' }]),
    ...(done.installed ? [] : [{ command: `${pm} install`, note: 'install the dependencies' }]),
    ...pending.map(name => ({
      command: `${wear} add ${name}`,
      note: `the ${WATCHES[name].project}, after the install`,
    })),
    { command: runScript(pm, 'dev'), note: 'preview and inspector in the browser' },
    ...(done.platforms.includes('watchos')
      ? [{ command: `${wear} run watchos`, note: 'simulator or your Apple Watch' }]
      : []),
    ...(done.platforms.includes('wearos')
      ? [{ command: `${wear} run wearos`, note: 'emulator or your watch' }]
      : []),
    ...(done.platforms.length === 0 && pending.length === 0
      ? [{ command: `${wear} add watchos`, note: 'or wearos: the project of a watch' }]
      : []),
    { command: `${wear} doctor`, note: 'check the toolchains' },
  ]
}

/** The last lines of a command's output, for a failure. */
const tail = (output: string): string[] =>
  output
    .split('\n')
    .map(line => line.trimEnd())
    .filter(Boolean)
    .slice(-8)

/** Run `create-wear` with the arguments after the script name; returns the exit code. */
export async function main(
  argv: readonly string[],
  io: Io = processIo,
  options: MainOptions = {},
): Promise<number> {
  const terminal: Terminal = io.terminal ?? { isTTY: false, env: {} }
  const output: Output = outputFor({ ...terminal, argv })
  const interactive = output.fancy && io.input?.isTTY === true
  const cwd = io.cwd ?? process.cwd()
  let parsed
  try {
    parsed = parseArguments(argv, { interactive })
    if (parsed.kind === 'create') {
      const { directory, appId } = parsed.options
      const problem =
        (directory === undefined ? undefined : directoryProblem(directory, cwd)) ??
        (appId === undefined ? undefined : appIdProblem(appId))
      if (problem !== undefined) throw new Error(problem)
    }
  } catch (error) {
    io.err(`create-wear: ${error instanceof Error ? error.message : String(error)}`)
    return 1
  }
  if (parsed.kind === 'help') {
    io.out(USAGE)
    return 0
  }
  const deps: CreateDeps = { ...defaultDeps(terminal.env), ...options.deps }
  const pm = deps.packageManager
  const colors = painter(output.paint)
  const symbols = symbolsFor(output)
  const fancy = output.fancy
  const write = io.write ?? ((text: string) => text.replace(/\n$/, '').split('\n').forEach(io.out))
  const bar = colors.dim(symbols.bar)

  if (!options.bannerShown) bannerLines(cliVersion(), output).forEach(line => io.out(line))

  let answers: Answers
  const asking = interactive && hasQuestions(parsed.options)
  if (asking) {
    const keys = new KeyReader(io.input!)
    try {
      answers = await answer(parsed.options, { keys, write, output }, cwd, pm)
    } catch (error) {
      if (!(error instanceof PromptCancelled)) throw error
      io.out(`${colors.dim(symbols.end)}  ${colors.yellow('Stopped.')} Nothing was written.`)
      return 130
    } finally {
      keys.close()
    }
    io.out(bar)
  } else {
    answers = await answer(parsed.options, undefined, cwd, pm)
  }

  /* The steps, each reported as one line once it is done. */
  const labels = [
    'Project files',
    'Dependencies',
    ...answers.platforms.map(name => WATCHES[name].project),
  ]
  const width = Math.max(...labels.map(label => label.length)) + 2
  const fancyLine = (mark: string, label: string, detail = ''): string =>
    `${bar}  ${mark} ${label.padEnd(width)}${colors.dim(detail)}`.trimEnd()
  const plainLine = (word: string, text: string): string => `${word.padEnd(8)}${text}`
  const indented = (text: string): string => `${bar}    ${colors.dim(text)}`
  let failures = 0
  const failed = (label: string, plain: string, reason: string, details: string[] = []): void => {
    failures += 1
    if (fancy) {
      io.out(fancyLine(colors.red(symbols.error), label, reason))
      details.forEach(line => io.out(indented(line)))
    } else {
      io.out(plainLine('error', `${plain}: ${reason}`))
      details.forEach(line => io.out(`${' '.repeat(8)}${line}`))
    }
  }
  const warned = (title: string, details: string[], plain: string[]): void => {
    if (fancy) {
      io.out(`${bar}  ${colors.yellow(symbols.warn)} ${title}`)
      details.forEach(line => io.out(indented(line)))
    } else {
      plain.forEach((line, at) =>
        io.out(at === 0 ? plainLine('warn', line) : `${' '.repeat(8)}${line}`),
      )
    }
  }

  const summary = [
    answers.typescript ? 'TypeScript' : 'JavaScript',
    answers.platforms.length > 0 ? answers.platforms.join(', ') : 'no watches',
    answers.plugins.length > 0 ? answers.plugins.join(', ') : 'no plugins',
  ].join('; ')
  io.out(
    fancy
      ? `${colors.green(symbols.note)}  ${colors.bold(`Creating ${answers.directory}`)}`
      : plainLine('create', `${answers.directory} (${summary})`),
  )

  let interrupted = false
  const release = deps.onInterrupt(() => {
    interrupted = true
  })
  const written: string[] = []
  const stopped = (): number => {
    const where = answers.directory
    const what = written.length > 0 ? written.join(', ') : 'nothing'
    if (fancy) {
      io.out(
        `${colors.dim(symbols.end)}  ${colors.yellow('Stopped.')} Already written in ${where}:`,
      )
      io.out(`   ${what}`)
    } else {
      io.out(plainLine('stopped', `already written in ${where}: ${what}`))
    }
    return 130
  }
  try {
    let result: CreateResult
    try {
      result = createProject({ ...answers, javascript: !answers.typescript, cwd })
    } catch (error) {
      failed('Project files', 'project files', (error as Error).message)
      return 1
    }
    written.push(...result.files)
    io.out(
      fancy
        ? fancyLine(colors.green(symbols.ok), 'Project files', `${result.files.length} files`)
        : plainLine('ok', `project files (${result.files.length})`),
    )
    if (interrupted) return stopped()

    let installed = false
    if (answers.install) {
      const command = `${pm} install`
      if (fancy && io.write) {
        io.write(`${fancyLine(colors.dim(symbols.pending), 'Dependencies', command)}\n`)
      }
      const run = await deps.run(pm, ['install'], result.projectDir)
      if (fancy && io.write)
        io.write(`${String.fromCharCode(27)}[1A\r${String.fromCharCode(27)}[2K`)
      if (interrupted) {
        written.push('node_modules/')
        return stopped()
      }
      if (run.code === 0) {
        installed = true
        written.push('node_modules/')
        io.out(
          fancy
            ? fancyLine(colors.green(symbols.ok), 'Dependencies', command)
            : plainLine('ok', `dependencies (${command})`),
        )
      } else {
        failed(
          'Dependencies',
          'dependencies',
          `${command} failed (exit ${run.code})`,
          tail(run.output),
        )
      }
    }

    // The CLI reads the plugins' native code from node_modules: without the
    // install, a project with plugins gets its watch projects from
    // `wear add` afterwards, which the closing lines name.
    const generating = installed || answers.plugins.length === 0
    const generated: PlatformName[] = []
    for (const name of generating ? answers.platforms : []) {
      const folder = `platforms/${name}`
      try {
        deps.addPlatform(result.projectDir, name)
        generated.push(name)
        written.push(`${folder}/`)
        io.out(
          fancy
            ? fancyLine(colors.green(symbols.ok), WATCHES[name].project, folder)
            : plainLine('ok', folder),
        )
      } catch (error) {
        failed(WATCHES[name].project, folder, (error as Error).message)
      }
      if (interrupted) return stopped()
    }

    // A guided flow does not write privacy texts for the developer: the
    // plugin is a dependency, its capability stays off, and the keys it
    // needs are named.
    for (const plugin of result.deferred) {
      const turnOn = `"capabilities.${plugin.capability}": true`
      warned(
        `${plugin.name} stays off: wear.config.json needs its texts`,
        [...plugin.keys, `Set them and ${turnOn}; wear doctor reports the plugin until then.`],
        [
          `${plugin.name} stays off: wear.config.json needs ${plugin.keys.join(', ')}`,
          `set them and ${turnOn}; wear doctor reports the plugin until then`,
        ],
      )
    }

    const checks = doctor(deps.checker).checks
    for (const name of generated) {
      const missing = checks
        .filter(check => check.platform === name && !check.ok)
        .map(check => check.command)
      if (missing.length > 0) {
        warned(
          `${WATCHES[name].builds} need ${missing.join(' and ')}`,
          ['wear doctor lists the steps.'],
          [`${WATCHES[name].builds} need ${missing.join(', ')} (run: wear doctor)`],
        )
      }
    }

    const next = nextLines(
      result,
      { platforms: generated, installed, pending: generating ? [] : answers.platforms },
      pm,
      cwd,
    )
    if (!fancy) {
      io.out(
        failures > 0
          ? plainLine('failed', `${failures} step${failures === 1 ? '' : 's'} failed`)
          : plainLine(
              'done',
              next
                .map(line => line.command)
                .slice(0, next.findIndex(line => line.command === runScript(pm, 'dev')) + 1)
                .join(' && '),
            ),
      )
      return failures > 0 ? 1 : 0
    }
    io.out(
      `${colors.dim(symbols.end)}  ${
        failures > 0
          ? colors.red(`${failures} step${failures === 1 ? '' : 's'} failed`)
          : colors.green('Ready')
      }`,
    )
    io.out('')
    io.out(`   ${colors.bold('Next')}`)
    const commandWidth = Math.max(...next.map(line => line.command.length)) + 3
    for (const line of next) {
      io.out(`   ${line.command.padEnd(commandWidth)}${colors.dim(line.note)}`.trimEnd())
    }
    return failures > 0 ? 1 : 0
  } finally {
    release()
  }
}

const processIo: Io = {
  out: line => process.stdout.write(`${line}\n`),
  err: line => process.stderr.write(`${line}\n`),
  write: text => process.stdout.write(text),
  terminal: {
    isTTY: process.stdout.isTTY,
    columns: process.stdout.columns,
    env: process.env,
  },
  input: process.stdin,
}
