import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'
import * as vm from 'vm'
import * as ts from 'typescript'
import { typecheckProject } from '../test/typecheck'
import { addPlatform } from './commands/add'
import { loadConfig, writeConfig } from './config'
import {
  PROJECT_DEPENDENCIES,
  TYPESCRIPT_RANGE,
  initProject,
  packageNameFrom,
  starterAppJs,
  starterAppTs,
  starterScenario,
} from './commands/init'
import { createDeviceFrameResolver } from './commands/dev-frames'
import { buildDeviceBundleDetailed, resolveAppEntry, syncProject } from './commands/sync'
import { cliVersion } from './version'

const REPO = path.resolve(__dirname, '../../..')
const SLOW = 90_000

const scratch: string[] = []
const makeDir = (prefix = 'wear-ts-entry-'): string => {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)))
  scratch.push(dir)
  return dir
}
afterAll(() => {
  for (const dir of scratch) {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

/** A project with a config and no app files. */
const bareProject = (appDir = 'app'): string => {
  const dir = makeDir()
  fs.writeFileSync(
    path.join(dir, 'wear.config.json'),
    JSON.stringify({ appId: 'com.example.entry', appName: 'Entry', appDir }),
  )
  return dir
}
const put = (dir: string, file: string, text: string): void => {
  fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true })
  fs.writeFileSync(path.join(dir, file), text)
}

describe('the app entry', () => {
  it('is <appDir>/app.js when only that exists', () => {
    const dir = bareProject()
    put(dir, 'app/app.js', '')
    expect(resolveAppEntry(dir)).toBe(path.join(dir, 'app/app.js'))
  })

  it('is <appDir>/app.ts when only that exists', () => {
    const dir = bareProject()
    put(dir, 'app/app.ts', '')
    expect(resolveAppEntry(dir)).toBe(path.join(dir, 'app/app.ts'))
  })

  it('follows appDir for both', () => {
    const dir = bareProject('src/watch')
    put(dir, 'src/watch/app.ts', '')
    expect(resolveAppEntry(dir)).toBe(path.join(dir, 'src/watch/app.ts'))
  })

  it('is an error that names both files when both exist', () => {
    const dir = bareProject()
    put(dir, 'app/app.js', '')
    put(dir, 'app/app.ts', '')
    expect(() => resolveAppEntry(dir)).toThrow(
      'Both "app/app.js" and "app/app.ts" exist. Keep one app entry and remove the other.',
    )
  })

  it('is an error that names both possibilities when neither exists', () => {
    const dir = bareProject()
    put(dir, 'app/app.mjs', '')
    expect(() => resolveAppEntry(dir)).toThrow(
      'App entry "app/app.js" or "app/app.ts" does not exist. Run "wear init" or fix appDir in wear.config.json.',
    )
  })

  it('stops "wear sync" before it writes anything when both exist', () => {
    const dir = bareProject()
    put(dir, 'app/app.js', '')
    put(dir, 'app/app.ts', '')
    addPlatform(dir, 'wearos')
    expect(() => syncProject(dir, 'wearos')).toThrow(/Both "app\/app\.js" and "app\/app\.ts"/)
  })
})

/* ------------------------------------------------------------------ */
/* A TypeScript entry through the pipeline                             */
/* ------------------------------------------------------------------ */

// The same program twice: with the types, and as a developer would write it
// in JavaScript. It imports nothing; it hands one payload to the host the
// page or the shell injects.
const TYPED = `declare const __WEAR_HOST__: { render(payload: unknown): void }

interface Workout {
  id: string
  label: string
  minutes?: number
}

type Handler<T> = (value: T) => string

interface Routes {
  home: undefined
  detail: { workout: string }
}

abstract class Named {
  constructor(public readonly title: string) {}
  abstract describe(): string
}

class Tracker<T extends { id: string }> extends Named {
  private readonly items: T[] = []
  add(item: T): this {
    this.items.push(item)
    return this
  }
  find(id: string): T | undefined {
    return this.items.filter(item => item.id === id)[0]
  }
  get count(): number {
    return this.items.length
  }
  describe(): string {
    return \`\${this.title}:\${this.count}\`
  }
}

function labelOf<T extends Workout>(handler: Handler<T>, item: T | undefined): string {
  return item === undefined ? 'none' : handler(item)
}

const route: keyof Routes = 'detail'
const params = { workout: 'run' } as Routes['detail']
const tracker = new Tracker<Workout>('Workouts').add({ id: 'run', label: 'Run', minutes: 30 })
tracker.add({ id: 'swim', label: 'Swim' })
const { title, count } = tracker
const first = tracker.find('run')
const rows: string[] = [...['a', 'b']].map((id, index) => \`\${id}\${index}\`)

__WEAR_HOST__.render({
  title,
  count,
  route,
  workout: params.workout,
  minutes: first?.minutes ?? -1,
  missing: tracker.find('nobody')?.minutes ?? -1,
  swim: tracker.find('swim')?.minutes ?? -1,
  label: labelOf<Workout>(item => item.label.toUpperCase(), first),
  none: labelOf<Workout>(item => item.label, undefined),
  text: tracker.describe(),
  rows,
})
`

const PLAIN = `class Named {
  constructor(title) {
    this.title = title
  }
}

class Tracker extends Named {
  constructor(title) {
    super(title)
    this.items = []
  }
  add(item) {
    this.items.push(item)
    return this
  }
  find(id) {
    return this.items.filter(item => item.id === id)[0]
  }
  get count() {
    return this.items.length
  }
  describe() {
    return \`\${this.title}:\${this.count}\`
  }
}

function labelOf(handler, item) {
  return item === undefined ? 'none' : handler(item)
}

const route = 'detail'
const params = { workout: 'run' }
const tracker = new Tracker('Workouts').add({ id: 'run', label: 'Run', minutes: 30 })
tracker.add({ id: 'swim', label: 'Swim' })
const { title, count } = tracker
const first = tracker.find('run')
const rows = [...['a', 'b']].map((id, index) => \`\${id}\${index}\`)

__WEAR_HOST__.render({
  title,
  count,
  route,
  workout: params.workout,
  minutes: first?.minutes ?? -1,
  missing: tracker.find('nobody')?.minutes ?? -1,
  swim: tracker.find('swim')?.minutes ?? -1,
  label: labelOf(item => item.label.toUpperCase(), first),
  none: labelOf(item => item.label, undefined),
  text: tracker.describe(),
  rows,
})
`

/** Chooses the Rhino shell for Wear OS, whose script is the one that is lowered to ES5. */
const useRhino = (dir: string): void => {
  const config = loadConfig(dir)
  writeConfig(dir, { ...config, wearos: { ...config.wearos, engine: 'rhino' } })
}

const bundleOf = (entry: string, source: string, dev: boolean): string => {
  const dir = makeDir()
  initProject({ projectDir: dir, appName: 'Equivalence', appId: 'com.example.equivalence' })
  fs.rmSync(path.join(dir, 'app/app.js'))
  put(dir, entry, source)
  useRhino(dir)
  addPlatform(dir, 'wearos')
  syncProject(dir, 'wearos', { dev })
  return fs.readFileSync(path.join(dir, 'platforms/wearos/app/src/main/assets/app/app.js'), 'utf8')
}

/** Run a bundle in a context with a stub host and return what it rendered first. */
const firstRender = (bundle: string): unknown => {
  const payloads: unknown[] = []
  const sandbox: Record<string, unknown> = {
    __WEAR_HOST__: {
      render: (payload: unknown) => payloads.push(JSON.parse(JSON.stringify(payload))),
      onAction: () => () => undefined,
    },
  }
  sandbox.globalThis = sandbox
  vm.runInNewContext(bundle, sandbox)
  return payloads[0]
}

/** The syntax kinds the Rhino 1.7.15 parser rejects or that ES5 engines do not have. */
const ES2015_KINDS: Partial<Record<ts.SyntaxKind, string>> = {
  [ts.SyntaxKind.ArrowFunction]: 'arrow function',
  [ts.SyntaxKind.ClassDeclaration]: 'class',
  [ts.SyntaxKind.ClassExpression]: 'class',
  [ts.SyntaxKind.TemplateExpression]: 'template literal',
  [ts.SyntaxKind.NoSubstitutionTemplateLiteral]: 'template literal',
  [ts.SyntaxKind.SpreadElement]: 'spread',
  [ts.SyntaxKind.SpreadAssignment]: 'spread',
  [ts.SyntaxKind.ObjectBindingPattern]: 'destructuring',
  [ts.SyntaxKind.ArrayBindingPattern]: 'destructuring',
  [ts.SyntaxKind.ForOfStatement]: 'for-of',
  [ts.SyntaxKind.ShorthandPropertyAssignment]: 'shorthand property',
  [ts.SyntaxKind.ComputedPropertyName]: 'computed property',
  [ts.SyntaxKind.YieldExpression]: 'yield',
  [ts.SyntaxKind.AwaitExpression]: 'await',
  [ts.SyntaxKind.QuestionDotToken]: 'optional chaining',
  [ts.SyntaxKind.QuestionQuestionToken]: 'nullish coalescing',
  [ts.SyntaxKind.AsteriskAsteriskToken]: 'exponent operator',
}

const es2015Syntax = (code: string): string[] => {
  const file = ts.createSourceFile(
    'bundle.js',
    code,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.JS,
  )
  const found = new Set<string>()
  const visit = (node: ts.Node): void => {
    const name = ES2015_KINDS[node.kind]
    if (name) {
      found.add(name)
    }
    if (
      ts.isVariableDeclarationList(node) &&
      (node.flags & (ts.NodeFlags.Let | ts.NodeFlags.Const)) !== 0
    ) {
      found.add('let or const')
    }
    if (ts.isParameter(node) && (node.initializer || node.dotDotDotToken)) {
      found.add('default or rest parameter')
    }
    if (ts.isMethodDeclaration(node) && ts.isObjectLiteralExpression(node.parent)) {
      found.add('method shorthand')
    }
    ts.forEachChild(node, visit)
  }
  visit(file)
  return [...found]
}

describe('a TypeScript entry', () => {
  it('has no syntax of ES2015 or later in the device bundle, in release and in development', () => {
    // The checker itself must be able to fail: the unlowered text has all of it.
    expect(es2015Syntax(PLAIN)).toEqual(expect.arrayContaining(['class', 'arrow function']))
    for (const dev of [false, true]) {
      const bundle = bundleOf('app/app.ts', TYPED, dev)
      expect({ dev, syntax: es2015Syntax(bundle) }).toEqual({ dev, syntax: [] })
      expect(bundle).not.toMatch(/\binterface\b|: string\b|\bRoutes\b|\bHandler\b/)
    }
  })

  it('renders the same first screen as the equivalent JavaScript entry', () => {
    for (const dev of [false, true]) {
      const typed = firstRender(bundleOf('app/app.ts', TYPED, dev))
      const plain = firstRender(bundleOf('app/app.js', PLAIN, dev))
      expect(typed).toEqual({
        title: 'Workouts',
        count: 2,
        route: 'detail',
        workout: 'run',
        minutes: 30,
        missing: -1,
        swim: -1,
        label: 'RUN',
        none: 'none',
        text: 'Workouts:2',
        rows: ['a0', 'b1'],
      })
      expect(typed).toEqual(plain)
    }
  })

  it('writes the same development bundle text as a build of the entry would', () => {
    const dir = makeDir()
    initProject({ projectDir: dir, appName: 'Same', appId: 'com.example.same', typescript: true })
    fs.writeFileSync(path.join(dir, 'app/app.ts'), TYPED)
    useRhino(dir)
    addPlatform(dir, 'wearos')
    addPlatform(dir, 'watchos')
    syncProject(dir, undefined, { dev: true })
    const wearos = fs.readFileSync(
      path.join(dir, 'platforms/wearos/app/src/main/assets/app/app.js'),
      'utf8',
    )
    const watchos = fs.readFileSync(path.join(dir, 'platforms/watchos/app/app.js'), 'utf8')
    // Each shell gets the form it loads: Rhino on Wear OS the lowered script, watchOS the bundler's output.
    expect(wearos).toBe(buildDeviceBundleDetailed(dir, { dev: true }).code)
    expect(watchos).toBe(buildDeviceBundleDetailed(dir, { dev: true, form: 'stage1' }).code)
  })

  it('maps a device position to the line of app/app.ts, not to the line of the bundle', () => {
    const dir = makeDir()
    initProject({ projectDir: dir, appName: 'Map', appId: 'com.example.map', typescript: true })
    const source = [
      'interface Shape {',
      '  width: number',
      '  height: number',
      '}',
      'type Area = (shape: Shape) => number',
      'const area: Area = (shape: Shape): number => {',
      '  const MARK_TS_AREA: number = shape.width * shape.height',
      '  return MARK_TS_AREA',
      '}',
      'globalThis.result = area({ width: 2, height: 3 })',
      '',
    ].join('\n')
    fs.writeFileSync(path.join(dir, 'app/app.ts'), source)
    const built = buildDeviceBundleDetailed(dir, { dev: true })
    const lines = built.code.split('\n')
    const line = lines.findIndex(text => text.includes('MARK_TS_AREA')) + 1
    const column = lines[line - 1].indexOf('MARK_TS_AREA') + 1
    expect(line).toBeGreaterThan(0)
    expect(line).not.toBe(7)
    const resolver = createDeviceFrameResolver({ code: built.code, maps: built.maps! }, dir)
    expect(
      resolver.resolve([
        { file: 'app.js', line, column },
        { file: 'app.js', line },
      ]),
    ).toEqual([
      expect.objectContaining({ file: 'app/app.ts', line: 7, inProject: true }),
      expect.objectContaining({ file: 'app/app.ts', line: 7, inProject: true }),
    ])
    expect([...resolver.projectFiles()]).toEqual(['app/app.ts'])
  })
})

/* ------------------------------------------------------------------ */
/* The starter apps through the same pipeline                          */
/* ------------------------------------------------------------------ */

/** Copy a package's sources so the bundler resolves it without a build. */
const stagePackage = (project: string, name: string, from: string): void => {
  const target = path.join(project, 'node_modules', '@wearjs', name)
  fs.cpSync(path.join(REPO, 'packages', from, 'src'), target, {
    recursive: true,
    filter: source => !/\.(spec|type-test)\.ts$/.test(source),
  })
  fs.writeFileSync(
    path.join(target, 'package.json'),
    JSON.stringify({ name: `@wearjs/${name}`, version: '0.0.0', main: 'index.ts' }),
  )
}

const starterBundle = (typescript: boolean): string => {
  const dir = makeDir()
  initProject({ projectDir: dir, appName: 'Starter', appId: 'com.example.starter', typescript })
  stagePackage(dir, 'core', 'core')
  stagePackage(dir, 'wearx', 'wearx')
  stagePackage(dir, 'ui', 'ui')
  useRhino(dir)
  addPlatform(dir, 'wearos')
  syncProject(dir, 'wearos')
  return fs.readFileSync(path.join(dir, 'platforms/wearos/app/src/main/assets/app/app.js'), 'utf8')
}

describe('wear init', () => {
  it('writes the JavaScript starter, its scenario, config and nothing else by default', () => {
    const dir = makeDir()
    const result = initProject({ projectDir: dir, appName: 'Plain', appId: 'com.example.plain' })
    expect(result.files).toEqual(['wear.config.json', 'app/app.js', 'app/app.scenario.js'])
    expect(fs.readdirSync(dir).sort()).toEqual(['app', 'wear.config.json'])
    expect(fs.readFileSync(path.join(dir, 'app/app.js'), 'utf8')).toBe(starterAppJs)
    expect(fs.readFileSync(path.join(dir, 'app/app.scenario.js'), 'utf8')).toBe(starterScenario)
  })

  it('keeps a scenario file that exists beside a new starter', () => {
    const dir = makeDir()
    put(dir, 'app/app.scenario.js', '// mine\n')
    const result = initProject({ projectDir: dir, appName: 'Keep', appId: 'com.example.keep' })
    expect(result.files).toEqual(['wear.config.json', 'app/app.js'])
    expect(fs.readFileSync(path.join(dir, 'app/app.scenario.js'), 'utf8')).toBe('// mine\n')
  })

  it('does not add typescript to a project without --typescript, even with a package.json', () => {
    const dir = makeDir()
    const result = initProject({
      projectDir: dir,
      appName: 'Plain',
      appId: 'com.example.plain',
      packageJson: true,
    })
    expect(result.files).toEqual([
      'wear.config.json',
      'app/app.js',
      'app/app.scenario.js',
      'package.json',
    ])
    const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'))
    expect(JSON.stringify(manifest)).not.toContain('typescript')
    expect(manifest.scripts).toEqual({ dev: 'wear dev', sync: 'wear sync', test: 'wear test' })
    expect(Object.keys(manifest.devDependencies)).toEqual(['@wearjs/cli', '@wearjs/testing'])
    expect(fs.existsSync(path.join(dir, 'tsconfig.json'))).toBe(false)
  })

  it('with typescript writes app.ts, tsconfig.json and a package.json with a typecheck script', () => {
    const dir = makeDir()
    const result = initProject({
      projectDir: dir,
      appName: 'My Watch App',
      appId: 'com.example.mywatchapp',
      typescript: true,
      packageJson: true,
    })
    expect(result.files).toEqual([
      'wear.config.json',
      'app/app.ts',
      'app/app.scenario.ts',
      'tsconfig.json',
      'package.json',
    ])
    expect(fs.existsSync(path.join(dir, 'app/app.js'))).toBe(false)
    expect(fs.readFileSync(path.join(dir, 'app/app.ts'), 'utf8')).toBe(starterAppTs)
    const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'))
    expect(manifest.name).toBe('my-watch-app')
    expect(manifest.scripts).toEqual({
      dev: 'wear dev',
      sync: 'wear sync',
      test: 'wear test',
      typecheck: 'tsc --noEmit',
    })
    expect(manifest.devDependencies.typescript).toBe(TYPESCRIPT_RANGE)
    expect(Object.keys(manifest.dependencies)).toEqual([...PROJECT_DEPENDENCIES])
    const config = JSON.parse(fs.readFileSync(path.join(dir, 'tsconfig.json'), 'utf8'))
    expect(config.include).toEqual(['app'])
    expect(config.compilerOptions).toMatchObject({ strict: true, noEmit: true })
  })

  it('points the tsconfig at a different app directory', () => {
    const dir = makeDir()
    initProject({
      projectDir: dir,
      appName: 'Dir',
      appId: 'com.example.dir',
      appDir: 'src/watch',
      typescript: true,
    })
    expect(fs.existsSync(path.join(dir, 'src/watch/app.ts'))).toBe(true)
    expect(JSON.parse(fs.readFileSync(path.join(dir, 'tsconfig.json'), 'utf8')).include).toEqual([
      'src/watch',
    ])
    expect(resolveAppEntry(dir)).toBe(path.join(dir, 'src/watch/app.ts'))
  })

  it('does not overwrite files, and does not add a second entry', () => {
    const dir = makeDir()
    put(dir, 'tsconfig.json', '{ "mine": true }\n')
    put(dir, 'package.json', '{ "name": "mine" }\n')
    put(dir, 'app/app.js', '// mine\n')
    const result = initProject({
      projectDir: dir,
      appName: 'Keep',
      appId: 'com.example.keep',
      typescript: true,
      packageJson: true,
    })
    expect(result.files).toEqual(['wear.config.json'])
    expect(result.notes).toEqual([
      'package.json exists and was not changed. Add typescript and @wearjs/testing to devDependencies, and "typecheck": "tsc --noEmit" and "test": "wear test" to scripts.',
    ])
    expect(fs.existsSync(path.join(dir, 'app/app.scenario.ts'))).toBe(false)
    expect(fs.readFileSync(path.join(dir, 'tsconfig.json'), 'utf8')).toBe('{ "mine": true }\n')
    expect(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')).toBe('{ "name": "mine" }\n')
    expect(fs.existsSync(path.join(dir, 'app/app.ts'))).toBe(false)
    expect(() =>
      initProject({ projectDir: dir, appName: 'Again', appId: 'com.example.again' }),
    ).toThrow(/already exists/)
  })

  it('does not write app.js next to an existing app.ts', () => {
    const dir = makeDir()
    put(dir, 'app/app.ts', '// mine\n')
    initProject({ projectDir: dir, appName: 'Keep', appId: 'com.example.keep' })
    expect(fs.existsSync(path.join(dir, 'app/app.js'))).toBe(false)
  })

  it('derives npm names, and pins typescript to the range the repository uses', () => {
    expect(packageNameFrom('My Watch App')).toBe('my-watch-app')
    expect(packageNameFrom('  Läuft & Zeit!! ')).toBe('l-uft-zeit')
    expect(packageNameFrom('!!!')).toBe('wear-app')
    const root = JSON.parse(fs.readFileSync(path.join(REPO, 'package.json'), 'utf8'))
    const cli = JSON.parse(fs.readFileSync(path.join(REPO, 'packages/cli/package.json'), 'utf8'))
    expect(TYPESCRIPT_RANGE).toBe(root.devDependencies.typescript)
    expect(TYPESCRIPT_RANGE).toBe(cli.dependencies.typescript)
    expect(TYPESCRIPT_RANGE).not.toMatch(/\b7\b/)
  })

  it('names the @wearjs packages at the version of the packages it comes with', () => {
    const dir = makeDir()
    initProject({
      projectDir: dir,
      appName: 'Versions',
      appId: 'com.example.versions',
      packageJson: true,
    })
    const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'))
    for (const name of ['core', 'wearx', 'ui', 'cli']) {
      const own = JSON.parse(
        fs.readFileSync(path.join(REPO, 'packages', name, 'package.json'), 'utf8'),
      ) as { version: string }
      const range = { ...manifest.dependencies, ...manifest.devDependencies }[`@wearjs/${name}`]
      expect({ name, range }).toEqual({ name, range: `^${own.version}` })
    }
    expect(cliVersion()).toMatch(/^\d+\.\d+\.\d+/)
  })

  it(
    'writes a TypeScript starter that type-checks against the workspace packages',
    () => {
      const dir = makeDir()
      initProject({
        projectDir: dir,
        appName: 'Check',
        appId: 'com.example.check',
        typescript: true,
        packageJson: true,
      })
      expect(typecheckProject(dir)).toEqual([])
    },
    SLOW,
  )

  it(
    'checks the route map: a screen id that is not in it is an error',
    () => {
      const dir = makeDir()
      initProject({
        projectDir: dir,
        appName: 'Check',
        appId: 'com.example.check',
        typescript: true,
      })
      const file = path.join(dir, 'app/app.ts')
      fs.writeFileSync(
        file,
        fs
          .readFileSync(file, 'utf8')
          .replace("navigate('detail', { workout: id })", "navigate('nope')"),
      )
      const problems = typecheckProject(dir)
      expect(problems).toHaveLength(1)
      expect(problems[0]).toMatch(/^app\/app\.ts:\d+: .*nope/)
    },
    SLOW,
  )

  it(
    'makes a TypeScript starter that renders the same first screen as the JavaScript starter',
    () => {
      const typed = firstRender(starterBundle(true))
      const plain = firstRender(starterBundle(false))
      expect(typed).toBeDefined()
      expect(JSON.stringify(typed)).toContain('Workouts')
      expect(typed).toEqual(plain)
      expect(es2015Syntax(starterBundle(true))).toEqual([])
    },
    SLOW,
  )
})
