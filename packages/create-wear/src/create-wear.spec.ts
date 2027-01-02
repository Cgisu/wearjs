import { spawnSync } from 'child_process'
import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'
import { PassThrough } from 'stream'
import { buildSync } from 'esbuild'
import * as ts from 'typescript'
import { DESCRIPTION, addPlatform, cliVersion, resolveAppEntry, validateConfig } from '@wearjs/cli'
import { Screen } from '../../cli/test/screen'
import { typecheckProject } from '../../cli/test/typecheck'
import {
  DEFAULT_PLUGINS,
  FLAGS,
  PLUGIN_NAMES,
  USAGE,
  appIdFrom,
  appNameFrom,
  createProject,
  main,
  nextLines,
  packageManagerFrom,
  parseArguments,
  pluginPlan,
} from './index'
import type { CreateDeps, Io } from './index'

const REPO = path.resolve(__dirname, '../../..')
const SLOW = 90_000

const scratch: string[] = []
const makeDir = (): string => {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'create-wear-')))
  scratch.push(dir)
  return dir
}
afterAll(() => {
  for (const dir of scratch) {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

const readJson = (file: string): any => JSON.parse(fs.readFileSync(file, 'utf8'))

/** The `@wearjs` packages a file imports. */
const importsOf = (file: string): string[] => {
  const source = ts.createSourceFile(
    file,
    fs.readFileSync(file, 'utf8'),
    ts.ScriptTarget.Latest,
    true,
  )
  const found = new Set<string>()
  source.forEachChild(node => {
    if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
      const name = node.moduleSpecifier.text.split('/').slice(0, 2).join('/')
      if (name.startsWith('@wearjs/')) {
        found.add(name)
      }
    }
  })
  return [...found].sort()
}

describe('the command line', () => {
  const none = {
    appName: undefined,
    appId: undefined,
    javascript: undefined,
    platforms: undefined,
    plugins: undefined,
    install: undefined,
    yes: undefined,
  }

  it('takes one directory and the flags', () => {
    expect(parseArguments(['my-app'])).toEqual({
      kind: 'create',
      options: { directory: 'my-app', ...none },
    })
    expect(
      parseArguments([
        '--app-name',
        'Run Tracker',
        'my-app',
        '--app-id',
        'com.acme.run',
        '--javascript',
      ]),
    ).toEqual({
      kind: 'create',
      options: {
        ...none,
        directory: 'my-app',
        appName: 'Run Tracker',
        appId: 'com.acme.run',
        javascript: true,
      },
    })
    expect(
      parseArguments([
        'tempo',
        '--name',
        'Tempo',
        '--id',
        'com.acme.tempo',
        '--platforms',
        'wearos',
        '--plugins',
        'health, speech,health',
        '--no-install',
        '-y',
      ]),
    ).toEqual({
      kind: 'create',
      options: {
        ...none,
        directory: 'tempo',
        appName: 'Tempo',
        appId: 'com.acme.tempo',
        platforms: ['wearos'],
        plugins: ['health', 'speech'],
        install: false,
        yes: true,
      },
    })
    expect(parseArguments(['a', '--platforms', 'none', '--plugins', 'none', '--install'])).toEqual({
      kind: 'create',
      options: { ...none, directory: 'a', platforms: [], plugins: [], install: true },
    })
    expect(parseArguments(['a', '--no-banner', '--no-color'])).toEqual({
      kind: 'create',
      options: { ...none, directory: 'a' },
    })
    expect(parseArguments(['--help'])).toEqual({ kind: 'help' })
    expect(parseArguments(['-h', 'x'])).toEqual({ kind: 'help' })
  })

  it('lists exactly the flags it accepts', () => {
    for (const flag of FLAGS) {
      expect(USAGE).toContain(flag)
    }
    expect(USAGE.match(/--[a-z-]+/g)!.sort()).toEqual([...FLAGS].sort())
  })

  it('requires the directory, unless the questions can ask for it', () => {
    expect(() => parseArguments([])).toThrow(
      /The directory argument is required.*Usage: create-wear/s,
    )
    expect(() => parseArguments(['--javascript'])).toThrow(/directory argument is required/)
    expect(parseArguments([], { interactive: true })).toEqual({
      kind: 'create',
      options: { ...none, directory: undefined },
    })
    expect(() => parseArguments(['--yes'], { interactive: true })).toThrow(
      /directory argument is required/,
    )
  })

  it('refuses a second directory, an unknown flag and an empty value', () => {
    expect(() => parseArguments(['a', 'b'])).toThrow(/Expected one directory, got 2: a b/)
    expect(() => parseArguments(['a', '--typescript'])).toThrow(/Unknown option '--typescript'/)
    expect(() => parseArguments(['a', '--app-id'])).toThrow(/--app-id/)
    expect(() => parseArguments(['a', '--app-name', ' '])).toThrow(/--app-name needs a value/)
    expect(() => parseArguments(['a', '--name', ''])).toThrow(/--name needs a value/)
  })

  it('refuses unknown watches and plugins, and flags that contradict each other', () => {
    expect(() => parseArguments(['a', '--platforms', 'tizen'])).toThrow(
      'Unknown platform "tizen" in --platforms. Use watchos, wearos, or none.',
    )
    expect(() => parseArguments(['a', '--plugins', 'health,camera'])).toThrow(
      `Unknown plugin "camera" in --plugins. Use ${PLUGIN_NAMES.join(', ')}, or none.`,
    )
    expect(() => parseArguments(['a', '--plugins', ','])).toThrow(/--plugins needs a value/)
    expect(() => parseArguments(['a', '--install', '--no-install'])).toThrow(
      /--install and --no-install contradict each other/,
    )
    expect(() => parseArguments(['a', '--name', 'A', '--app-name', 'B'])).toThrow(
      /--name and --app-name give two values/,
    )
    expect(parseArguments(['a', '--id', 'com.a.b', '--app-id', 'com.a.b'])).toMatchObject({
      options: { appId: 'com.a.b' },
    })
  })

  it('names the plugins of the built-in table, haptics and storage by default', () => {
    expect(PLUGIN_NAMES).toEqual([
      'haptics',
      'storage',
      'health',
      'secure-storage',
      'phone-link',
      'notifications',
      'sessions',
      'motion',
      'location',
      'buttons',
      'speech',
      'sign-in',
      'attestation',
      'widgets',
    ])
    expect(DEFAULT_PLUGINS).toEqual(['haptics', 'storage'])
  })
})

describe('the plugins', () => {
  it('become dependencies and turn their capability on', () => {
    expect(pluginPlan(['haptics', 'storage'])).toEqual({
      packages: ['@wearjs/plugin-haptics', '@wearjs/plugin-storage'],
      capabilities: {},
      deferred: [],
    })
    expect(pluginPlan(['speech', 'phone-link'])).toEqual({
      packages: ['@wearjs/plugin-phone-link', '@wearjs/plugin-speech'],
      capabilities: { haptics: false, storage: false, phoneLink: true, speech: true },
      deferred: [],
    })
  })

  it('leave a capability off that needs texts only the developer can write', () => {
    const plan = pluginPlan(['health', 'motion', 'location', 'sessions'])
    expect(plan.capabilities).toEqual({ haptics: false, storage: false })
    expect(plan.deferred.map(plugin => [plugin.name, plugin.capability])).toEqual([
      ['health', 'health'],
      ['sessions', 'sessions'],
      ['motion', 'motion'],
      ['location', 'location'],
    ])
    expect(plan.deferred[0].keys).toEqual([
      'watchos.healthShareUsageDescription',
      'watchos.healthUpdateUsageDescription',
    ])
  })

  it('turn a capability on when the keys it lacks are all under watchos and the project has no watchOS', () => {
    const wearos = pluginPlan(['health', 'motion', 'location', 'sessions'], ['wearos'])
    expect(wearos.capabilities).toEqual({
      haptics: false,
      storage: false,
      health: true,
      motion: true,
      location: true,
    })
    // sessions also needs a text of the Wear OS project, which stays required.
    expect(wearos.deferred.map(plugin => [plugin.name, plugin.keys])).toEqual([
      ['sessions', ['wearos.sessionDescription']],
    ])
    for (const platforms of [['watchos'], ['watchos', 'wearos'], [], undefined] as const) {
      const plan = pluginPlan(['health', 'motion', 'location', 'sessions'], platforms)
      expect(plan.capabilities).toEqual({ haptics: false, storage: false })
      expect(plan.deferred.map(plugin => plugin.name)).toEqual([
        'health',
        'sessions',
        'motion',
        'location',
      ])
    }
  })

  it('write a configuration that validates for every plugin', () => {
    for (const name of PLUGIN_NAMES) {
      const plan = pluginPlan([name])
      expect(() =>
        validateConfig({
          appId: 'com.example.app',
          appName: 'App',
          appDir: 'app',
          capabilities: plan.capabilities,
        }),
      ).not.toThrow()
    }
  })
})

describe('names derived from the directory', () => {
  it('makes an app name, an id and a valid config from it', () => {
    expect(appNameFrom('my-watch_app')).toBe('My Watch App')
    expect(appNameFrom('---')).toBe('Watch App')
    expect(appIdFrom('my-watch_app')).toBe('com.example.mywatchapp')
    expect(appIdFrom('2fast')).toBe('com.example.app2fast')
    expect(appIdFrom('---')).toBe('com.example.app')
    for (const name of ['my-watch_app', '2fast', '---', 'Ünïcode', 'a']) {
      expect(() =>
        validateConfig({ appId: appIdFrom(name), appName: appNameFrom(name), appDir: 'app' }),
      ).not.toThrow()
    }
  })
})

describe('creating a project', () => {
  it('writes a complete TypeScript project', () => {
    const cwd = makeDir()
    const result = createProject({ directory: 'my-app', cwd })
    const dir = path.join(cwd, 'my-app')
    expect(result).toMatchObject({
      projectDir: dir,
      appName: 'My App',
      appId: 'com.example.myapp',
      packageName: 'my-app',
      typescript: true,
    })
    expect(result.files.sort()).toEqual(
      [
        '.gitignore',
        'README.md',
        'app/app.ts',
        'app/app.scenario.ts',
        'package.json',
        'tsconfig.json',
        'wear.config.json',
      ].sort(),
    )
    expect(fs.readdirSync(dir).sort()).toEqual(
      [
        '.gitignore',
        'README.md',
        'app',
        'package.json',
        'tsconfig.json',
        'wear.config.json',
      ].sort(),
    )
    expect(readJson(path.join(dir, 'wear.config.json'))).toMatchObject({
      appId: 'com.example.myapp',
      appName: 'My App',
      appDir: 'app',
    })
    const manifest = readJson(path.join(dir, 'package.json'))
    expect(manifest).toMatchObject({ name: 'my-app', private: true })
    expect(manifest.scripts).toEqual({
      dev: 'wear dev',
      sync: 'wear sync',
      test: 'wear test',
      typecheck: 'tsc --noEmit',
    })
    expect(Object.keys(manifest.devDependencies).sort()).toEqual([
      '@wearjs/cli',
      '@wearjs/testing',
      'typescript',
    ])
    expect(fs.readFileSync(path.join(dir, '.gitignore'), 'utf8')).toBe(
      'node_modules/\n/.wear/\n.DS_Store\n*.log\n',
    )
    const readme = fs.readFileSync(path.join(dir, 'README.md'), 'utf8')
    expect(readme).toContain('# My App')
    expect(readme).toContain('npm run typecheck')
    expect(readme).toContain('npm test')
    expect(readme).toContain('`app/app.scenario.ts` is a scenario of the app')
    expect(resolveAppEntry(dir)).toBe(path.join(dir, 'app/app.ts'))
  })

  it('writes a JavaScript project with --javascript: no TypeScript anywhere', () => {
    const cwd = makeDir()
    const result = createProject({
      directory: 'plain',
      cwd,
      javascript: true,
      appName: 'Plain Watch',
      appId: 'com.acme.plain',
    })
    const dir = path.join(cwd, 'plain')
    expect(result.typescript).toBe(false)
    expect(result.files.sort()).toEqual(
      [
        '.gitignore',
        'README.md',
        'app/app.js',
        'app/app.scenario.js',
        'package.json',
        'wear.config.json',
      ].sort(),
    )
    const manifest = readJson(path.join(dir, 'package.json'))
    expect(manifest.scripts).toEqual({ dev: 'wear dev', sync: 'wear sync', test: 'wear test' })
    expect(fs.readFileSync(path.join(dir, 'README.md'), 'utf8')).toContain(
      '`app/app.scenario.js` is a scenario of the app',
    )
    expect(JSON.stringify(manifest)).not.toContain('typescript')
    expect(fs.existsSync(path.join(dir, 'tsconfig.json'))).toBe(false)
    expect(fs.readFileSync(path.join(dir, 'README.md'), 'utf8')).not.toContain('typecheck')
    expect(readJson(path.join(dir, 'wear.config.json'))).toMatchObject({
      appId: 'com.acme.plain',
      appName: 'Plain Watch',
    })
  })

  it('lists exactly the packages the starter imports, the peers of @wearjs/ui, and wearx', () => {
    const cwd = makeDir()
    createProject({ directory: 'deps', cwd })
    const dir = path.join(cwd, 'deps')
    const manifest = readJson(path.join(dir, 'package.json'))
    const ui = readJson(path.join(REPO, 'packages/ui/package.json'))
    // wearx, the state management, is there for the app's first store.
    const wanted = [
      ...new Set([
        ...importsOf(path.join(dir, 'app/app.ts')),
        ...Object.keys(ui.peerDependencies),
        '@wearjs/wearx',
      ]),
    ]
    expect(Object.keys(manifest.dependencies).sort()).toEqual(wanted.sort())
    for (const name of [...Object.keys(manifest.dependencies), '@wearjs/cli']) {
      const own = readJson(
        path.join(REPO, 'packages', name.replace('@wearjs/', ''), 'package.json'),
      )
      expect({
        name,
        range: { ...manifest.dependencies, ...manifest.devDependencies }[name],
      }).toEqual({
        name,
        range: `^${own.version}`,
      })
    }
  })

  it('accepts a directory that exists and is empty, and the current directory', () => {
    const cwd = makeDir()
    fs.mkdirSync(path.join(cwd, 'empty'))
    expect(createProject({ directory: 'empty', cwd }).files).toContain('package.json')
    const here = makeDir()
    const result = createProject({ directory: '.', cwd: here })
    expect(result.packageName).toBe(packageNameOf(here))
    expect(fs.existsSync(path.join(here, 'wear.config.json'))).toBe(true)
  })

  it('creates nested directories', () => {
    const cwd = makeDir()
    createProject({ directory: 'apps/watch', cwd })
    expect(fs.existsSync(path.join(cwd, 'apps/watch/wear.config.json'))).toBe(true)
  })

  it('refuses a directory that is not empty and leaves it as it was', () => {
    const cwd = makeDir()
    fs.mkdirSync(path.join(cwd, 'full'))
    fs.writeFileSync(path.join(cwd, 'full/keep.txt'), 'mine')
    expect(() => createProject({ directory: 'full', cwd })).toThrow(
      'The directory "full" is not empty. Choose a new or empty directory.',
    )
    expect(fs.readdirSync(path.join(cwd, 'full'))).toEqual(['keep.txt'])
  })

  it('refuses a path that is a file', () => {
    const cwd = makeDir()
    fs.writeFileSync(path.join(cwd, 'file'), '')
    expect(() => createProject({ directory: 'file', cwd })).toThrow(/is not a directory/)
  })

  it('refuses an invalid app id before it creates anything', () => {
    const cwd = makeDir()
    expect(() => createProject({ directory: 'bad', cwd, appId: 'nope' })).toThrow(/reverse-DNS/)
    expect(fs.readdirSync(cwd)).toEqual([])
  })

  it('writes the chosen plugins into package.json and wear.config.json', () => {
    const cwd = makeDir()
    const result = createProject({ directory: 'p', cwd, plugins: ['health', 'speech'] })
    const dir = path.join(cwd, 'p')
    expect(Object.keys(readJson(path.join(dir, 'package.json')).dependencies).sort()).toEqual(
      [
        '@wearjs/core',
        '@wearjs/plugin-health',
        '@wearjs/plugin-speech',
        '@wearjs/ui',
        '@wearjs/wearx',
      ].sort(),
    )
    expect(readJson(path.join(dir, 'wear.config.json')).capabilities).toEqual({
      haptics: false,
      storage: false,
      speech: true,
    })
    expect(result.deferred.map(plugin => plugin.name)).toEqual(['health'])
  })

  it.each([
    [['wearos'], { health: true }, []],
    [['watchos'], {}, ['health']],
    [['watchos', 'wearos'], {}, ['health']],
    [[], {}, ['health']],
  ] as const)(
    'with the watches %j, health is on: %j, and stays off: %j',
    (platforms, on, deferred) => {
      const cwd = makeDir()
      const result = createProject({
        directory: 'p',
        cwd,
        platforms: [...platforms],
        plugins: ['health'],
      })
      expect(result.deferred.map(plugin => plugin.name)).toEqual(deferred)
      const capabilities = readJson(path.join(cwd, 'p', 'wear.config.json')).capabilities
      expect(capabilities).toEqual({ haptics: false, storage: false, ...on })
    },
  )

  it('names the commands to run next, for each package manager', () => {
    const cwd = makeDir()
    const project = { directory: 'my app', projectDir: path.join(cwd, 'my app') }
    expect(
      nextLines(project, { platforms: ['watchos', 'wearos'], installed: true }, 'pnpm', cwd),
    ).toEqual([
      { command: 'cd "my app"', note: '' },
      { command: 'pnpm dev', note: 'preview and inspector in the browser' },
      { command: 'pnpm wear run watchos', note: 'simulator or your Apple Watch' },
      { command: 'pnpm wear run wearos', note: 'emulator or your watch' },
      { command: 'pnpm wear doctor', note: 'check the toolchains' },
    ])
    expect(
      nextLines(
        { directory: '.', projectDir: cwd },
        { platforms: [], installed: false },
        'npm',
        cwd,
      ).map(line => line.command),
    ).toEqual(['npm install', 'npm run dev', 'npx wear add watchos', 'npx wear doctor'])
    expect(
      nextLines(
        { directory: '.', projectDir: cwd },
        { platforms: [], installed: false, pending: ['watchos', 'wearos'] },
        'yarn',
        cwd,
      ),
    ).toEqual([
      { command: 'yarn install', note: 'install the dependencies' },
      { command: 'yarn wear add watchos', note: 'the Apple Watch project, after the install' },
      { command: 'yarn wear add wearos', note: 'the Wear OS project, after the install' },
      { command: 'yarn dev', note: 'preview and inspector in the browser' },
      { command: 'yarn wear doctor', note: 'check the toolchains' },
    ])
    expect(packageManagerFrom('pnpm/10.12.4 npm/? node/v22.22.0 darwin arm64')).toBe('pnpm')
    expect(packageManagerFrom('yarn/4.5.0 npm/? node/v22.0.0')).toBe('yarn')
    expect(packageManagerFrom('bun/1.2.0')).toBe('bun')
    expect(packageManagerFrom('npm/10.9.0 node/v22.0.0')).toBe('npm')
    expect(packageManagerFrom(undefined)).toBe('npm')
  })

  it(
    'creates a TypeScript starter that type-checks against the workspace packages',
    () => {
      const cwd = makeDir()
      createProject({ directory: 'checked', cwd })
      expect(typecheckProject(path.join(cwd, 'checked'))).toEqual([])
    },
    SLOW,
  )
})

const packageNameOf = (dir: string): string =>
  path
    .basename(dir)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')

/** Steps that record what they were asked to do instead of installing or generating. */
const fakeDeps = (over: Partial<CreateDeps> = {}) => {
  const calls: string[] = []
  const deps: Partial<CreateDeps> = {
    packageManager: 'npm',
    run: async (command, args, cwd) => {
      calls.push(`${command} ${args.join(' ')} in ${path.basename(cwd)}`)
      return { code: 0, output: '' }
    },
    addPlatform: (projectDir, name) => {
      calls.push(`add ${name}`)
      fs.mkdirSync(path.join(projectDir, 'platforms', name), { recursive: true })
    },
    checker: () => true,
    onInterrupt: () => () => {},
    ...over,
  }
  return { calls, deps }
}

describe('main without a terminal', () => {
  const run = async (args: string[], cwd: string, over: Partial<CreateDeps> = {}) => {
    const out: string[] = []
    const err: string[] = []
    const fake = fakeDeps(over)
    const code = await main(
      args,
      { out: l => out.push(l), err: l => err.push(l), cwd },
      { deps: fake.deps },
    )
    return { code, out, err, calls: fake.calls }
  }
  const version = cliVersion()

  it('takes the defaults: TypeScript, every watch, haptics and storage, and the install', async () => {
    const cwd = makeDir()
    const { code, out, err, calls } = await run(['my-app', '--app-name', 'Run'], cwd)
    expect({ code, err }).toEqual({ code: 0, err: [] })
    expect(out).toEqual([
      `wear.js ${version}`,
      'create  my-app (TypeScript; watchos, wearos; haptics, storage)',
      'ok      project files (7)',
      'ok      dependencies (npm install)',
      'ok      platforms/watchos',
      'ok      platforms/wearos',
      'done    cd my-app && npm run dev',
    ])
    expect(calls).toEqual(['npm install in my-app', 'add watchos', 'add wearos'])
    const manifest = readJson(path.join(cwd, 'my-app/package.json'))
    expect(Object.keys(manifest.dependencies)).toContain('@wearjs/plugin-haptics')
    expect(readJson(path.join(cwd, 'my-app/wear.config.json')).appName).toBe('Run')
  })

  it('answers every question from the flags and reports the toolchains and the plugins', async () => {
    const cwd = makeDir()
    const { code, out, calls } = await run(
      ['tempo', '--yes', '--plugins', 'health,speech', '--platforms', 'watchos,wearos'],
      cwd,
      { packageManager: 'pnpm', checker: command => command !== 'adb' },
    )
    expect(code).toBe(0)
    expect(out).toEqual([
      `wear.js ${version}`,
      'create  tempo (TypeScript; watchos, wearos; health, speech)',
      'ok      project files (7)',
      'ok      dependencies (pnpm install)',
      'ok      platforms/watchos',
      'ok      platforms/wearos',
      'warn    health stays off: wear.config.json needs watchos.healthShareUsageDescription, watchos.healthUpdateUsageDescription',
      '        set them and "capabilities.health": true; wear doctor reports the plugin until then',
      'warn    Wear OS builds need adb (run: wear doctor)',
      'done    cd tempo && pnpm dev',
    ])
    expect(calls).toEqual(['pnpm install in tempo', 'add watchos', 'add wearos'])
  })

  it('turns on a plugin whose texts are all for watchOS when the project has Wear OS only', async () => {
    const cwd = makeDir()
    const { code, out, calls } = await run(
      ['wearonly', '--yes', '--plugins', 'haptics,health', '--platforms', 'wearos'],
      cwd,
    )
    expect(code).toBe(0)
    expect(out.filter(line => line.startsWith('warn'))).toEqual([])
    expect(calls).toEqual(['npm install in wearonly', 'add wearos'])
    expect(readJson(path.join(cwd, 'wearonly/wear.config.json')).capabilities).toEqual({
      storage: false,
      health: true,
    })
  })

  it('names the keys of every plugin that needs texts, and that wear doctor reports it', async () => {
    const cwd = makeDir()
    const { code, out } = await run(
      ['texts', '--plugins', 'health,motion,location,sessions', '--platforms', 'none'],
      cwd,
    )
    expect(code).toBe(0)
    expect(out.filter(line => !/^(wear\.js|create|ok|done) /.test(line))).toEqual([
      'warn    health stays off: wear.config.json needs watchos.healthShareUsageDescription, watchos.healthUpdateUsageDescription',
      '        set them and "capabilities.health": true; wear doctor reports the plugin until then',
      'warn    sessions stays off: wear.config.json needs watchos.sessionType, wearos.sessionDescription',
      '        set them and "capabilities.sessions": true; wear doctor reports the plugin until then',
      'warn    motion stays off: wear.config.json needs watchos.motionUsageDescription',
      '        set them and "capabilities.motion": true; wear doctor reports the plugin until then',
      'warn    location stays off: wear.config.json needs watchos.locationUsageDescription',
      '        set them and "capabilities.location": true; wear doctor reports the plugin until then',
    ])
    const config = readJson(path.join(cwd, 'texts/wear.config.json'))
    expect(config.capabilities).toEqual({ haptics: false, storage: false })
    expect(Object.keys(readJson(path.join(cwd, 'texts/package.json')).dependencies)).toEqual(
      expect.arrayContaining([
        '@wearjs/plugin-health',
        '@wearjs/plugin-motion',
        '@wearjs/plugin-location',
        '@wearjs/plugin-sessions',
      ]),
    )
  })

  it('installs nothing and generates no watch project when told so', async () => {
    const cwd = makeDir()
    const { code, out, calls } = await run(
      ['plain', '--javascript', '--platforms', 'none', '--plugins', 'none', '--no-install'],
      cwd,
    )
    expect(code).toBe(0)
    expect(out).toEqual([
      `wear.js ${version}`,
      'create  plain (JavaScript; no watches; no plugins)',
      'ok      project files (6)',
      'done    cd plain && npm install && npm run dev',
    ])
    expect(calls).toEqual([])
    expect(readJson(path.join(cwd, 'plain/wear.config.json')).capabilities).toEqual({
      haptics: false,
      storage: false,
    })
  })

  it('reports a failed install and a failed project, and exits 1', async () => {
    const cwd = makeDir()
    const { code, out } = await run(['bad', '--platforms', 'wearos', '--plugins', 'none'], cwd, {
      run: async () => ({ code: 1, output: 'npm error 404 Not Found\nnpm error @wearjs/core\n' }),
      addPlatform: () => {
        throw new Error('Unknown platform "wearos".')
      },
    })
    expect(code).toBe(1)
    expect(out).toEqual([
      `wear.js ${version}`,
      'create  bad (TypeScript; wearos; no plugins)',
      'ok      project files (7)',
      'error   dependencies: npm install failed (exit 1)',
      '        npm error 404 Not Found',
      '        npm error @wearjs/core',
      'error   platforms/wearos: Unknown platform "wearos".',
      'failed  2 steps failed',
    ])
  })

  // The watch projects read the plugins' native code from node_modules, so
  // without the install the flow leaves them to `wear add`. The steps are the
  // real ones: a call of the CLI's addPlatform would stop on the project.
  it('leaves the watch projects of a project with plugins to wear add after the install', async () => {
    const cwd = makeDir()
    const out: string[] = []
    const err: string[] = []
    const code = await main(
      ['my-app', '--yes', '--no-install'],
      { out: l => out.push(l), err: l => err.push(l), cwd },
      {
        deps: {
          run: async () => {
            throw new Error('no install in this test')
          },
          checker: () => true,
        },
      },
    )
    expect({ code, err }).toEqual({ code: 0, err: [] })
    expect(out).toEqual([
      `wear.js ${version}`,
      'create  my-app (TypeScript; watchos, wearos; haptics, storage)',
      'ok      project files (7)',
      'done    cd my-app && npm install && npx wear add watchos && npx wear add wearos && npm run dev',
    ])
    const projectDir = path.join(cwd, 'my-app')
    expect(fs.existsSync(path.join(projectDir, 'platforms'))).toBe(false)
    expect(() => addPlatform(projectDir, 'watchos')).toThrow(
      /dependencies are not installed in a node_modules folder/,
    )
  })

  it('stops on Ctrl+C during the install and says what was written', async () => {
    const cwd = makeDir()
    let interrupt: (() => void) | undefined
    const { code, out, calls } = await run(['halt'], cwd, {
      onInterrupt: handler => {
        interrupt = handler
        return () => {
          interrupt = undefined
        }
      },
      run: async () => {
        interrupt?.()
        return { code: 130, output: '' }
      },
    })
    expect(code).toBe(130)
    expect(out.slice(-1)).toEqual([
      'stopped already written in halt: wear.config.json, app/app.ts, app/app.scenario.ts, tsconfig.json, package.json, .gitignore, README.md, node_modules/',
    ])
    expect(calls).toEqual([])
    expect(interrupt).toBeUndefined()
  })

  it('prints the usage for --help and creates nothing', async () => {
    const cwd = makeDir()
    const { code, out } = await run(['--help'], cwd)
    expect(code).toBe(0)
    expect(out.join('\n')).toBe(USAGE)
    expect(fs.readdirSync(cwd)).toEqual([])
  })

  it('reports a refusal on the error stream with exit code 1, before the banner', async () => {
    const cwd = makeDir()
    const missing = await run([], cwd)
    expect(missing.code).toBe(1)
    expect(missing.out).toEqual([])
    expect(missing.err[0]).toMatch(/^create-wear: The directory argument is required/)
    fs.mkdirSync(path.join(cwd, 'full'))
    fs.writeFileSync(path.join(cwd, 'full/x'), '')
    const full = await run(['full', '--yes'], cwd)
    expect(full).toMatchObject({ code: 1, out: [], calls: [] })
    expect(full.err[0]).toBe(
      'create-wear: The directory "full" is not empty. Choose a new or empty directory.',
    )
    const id = await run(['fresh', '--id', 'nope'], cwd)
    expect(id).toMatchObject({ code: 1, out: [] })
    expect(id.err[0]).toMatch(/reverse-DNS/)
    expect(fs.existsSync(path.join(cwd, 'fresh'))).toBe(false)
  })

  it('asks nothing in CI even when the output is a terminal', async () => {
    const cwd = makeDir()
    const input = Object.assign(new PassThrough(), { isTTY: true })
    const out: string[] = []
    const fake = fakeDeps()
    const code = await main(
      ['ci-app'],
      {
        out: l => out.push(l),
        err: () => {},
        cwd,
        input,
        terminal: { isTTY: true, columns: 80, env: { CI: 'true', LANG: 'en_US.UTF-8' } },
      },
      { deps: fake.deps },
    )
    expect(code).toBe(0)
    expect(out[0]).toBe(`wear.js ${version}`)
    expect(out[out.length - 1]).toBe('done    cd ci-app && npm run dev')
  })
})

describe('main in a terminal', () => {
  const DOWN = '\x1b[B'
  const ENTER = '\r'

  /** A terminal with scripted keys; `out` and `write` land on one screen. */
  const terminal = (env: Record<string, string> = {}) => {
    const screen = new Screen()
    const input = Object.assign(new PassThrough(), {
      isTTY: true,
      setRawMode: () => {},
    })
    const io: Io = {
      out: line => screen.write(`${line}\n`),
      err: line => screen.write(`${line}\n`),
      write: screen.write,
      input,
      terminal: {
        isTTY: true,
        columns: 80,
        env: { LANG: 'en_US.UTF-8', WEAR_NO_BANNER: '1', ...env },
      },
    }
    return { screen, input, io }
  }
  const banner = [`wear.js  ${cliVersion()}`, DESCRIPTION, '']
  const row = (command: string, note: string): string => `   ${command.padEnd(24)}${note}`

  it('asks the questions, creates the project and names the next commands', async () => {
    const cwd = makeDir()
    const t = terminal()
    const fake = fakeDeps({ packageManager: 'pnpm', checker: command => command !== 'adb' })
    // Folder, name, id, language, watches; then health and speech in the plugins; install.
    t.input.write(`tempo${ENTER}${ENTER}${ENTER}${ENTER}${ENTER}`)
    t.input.write(`${DOWN}${DOWN} ${DOWN.repeat(8)} ${ENTER}${ENTER}`)
    const code = await main([], { ...t.io, cwd }, { deps: fake.deps })
    expect(code).toBe(0)
    expect(t.screen.text()).toEqual([
      ...banner,
      '◇  Folder',
      '│  tempo',
      '◇  App name',
      '│  Tempo',
      '◇  App id',
      '│  com.example.tempo',
      '◇  Language',
      '│  TypeScript',
      '◇  Watches',
      '│  Apple Watch, Wear OS',
      '◇  Plugins',
      '│  haptics, storage, health, speech',
      '◇  Install dependencies with pnpm?',
      '│  Yes',
      '│',
      '●  Creating tempo',
      '│  ✔ Project files        7 files',
      '│  ✔ Dependencies         pnpm install',
      '│  ✔ Apple Watch project  platforms/watchos',
      '│  ✔ Wear OS project      platforms/wearos',
      '│  ▲ health stays off: wear.config.json needs its texts',
      '│    watchos.healthShareUsageDescription',
      '│    watchos.healthUpdateUsageDescription',
      '│    Set them and "capabilities.health": true; wear doctor reports the plugin until then.',
      '│  ▲ Wear OS builds need adb',
      '│    wear doctor lists the steps.',
      '└  Ready',
      '',
      '   Next',
      '   cd tempo',
      row('pnpm dev', 'preview and inspector in the browser'),
      row('pnpm wear run watchos', 'simulator or your Apple Watch'),
      row('pnpm wear run wearos', 'emulator or your watch'),
      row('pnpm wear doctor', 'check the toolchains'),
    ])
    expect(fake.calls).toEqual(['pnpm install in tempo', 'add watchos', 'add wearos'])
    expect(Object.keys(readJson(path.join(cwd, 'tempo/package.json')).dependencies)).toEqual([
      '@wearjs/core',
      '@wearjs/ui',
      '@wearjs/wearx',
      '@wearjs/plugin-haptics',
      '@wearjs/plugin-storage',
      '@wearjs/plugin-health',
      '@wearjs/plugin-speech',
    ])
  })

  it('names the install and then wear add for each watch when nothing was installed', async () => {
    const cwd = makeDir()
    const t = terminal()
    const fake = fakeDeps()
    const code = await main(
      ['tempo', '--yes', '--no-install'],
      { ...t.io, cwd },
      { deps: fake.deps },
    )
    expect(code).toBe(0)
    const next = (command: string, note: string): string => `   ${command.padEnd(23)}${note}`
    expect(t.screen.text()).toEqual([
      ...banner,
      '●  Creating tempo',
      '│  ✔ Project files        7 files',
      '└  Ready',
      '',
      '   Next',
      '   cd tempo',
      next('npm install', 'install the dependencies'),
      next('npx wear add watchos', 'the Apple Watch project, after the install'),
      next('npx wear add wearos', 'the Wear OS project, after the install'),
      next('npm run dev', 'preview and inspector in the browser'),
      next('npx wear doctor', 'check the toolchains'),
    ])
    expect(fake.calls).toEqual([])
  })

  it('asks only what the flags leave open', async () => {
    const cwd = makeDir()
    const t = terminal()
    const fake = fakeDeps()
    t.input.write(`${ENTER}${ENTER}`)
    const code = await main(
      ['solo', '--name', 'Solo', '--id', 'com.acme.solo', '--javascript', '--plugins', 'none'],
      { ...t.io, cwd },
      { deps: fake.deps },
    )
    expect(code).toBe(0)
    expect(t.screen.text().slice(3, 9)).toEqual([
      '◇  Watches',
      '│  Apple Watch, Wear OS',
      '◇  Install dependencies with npm?',
      '│  Yes',
      '│',
      '●  Creating solo',
    ])
  })

  it('asks for the folder again when it is not empty', async () => {
    const cwd = makeDir()
    fs.mkdirSync(path.join(cwd, 'taken'))
    fs.writeFileSync(path.join(cwd, 'taken/x'), '')
    const t = terminal()
    t.input.write(`taken${ENTER}`)
    const done = main([], { ...t.io, cwd }, { deps: fakeDeps().deps })
    await new Promise(resolve => setImmediate(resolve))
    expect(t.screen.text().slice(3)).toEqual([
      '◆  Folder',
      '│  taken',
      '│  ▲ The directory "taken" is not empty. Choose a new or empty directory.',
    ])
    t.input.write('\x7f'.repeat(5))
    t.input.write(`fresh${ENTER}\x03`)
    expect(await done).toBe(130)
    expect(fs.existsSync(path.join(cwd, 'fresh'))).toBe(false)
  })

  it('stops on Ctrl+C before anything is written', async () => {
    const cwd = makeDir()
    const t = terminal({ NO_COLOR: '1' })
    t.input.write(`tem\x03`)
    const code = await main([], { ...t.io, cwd }, { deps: fakeDeps().deps })
    expect(code).toBe(130)
    expect(t.screen.text().slice(3)).toEqual(['◇  Folder', '└  Stopped. Nothing was written.'])
    expect(fs.readdirSync(cwd)).toEqual([])
  })

  it('takes every default with --yes and asks nothing', async () => {
    const cwd = makeDir()
    const t = terminal()
    const code = await main(['quick', '--yes'], { ...t.io, cwd }, { deps: fakeDeps().deps })
    expect(code).toBe(0)
    expect(t.screen.text().slice(3, 5)).toEqual([
      '●  Creating quick',
      '│  ✔ Project files        7 files',
    ])
  })
})

describe('the bin', () => {
  // The bin loads `dist/`, which does not exist before a build, and the CLI's
  // entry point needs the built preview package. The test bundles the sources
  // into a temporary package with the real bin file, and gives the bundle the
  // parts of the CLI that `create-wear` imports instead of its entry point,
  // so it runs on a checkout that was never built.
  const installed = (): string => {
    const pkg = makeDir()
    fs.mkdirSync(path.join(pkg, 'bin'))
    fs.copyFileSync(
      path.join(__dirname, '../bin/create-wear.js'),
      path.join(pkg, 'bin/create-wear.js'),
    )
    const cli = path.join(REPO, 'packages/cli/src')
    const from = (file: string): string => JSON.stringify(path.join(cli, file))
    const shim = path.join(pkg, 'cli-parts.ts')
    fs.writeFileSync(
      shim,
      [
        `export { initProject, packageNameFrom } from ${from('commands/init')}`,
        `export { validateConfig } from ${from('config')}`,
        `export { PLATFORM_NAMES } from ${from('platforms/types')}`,
        `export { BUILTIN_PLUGINS, pluginCapability, pluginSlug } from ${from('plugins/builtin')}`,
        // The shell generators read the native sources when they load; the
        // tests below generate no watch project.
        "export const addPlatform = () => { throw new Error('no watch project in this test') }",
        "export const doctor = () => ({ node: { version: '', ok: true }, checks: [] })",
        `export { commandExists, spawnPlan } from ${from('exec')}`,
        `export { cliVersion } from ${from('version')}`,
        `export * from ${from('banner')}`,
        `export * from ${from('prompts')}`,
        '',
      ].join('\n'),
    )
    buildSync({
      entryPoints: [path.join(__dirname, 'index.ts')],
      bundle: true,
      platform: 'node',
      format: 'cjs',
      target: 'node22',
      outfile: path.join(pkg, 'dist/index.js'),
      alias: { '@wearjs/cli': shim },
      logLevel: 'silent',
    })
    return pkg
  }
  const node = (pkg: string, args: string[], cwd: string) => {
    const env = { ...process.env }
    delete env.npm_config_user_agent
    delete env.CI
    return spawnSync(process.execPath, [path.join(pkg, 'bin/create-wear.js'), ...args], {
      cwd,
      env,
      encoding: 'utf8',
    })
  }

  it('prints the banner before it loads the CLI, and goes on without the built CLI', () => {
    const bin = fs.readFileSync(path.join(__dirname, '../bin/create-wear.js'), 'utf8')
    const lead = bin.indexOf("require('@wearjs/cli/dist/lead.js')")
    expect(lead).toBeGreaterThan(-1)
    expect(lead).toBeLessThan(bin.indexOf("require('../dist/index.js')"))
    expect(fs.existsSync(path.join(REPO, 'packages/cli/src/lead.ts'))).toBe(true)
  })

  it('creates a project in the working directory and exits 0', () => {
    const pkg = installed()
    const cwd = makeDir()
    const result = node(
      pkg,
      ['my-app', '--app-id', 'com.acme.myapp', '--platforms', 'none', '--no-install'],
      cwd,
    )
    expect(result.stderr).toBe('')
    expect(result.status).toBe(0)
    expect(result.stdout).toContain('ok      project files (7)')
    expect(result.stdout).toContain('done    cd my-app && npm install && npm run dev')
    expect(readJson(path.join(cwd, 'my-app/wear.config.json')).appId).toBe('com.acme.myapp')
    expect(fs.existsSync(path.join(cwd, 'my-app/app/app.ts'))).toBe(true)
  })

  it('exits 1 with the message on stderr when the directory is missing or not empty', () => {
    const pkg = installed()
    const cwd = makeDir()
    const missing = node(pkg, [], cwd)
    expect(missing.status).toBe(1)
    expect(missing.stdout).toBe('')
    expect(missing.stderr).toContain('create-wear: The directory argument is required')
    fs.mkdirSync(path.join(cwd, 'full'))
    fs.writeFileSync(path.join(cwd, 'full/x'), '')
    const full = node(pkg, ['full'], cwd)
    expect(full.status).toBe(1)
    expect(full.stderr).toContain('is not empty')
  })
})
