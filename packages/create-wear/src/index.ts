import * as fs from 'fs'
import * as path from 'path'
import { parseArgs } from 'util'
import { initProject, packageNameFrom, validateConfig } from '@wearjs/cli'

export const USAGE = [
  'Usage: create-wear <directory> [options]',
  '',
  'Creates <directory> with a wear.js watch app: package.json, wear.config.json,',
  'the starter app, a .gitignore and a README. The TypeScript starter also gets a',
  'tsconfig.json.',
  '',
  'Options:',
  '  --app-name <name>  app name shown on the watch (default: from the directory name)',
  '  --app-id <id>      reverse-DNS id, e.g. com.example.mywatchapp (default: com.example.<name>)',
  '  --javascript       write app/app.js instead of the TypeScript starter app/app.ts',
  '  -h, --help         print this text',
].join('\n')

/** The flags of `create-wear`, for the checks that compare the guide with the code. */
export const FLAGS = ['--app-name', '--app-id', '--javascript', '--help'] as const

export interface CreateOptions {
  /** The directory argument, as typed. */
  directory: string
  appName?: string
  appId?: string
  /** Write the JavaScript starter instead of the TypeScript one. */
  javascript?: boolean
  /** The directory a relative `directory` is resolved against (default: the current one). */
  cwd?: string
}

export interface CreateResult {
  /** Absolute path of the project. */
  projectDir: string
  directory: string
  appName: string
  appId: string
  packageName: string
  typescript: boolean
  /** The files written, relative to the project. */
  files: string[]
}

export type ParsedArguments = { kind: 'help' } | { kind: 'create'; options: CreateOptions }

/** Read the command line (without `node` and the script). Throws a message that says what to fix. */
export function parseArguments(argv: readonly string[]): ParsedArguments {
  let parsed
  try {
    parsed = parseArgs({
      args: [...argv],
      allowPositionals: true,
      strict: true,
      options: {
        'app-name': { type: 'string' },
        'app-id': { type: 'string' },
        javascript: { type: 'boolean' },
        help: { type: 'boolean', short: 'h' },
      },
    })
  } catch (error) {
    throw new Error(`${(error as Error).message.split('. ')[0].replace(/\.$/, '')}.\n\n${USAGE}`)
  }
  const { values, positionals } = parsed
  if (values.help) {
    return { kind: 'help' }
  }
  if (positionals.length === 0) {
    throw new Error(
      `The directory argument is required, for example "create-wear my-app".\n\n${USAGE}`,
    )
  }
  if (positionals.length > 1) {
    throw new Error(
      `Expected one directory, got ${positionals.length}: ${positionals.join(' ')}.\n\n${USAGE}`,
    )
  }
  for (const flag of ['app-name', 'app-id'] as const) {
    if (values[flag] !== undefined && values[flag].trim() === '') {
      throw new Error(`--${flag} needs a value.\n\n${USAGE}`)
    }
  }
  return {
    kind: 'create',
    options: {
      directory: positionals[0],
      appName: values['app-name'],
      appId: values['app-id'],
      javascript: values.javascript,
    },
  }
}

/** The words of a directory name, capitalized: `my-watch_app` becomes `My Watch App`. */
export function appNameFrom(directoryName: string): string {
  const words = directoryName.split(/[^A-Za-z0-9]+/).filter(Boolean)
  return words.length === 0
    ? 'Watch App'
    : words.map(word => word[0].toUpperCase() + word.slice(1)).join(' ')
}

/** A reverse-DNS id for a directory name: `com.example.` and the name's letters and digits. */
export function appIdFrom(directoryName: string): string {
  const name = directoryName.toLowerCase().replace(/[^a-z0-9]/g, '')
  return `com.example.${/^[a-z]/.test(name) ? name : `app${name}`}`
}

const GITIGNORE = ['node_modules/', '.DS_Store', '*.log', ''].join('\n')

const readme = (result: Pick<CreateResult, 'appName' | 'typescript'>): string =>
  [
    `# ${result.appName}`,
    '',
    'A smartwatch app built with wear.js: one codebase for Apple watchOS and Google Wear OS.',
    '',
    '```sh',
    'npm install',
    'npm run dev                # preview in a browser, reloads on save',
    'npx wear add watchos       # or: npx wear add wearos',
    'npm run sync               # bundle the app into the added platforms',
    ...(result.typescript ? ['npm run typecheck          # check the types with tsc'] : []),
    '```',
    '',
    result.typescript
      ? 'The app is `app/app.ts`. `wear dev` and `wear sync` remove the types without checking them; `npm run typecheck` checks them.'
      : 'The app is `app/app.js`.',
    'The generated platform projects under `platforms/` are managed by `wear sync`; change `wear.config.json` and sync rather than editing them.',
    '',
  ].join('\n')

/**
 * Create the project directory. Everything that can be refused is checked
 * before the directory is made, so a refusal leaves nothing behind.
 */
export function createProject(options: CreateOptions): CreateResult {
  const projectDir = path.resolve(options.cwd ?? process.cwd(), options.directory)
  const name = path.basename(projectDir)
  const appName = options.appName ?? appNameFrom(name)
  const appId = options.appId ?? appIdFrom(name)
  const typescript = !options.javascript
  validateConfig({ appId, appName, appDir: 'app' })

  if (fs.existsSync(projectDir)) {
    if (!fs.statSync(projectDir).isDirectory()) {
      throw new Error(`"${options.directory}" exists and is not a directory.`)
    }
    if (fs.readdirSync(projectDir).length > 0) {
      throw new Error(
        `The directory "${options.directory}" is not empty. Choose a new or empty directory.`,
      )
    }
  }
  fs.mkdirSync(projectDir, { recursive: true })

  const packageName = packageNameFrom(name)
  const created = initProject({
    projectDir,
    appName,
    appId,
    typescript,
    packageJson: true,
    packageName,
  })
  const files = [...created.files]
  for (const [file, content] of [
    ['.gitignore', GITIGNORE],
    ['README.md', readme({ appName, typescript })],
  ] as const) {
    fs.writeFileSync(path.join(projectDir, file), content)
    files.push(file)
  }
  return {
    projectDir,
    directory: options.directory,
    appName,
    appId,
    packageName,
    typescript,
    files,
  }
}

/** The lines printed after a project is created. */
export function nextSteps(result: CreateResult): string[] {
  const here = path.resolve(result.directory) === path.resolve('.')
  return [
    `Created ${result.appName} (${result.appId}) in ${result.projectDir}`,
    '',
    'Next steps:',
    ...(here ? [] : [`  cd ${result.directory}`]),
    '  npm install',
    '  npm run dev             # preview in a browser',
    '  npx wear add watchos    # or: npx wear add wearos',
    '  npm run sync            # bundle the app into the added platforms',
    ...(result.typescript ? ['  npm run typecheck       # check the types'] : []),
  ]
}

export interface Io {
  out(line: string): void
  err(line: string): void
  cwd?: string
}

const processIo: Io = {
  out: line => process.stdout.write(`${line}\n`),
  err: line => process.stderr.write(`${line}\n`),
}

/** Run `create-wear` with the arguments after the script name; returns the exit code. */
export async function main(argv: readonly string[], io: Io = processIo): Promise<number> {
  try {
    const parsed = parseArguments(argv)
    if (parsed.kind === 'help') {
      io.out(USAGE)
      return 0
    }
    const result = createProject({ ...parsed.options, cwd: io.cwd })
    for (const line of nextSteps(result)) {
      io.out(line)
    }
    return 0
  } catch (error) {
    io.err(`create-wear: ${error instanceof Error ? error.message : String(error)}`)
    return 1
  }
}
