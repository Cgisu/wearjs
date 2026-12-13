import * as fs from 'fs'
import * as path from 'path'
import { parseArgs } from 'util'
import {
  BUILTIN_PLUGINS,
  PLATFORM_NAMES,
  initProject,
  packageNameFrom,
  pluginCapability,
  pluginSlug,
  validateConfig,
} from '@wearjs/cli'
import type { PlatformName } from '@wearjs/cli'

export const USAGE = [
  'Usage: create-wear [directory] [options]',
  '',
  'Creates <directory> with a wear.js watch app: package.json, wear.config.json,',
  'the starter app and its scenario, a .gitignore and a README. The TypeScript',
  'starter also gets a tsconfig.json. It then installs the dependencies and',
  'generates the project of each chosen watch. In a terminal it asks for what',
  'the options do not give; in a script or a CI job it takes the defaults and',
  'asks nothing.',
  '',
  'Options:',
  '  --name <name>       app name shown on the watch (default: from the directory name)',
  '  --id <id>           reverse-DNS id, e.g. com.example.mywatchapp (default: com.example.<name>)',
  '  --javascript        write app/app.js instead of the TypeScript starter app/app.ts',
  '  --platforms <list>  watchos, wearos, or none (default: watchos,wearos)',
  '  --plugins <list>    plugin names, or none (default: haptics,storage)',
  '  --install           install the dependencies (the default)',
  '  --no-install        leave the dependencies to install by hand',
  '  -y, --yes           take the default answer of every question',
  '  --no-banner         print the name as text instead of the banner',
  '  --no-color          print without colour',
  '  --app-name <name>   the app name, as the name option',
  '  --app-id <id>       the app id, as the id option',
  '  -h, --help          print this text',
].join('\n')

/** The flags of `create-wear`, for the checks that compare the guide with the code. */
export const FLAGS = [
  '--name',
  '--id',
  '--javascript',
  '--platforms',
  '--plugins',
  '--install',
  '--no-install',
  '--yes',
  '--no-banner',
  '--no-color',
  '--app-name',
  '--app-id',
  '--help',
] as const

export interface CreateOptions {
  /** The directory argument, as typed; asked for in a terminal when it is missing. */
  directory?: string
  appName?: string
  appId?: string
  /** Write the JavaScript starter instead of the TypeScript one. */
  javascript?: boolean
  /** The watches whose projects are generated; none is an empty list. */
  platforms?: PlatformName[]
  /** The plugins, by name (`health`, `sign-in`); none is an empty list. */
  plugins?: string[]
  /** Install the dependencies after the files are written. */
  install?: boolean
  /** Take the default answer of every question that no option answers. */
  yes?: boolean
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
  /** The plugins added to package.json whose capability stays off, with the keys they need. */
  deferred: DeferredPlugin[]
}

export type ParsedArguments = { kind: 'help' } | { kind: 'create'; options: CreateOptions }

/** The plugin names `--plugins` takes, in the order of the built-in table. */
export const PLUGIN_NAMES: readonly string[] = BUILTIN_PLUGINS.map(plugin => pluginSlug(plugin))

/** Whether the plugin's own capability is on when the configuration does not say. */
const onByDefault = (plugin: (typeof BUILTIN_PLUGINS)[number]): boolean =>
  (plugin.descriptor.capabilities[0] as { default?: boolean }).default === true

/** The plugins a new project gets by default: the ones whose capability is on by default. */
export const DEFAULT_PLUGINS: readonly string[] = BUILTIN_PLUGINS.filter(plugin =>
  onByDefault(plugin),
).map(plugin => pluginSlug(plugin))

const list = (value: string): string[] =>
  value
    .split(/[\s,]+/)
    .map(item => item.trim().toLowerCase())
    .filter(Boolean)

const parseList = <T extends string>(
  flag: string,
  value: string | undefined,
  known: readonly T[],
  what: string,
): T[] | undefined => {
  if (value === undefined) return undefined
  const items = list(value)
  if (items.length === 1 && items[0] === 'none') return []
  if (items.length === 0) throw new Error(`${flag} needs a value.\n\n${USAGE}`)
  for (const item of items) {
    if (!(known as readonly string[]).includes(item)) {
      throw new Error(
        `Unknown ${what} "${item}" in ${flag}. Use ${known.join(', ')}, or none.\n\n${USAGE}`,
      )
    }
  }
  return [...new Set(items)] as T[]
}

