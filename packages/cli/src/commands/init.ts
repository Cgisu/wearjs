import * as fs from 'fs'
import * as path from 'path'
import { CONFIG_FILE, WearConfig, validateConfig, writeConfig } from '../config'
import type { CapabilityKey } from '../plugins/builtin'
import { CONFIG_SCHEMA_PATH } from '../config-spec'
import { writeFileEnsuring } from '../fsutil'
import { cliVersion } from '../version'
import { WIDGET_FILES } from '../widgets'

export interface InitOptions {
  projectDir: string
  appName: string
  appId: string
  appDir?: string
  /** Write the starter as `<appDir>/app.ts` with typed routes, and a `tsconfig.json`. */
  typescript?: boolean
  /**
   * Write a `package.json` (when the project has none) with the `@wearjs`
   * dependencies and the `dev`, `sync` and `test` scripts, and with
   * `typescript` and a `typecheck` script for a TypeScript project.
   */
  packageJson?: boolean
  /** The `name` of the written `package.json`; derived from the app name by default. */
  packageName?: string
  /** Plugin packages the written `package.json` depends on, besides the runtime packages. */
  plugins?: readonly string[]
  /** Capability flags written into `wear.config.json`. */
  capabilities?: Partial<Record<CapabilityKey, boolean>>
}

export interface InitResult {
  configPath: string
  config: WearConfig
  /** The files this call wrote, relative to the project. */
  files: string[]
  /** What the developer has to do by hand, for example when a `package.json` already exists. */
  notes: string[]
}

/**
 * The range of the `typescript` devDependency of a TypeScript project. It is
 * the range this repository type-checks with; a test keeps the two equal.
 * Not 7: that release has no programmatic API, which the engine check of
 * `wear sync` parses the bundle with.
 */
export const TYPESCRIPT_RANGE = '^5.9.3'

/**
 * The packages every project depends on; the CLI is a devDependency. wearx,
 * the state management, is listed although `@wearjs/ui` does not need it, so
 * that a project can create stores from its first edit.
 */
export const PROJECT_DEPENDENCIES = ['@wearjs/core', '@wearjs/ui', '@wearjs/wearx'] as const

/** An npm package name derived from free text. */
export function packageNameFrom(text: string): string {
  const name = text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
  return name === '' ? 'wear-app' : name
}

/** Starter Glance app written by `wear init` into `<appDir>/app.js`. */
export const starterAppJs = `import { defineApp, WScreen, WMetric, WList, WButton, WProgressRing } from '@wearjs/ui'

const app = defineApp({
  state: {
    heartRate: 72,
    goal: 0.65,
  },
  screens: {
    home: ({ state, navigate }) =>
      WScreen({
        title: 'Workouts',
        body: [
          WMetric({ label: 'Heart rate', value: state.heartRate, unit: 'bpm', color: 'accent' }),
          WProgressRing({ value: state.goal, label: 'Daily goal', color: 'positive' }),
          WList({
            items: [
              { id: 'run', label: 'Outdoor Run' },
              { id: 'swim', label: 'Pool Swim' },
            ],
            // Hand the tapped workout to the detail screen as a route param —
            // no need to stash it in global state.
            onSelect: id => navigate('detail', { workout: id }),
          }),
        ],
      }),
    detail: ({ params }) =>
      WScreen({
        title: 'Workout',
        body: [
          WMetric({ label: 'Selected', value: params.workout ?? '-' }),
          WButton({ label: 'Done', onTap: () => app.back(), role: 'primary' }),
        ],
      }),
  },
})

app.start()
`

/** Starter Glance app written by `wear init --typescript` into `<appDir>/app.ts`. */
export const starterAppTs = `import { defineApp, WScreen, WMetric, WList, WButton, WProgressRing } from '@wearjs/ui'

interface State {
  heartRate: number
  goal: number
}

// Each screen id and the parameters it takes; \`undefined\` is a screen
// without parameters. \`navigate\` is checked against this map.
interface Routes {
  home: undefined
  detail: { workout: string }
}

const app = defineApp<State, Routes>({
  state: {
    heartRate: 72,
    goal: 0.65,
  },
  screens: {
    home: ({ state, navigate }) =>
      WScreen({
        title: 'Workouts',
        body: [
          WMetric({ label: 'Heart rate', value: state.heartRate, unit: 'bpm', color: 'accent' }),
          WProgressRing({ value: state.goal, label: 'Daily goal', color: 'positive' }),
          WList({
            items: [
              { id: 'run', label: 'Outdoor Run' },
              { id: 'swim', label: 'Pool Swim' },
            ],
            // Hand the tapped workout to the detail screen as a route param,
            // typed as \`Routes['detail']\`.
            onSelect: id => navigate('detail', { workout: id }),
          }),
        ],
      }),
    detail: ({ params, back }) =>
      WScreen({
        title: 'Workout',
        body: [
          WMetric({ label: 'Selected', value: params.workout }),
          WButton({ label: 'Done', onTap: () => back(), role: 'primary' }),
        ],
      }),
  },
})

app.start()
`

/**
 * The scenario written beside the starter app, as `<appDir>/app.scenario.js`
 * (or `.ts`): `npm test` runs it with `wear test`. It checks values with
 * `t.equal` only and stores no snapshot, so a new project passes with `CI` set.
 */
export const starterScenario = `import { scenario } from '@wearjs/testing'

// The app on Node, as the watch engines run it, once for each platform:
// npm test (wear test) runs every *.scenario file under app/.
export default scenario({
  name: 'a workout opens its detail screen',
  steps: [
    async t => {
      t.equal(t.screen().title, 'Workouts')
      await t.select(t.get('list'), 'swim')
      t.equal(t.depth(), 1)
      t.equal(t.get('metric', 'Selected').value, 'swim')
      await t.back()
      t.equal(t.depth(), 0)
    },
  ],
})
`

/**
 * The widgets file of a project that starts with the widgets plugin, as
 * `<appDir>/widgets.js` (or `.ts`): `wear sync` needs one when
 * `capabilities.widgets` is on.
 */
export const starterWidgets = `import { defineWidgets } from '@wearjs/plugin-widgets'

// What the watch shows outside the app. Import this file in the app and
// publish new values: widgets.goal.publish({ done: 1, goal: 3 })
export const widgets = defineWidgets({
  goal: {
    name: 'Daily goal',
    template: 'progress',
    values: { done: 0, goal: 3 },
    show: { value: 'done', max: 'goal', text: '{done} of {goal}', icon: 'run' },
    tile: true,
  },
})
`

/**
 * The `tsconfig.json` of a TypeScript project. The bundler removes the types
 * and `tsc --noEmit` checks them; `DOM` supplies the `console`, timer and
 * `fetch` declarations the watch engines also provide.
 */
export const tsconfigFor = (appDir: string): string =>
  `${JSON.stringify(
    {
      compilerOptions: {
        target: 'ES2017',
        lib: ['ES2017', 'DOM'],
        module: 'ESNext',
        moduleResolution: 'Bundler',
        strict: true,
        noEmit: true,
        isolatedModules: true,
        skipLibCheck: true,
        forceConsistentCasingInFileNames: true,
      },
      include: [appDir.split(path.sep).join('/')],
    },
    null,
    2,
  )}\n`

/** The version range a project gives the first-party packages: this CLI's version and later. */
export const firstPartyRange = (): string => `^${cliVersion()}`

/** The `package.json` of a new project. */
export function packageJsonFor(options: {
  name: string
  appName: string
  typescript: boolean
  plugins?: readonly string[]
}): string {
  const range = firstPartyRange()
  const scripts: Record<string, string> = { dev: 'wear dev', sync: 'wear sync', test: 'wear test' }
  const devDependencies: Record<string, string> = { '@wearjs/cli': range, '@wearjs/testing': range }
  if (options.typescript) {
    scripts.typecheck = 'tsc --noEmit'
    devDependencies.typescript = TYPESCRIPT_RANGE
  }
  return `${JSON.stringify(
    {
      name: options.name,
      version: '0.1.0',
      private: true,
      description: options.appName,
      scripts,
      dependencies: Object.fromEntries(
        [...PROJECT_DEPENDENCIES, ...(options.plugins ?? [])].map(name => [name, range]),
      ),
      devDependencies,
    },
    null,
    2,
  )}\n`
}

/**
 * Create wear.config.json and a starter Glance app (`app.js`, or `app.ts` with
 * `typescript`) with its scenario (`app.scenario.js` or `.ts`), and a widgets
 * file when the widgets capability is chosen. Files that
 * exist are never overwritten, and an app that already has the other entry
 * is given neither a second one nor a scenario.
 */
export function initProject(options: InitOptions): InitResult {
  const { projectDir } = options
  const configPath = path.join(projectDir, CONFIG_FILE)
  if (fs.existsSync(configPath)) {
    throw new Error(`${CONFIG_FILE} already exists in ${projectDir}`)
  }

  // A new project has no platform yet, so it is one without watchOS.
  const config = validateConfig(
    {
      $schema: CONFIG_SCHEMA_PATH,
      appId: options.appId,
      appName: options.appName,
      appDir: options.appDir ?? 'app',
      ...(options.capabilities && Object.keys(options.capabilities).length > 0
        ? { capabilities: options.capabilities }
        : {}),
    },
    { watchos: false },
  )
  const files: string[] = []
  const notes: string[] = []
  const write = (file: string, content: string): void => {
    writeFileEnsuring(path.join(projectDir, file), content)
    files.push(file)
  }
  writeConfig(projectDir, config)
  files.push(CONFIG_FILE)

  const typescript = Boolean(options.typescript)
  const entryName = typescript ? 'app.ts' : 'app.js'
  const hasEntry = ['app.js', 'app.ts'].some(name =>
    fs.existsSync(path.join(projectDir, config.appDir, name)),
  )
  if (!hasEntry) {
    write(path.join(config.appDir, entryName), typescript ? starterAppTs : starterAppJs)
    const scenarioName = typescript ? 'app.scenario.ts' : 'app.scenario.js'
    if (!fs.existsSync(path.join(projectDir, config.appDir, scenarioName))) {
      write(path.join(config.appDir, scenarioName), starterScenario)
    }
  }

  const hasWidgets = WIDGET_FILES.some(name =>
    fs.existsSync(path.join(projectDir, config.appDir, name)),
  )
  if (options.capabilities?.widgets && !hasWidgets) {
    write(path.join(config.appDir, typescript ? 'widgets.ts' : 'widgets.js'), starterWidgets)
  }

  if (typescript && !fs.existsSync(path.join(projectDir, 'tsconfig.json'))) {
    write('tsconfig.json', tsconfigFor(config.appDir))
  }

  if (options.packageJson) {
    if (fs.existsSync(path.join(projectDir, 'package.json'))) {
      notes.push(
        typescript
          ? 'package.json exists and was not changed. Add typescript and @wearjs/testing to devDependencies, and "typecheck": "tsc --noEmit" and "test": "wear test" to scripts.'
          : 'package.json exists and was not changed. Add @wearjs/testing to devDependencies and "test": "wear test" to scripts.',
      )
    } else {
      write(
        'package.json',
        packageJsonFor({
          name: options.packageName ?? packageNameFrom(config.appName),
          appName: config.appName,
          typescript,
          plugins: options.plugins,
        }),
      )
    }
  }

  return { configPath, config, files, notes }
}