/**
 * Read the command line (without `node` and the script). Throws a message
 * that says what to fix. The directory may be missing only when the
 * questions can ask for it (`interactive`).
 */
export function parseArguments(
  argv: readonly string[],
  { interactive = false }: { interactive?: boolean } = {},
): ParsedArguments {
  let parsed
  try {
    parsed = parseArgs({
      args: [...argv],
      allowPositionals: true,
      strict: true,
      options: {
        name: { type: 'string' },
        id: { type: 'string' },
        'app-name': { type: 'string' },
        'app-id': { type: 'string' },
        javascript: { type: 'boolean' },
        platforms: { type: 'string' },
        plugins: { type: 'string' },
        install: { type: 'boolean' },
        'no-install': { type: 'boolean' },
        yes: { type: 'boolean', short: 'y' },
        'no-banner': { type: 'boolean' },
        'no-color': { type: 'boolean' },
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
  if (positionals.length === 0 && (!interactive || values.yes)) {
    throw new Error(
      `The directory argument is required, for example "create-wear my-app".\n\n${USAGE}`,
    )
  }
  if (positionals.length > 1) {
    throw new Error(
      `Expected one directory, got ${positionals.length}: ${positionals.join(' ')}.\n\n${USAGE}`,
    )
  }
  for (const flag of ['name', 'id', 'app-name', 'app-id'] as const) {
    if (values[flag] !== undefined && values[flag].trim() === '') {
      throw new Error(`--${flag} needs a value.\n\n${USAGE}`)
    }
  }
  const pick = (short: 'name' | 'id', long: 'app-name' | 'app-id'): string | undefined => {
    const a = values[short]
    const b = values[long]
    if (a !== undefined && b !== undefined && a !== b) {
      throw new Error(`--${short} and --${long} give two values; pass one of them.\n\n${USAGE}`)
    }
    return a ?? b
  }
  if (values.install && values['no-install']) {
    throw new Error(`--install and --no-install contradict each other.\n\n${USAGE}`)
  }
  return {
    kind: 'create',
    options: {
      directory: positionals[0],
      appName: pick('name', 'app-name'),
      appId: pick('id', 'app-id'),
      javascript: values.javascript,
      platforms: parseList('--platforms', values.platforms, PLATFORM_NAMES, 'platform'),
      plugins: parseList('--plugins', values.plugins, PLUGIN_NAMES, 'plugin'),
      install: values['no-install'] ? false : values.install,
      yes: values.yes,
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

/** Why the directory cannot hold a new project, or undefined when it can. */
export function directoryProblem(
  directory: string,
  cwd: string = process.cwd(),
): string | undefined {
  const projectDir = path.resolve(cwd, directory)
  if (!fs.existsSync(projectDir)) return undefined
  if (!fs.statSync(projectDir).isDirectory()) {
    return `"${directory}" exists and is not a directory.`
  }
  if (fs.readdirSync(projectDir).length > 0) {
    return `The directory "${directory}" is not empty. Choose a new or empty directory.`
  }
  return undefined
}

/** Why the app id cannot be used, or undefined when it can. */
export function appIdProblem(appId: string): string | undefined {
  try {
    validateConfig({ appId, appName: 'App', appDir: 'app' })
    return undefined
  } catch (error) {
    return (error as Error).message
  }
}

/** A plugin whose capability needs configuration that only the developer can word. */
export interface DeferredPlugin {
  name: string
  package: string
  capability: string
  /** The configuration keys the capability requires, e.g. `watchos.healthShareUsageDescription`. */
  keys: string[]
}

export interface PluginPlan {
  /** The plugin packages package.json depends on. */
  packages: string[]
  /** The capability flags wear.config.json gets. */
  capabilities: Record<string, boolean>
  deferred: DeferredPlugin[]
}

/**
 * What the chosen plugins change in the project. Each one is a dependency.
 * Its capability is turned on, unless it is on by default, or it requires
 * configuration the developer has to word (the permission texts of health,
 * motion and location, the session texts): that one stays off and is
 * reported. A plugin that is on by default and was not chosen is turned off.
 * When `platforms` names watches and watchOS is not one of them, the keys
 * under `watchos` are not required: the project has no watchOS, and the
 * plugin's capability is turned on if no other key is missing. Without
 * `platforms`, and with an empty list (`--platforms none`), every key counts.
 */
export function pluginPlan(
  names: readonly string[],
  platforms?: readonly PlatformName[],
): PluginPlan {
  const withoutWatchos =
    platforms !== undefined && platforms.length > 0 && !platforms.includes('watchos')
  const plan: PluginPlan = { packages: [], capabilities: {}, deferred: [] }
  for (const plugin of BUILTIN_PLUGINS) {
    const name = pluginSlug(plugin)
    const capability = pluginCapability(plugin)
    const byDefault = onByDefault(plugin)
    if (!names.includes(name)) {
      if (byDefault) plan.capabilities[capability] = false
      continue
    }
    plan.packages.push(plugin.package)
    const descriptor = plugin.descriptor as unknown as {
      config?: readonly { path: string; requiredWhen?: { capability?: string } }[]
    }
    const keys = (descriptor.config ?? [])
      .filter(key => key.requiredWhen?.capability === capability)
      .filter(key => !(withoutWatchos && key.path.startsWith('watchos.')))
      .map(key => key.path)
    if (keys.length > 0) {
      plan.deferred.push({ name, package: plugin.package, capability, keys })
    } else if (!byDefault) {
      plan.capabilities[capability] = true
    }
  }
  return plan
}

// `/.wear/` holds the recordings of `wear dev --record`; it is anchored, so the
// `.wear/generated.json` of each generated shell stays in version control.
const GITIGNORE = ['node_modules/', '/.wear/', '.DS_Store', '*.log', ''].join('\n')

const readme = (result: Pick<CreateResult, 'appName' | 'typescript'>): string =>
  [
    `# ${result.appName}`,
    '',
    'A smartwatch app built with wear.js.',
    '',
    '```sh',
    'npm install',
    'npm run dev                # preview in a browser, reloads on save',
    'npx wear add watchos       # or: npx wear add wearos',
    'npm run sync               # bundle the app into the added platforms',
    'npm test                   # run the scenarios under app/ with wear test',
    ...(result.typescript ? ['npm run typecheck          # check the types with tsc'] : []),
    '```',
    '',
    result.typescript
      ? 'The app is `app/app.ts`. `wear dev` and `wear sync` remove the types without checking them; `npm run typecheck` checks them.'
      : 'The app is `app/app.js`.',
    `\`app/app.scenario.${result.typescript ? 'ts' : 'js'}\` is a scenario of the app: \`npm test\` runs it on Node, as the watch engines run the app, once for each platform.`,
    'The generated platform projects under `platforms/` are managed by `wear sync`; change `wear.config.json` and sync rather than editing them.',
    '',
  ].join('\n')

/**
 * Create the project directory. Everything that can be refused is checked
 * before the directory is made, so a refusal leaves nothing behind. Without
 * `plugins` the project depends on the runtime packages only and its
 * configuration names no capability.
 */
export function createProject(options: CreateOptions & { directory: string }): CreateResult {
  const projectDir = path.resolve(options.cwd ?? process.cwd(), options.directory)
  const name = path.basename(projectDir)
  const appName = options.appName ?? appNameFrom(name)
  const appId = options.appId ?? appIdFrom(name)
  const typescript = !options.javascript
  validateConfig({ appId, appName, appDir: 'app' })

  const problem = directoryProblem(options.directory, options.cwd)
  if (problem !== undefined) throw new Error(problem)
  fs.mkdirSync(projectDir, { recursive: true })

  const plan =
    options.plugins === undefined ? undefined : pluginPlan(options.plugins, options.platforms)
  const packageName = packageNameFrom(name)
  const created = initProject({
    projectDir,
    appName,
    appId,
    typescript,
    packageJson: true,
    packageName,
    plugins: plan?.packages,
    capabilities: plan?.capabilities as Parameters<typeof initProject>[0]['capabilities'],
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
    deferred: plan?.deferred ?? [],
  }
}
