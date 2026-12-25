import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'
import { initProject } from './commands/init'
import { buildDeviceBundleDetailed } from './commands/sync'
import {
  checkEngineSupport,
  ENGINE_FACTS,
  ENGINE_MEMORY_MESSAGE,
  engineLabels,
  enginesFor,
  formatEngineFinding,
  PLATFORM_ENGINES,
  QUICKJS_MEMORY_LIMIT_BYTES,
} from './engine-facts'
import type { EngineFinding } from './engine-facts'

const root = path.resolve(__dirname, '../../..')

const check = (code: string): EngineFinding[] => checkEngineSupport(code, { engines: ['quickjs'] })
const messages = (code: string): string[] => check(code).map(finding => finding.message)

describe('ENGINE_FACTS', () => {
  // The facts the probes of the conformance set measured; conformance.spec.ts
  // checks each entry against the probe results (expected/facts.*.json).
  it('holds what the probes showed missing', () => {
    expect(ENGINE_FACTS).toEqual(
      ['queueMicrotask', 'structuredClone', 'Intl', 'TextEncoder', 'URL'].map(name => ({
        name,
        missing: ['quickjs'],
      })),
    )
  })

  it('maps each platform to the engine of its shell', () => {
    expect(PLATFORM_ENGINES).toEqual({ watchos: 'quickjs', wearos: 'quickjs' })
    expect(enginesFor(['watchos', 'wearos', 'wearos', 'other'])).toEqual(['quickjs'])
    expect(enginesFor([])).toEqual([])
  })

  it('names each engine with the platforms that run it', () => {
    expect(engineLabels(['watchos'])).toEqual({ quickjs: 'QuickJS (watchOS)' })
    expect(engineLabels(['watchos', 'wearos'])).toEqual({
      quickjs: 'QuickJS (watchOS, Wear OS)',
    })
    const named = checkEngineSupport('queueMicrotask(() => {})', {
      engines: ['quickjs'],
      labels: { quickjs: 'QuickJS (watchOS, Wear OS)' },
    })
    expect(named.map(entry => entry.message).join('\n')).toContain('QuickJS (watchOS, Wear OS)')
  })
})

describe('QUICKJS_MEMORY_LIMIT_BYTES', () => {
  const native = (file: string): string =>
    fs.readFileSync(path.join(__dirname, '..', 'native', file), 'utf8')

  it('is the cap each shell sets', () => {
    expect(QUICKJS_MEMORY_LIMIT_BYTES).toBe(64 * 1024 * 1024)
    expect(native('watchos/Sources/WearShim.c')).toContain(
      '#define WEAR_MEMORY_LIMIT_BYTES ((size_t)64 * 1024 * 1024)',
    )
    expect(native('wearos/quickjs/WearEngine.kt')).toContain(
      'const val MEMORY_LIMIT_BYTES = 64L * 1024 * 1024',
    )
  })

  it('gives one message for an entry over the cap, on each platform', () => {
    expect(native('wearos/quickjs/WearEngine.kt')).toContain(
      `const val MEMORY_MESSAGE = "${ENGINE_MEMORY_MESSAGE}"`,
    )
    expect(native('watchos/Sources/WearShim.c')).toContain(
      `#define WEAR_MEMORY_MESSAGE "${ENGINE_MEMORY_MESSAGE}"`,
    )
  })
})

describe('checkEngineSupport', () => {
  it('warns about a missing global unless a typeof test guards it or the bundle declares it', () => {
    expect(messages('var u = new URL("x");')).toEqual([
      'QuickJS has no URL; this fails when it runs there. Guard it with a typeof test or leave it out. (line 1 of the bundle before minifying)',
    ])
    expect(
      check(
        [
          'if (typeof URL !== "undefined") { new URL("x") } else { other() }',
          'var r = typeof Intl === "object" ? Intl.DateTimeFormat() : null;',
          'var q = typeof queueMicrotask === "function" && queueMicrotask(f);',
          'var o = { URL: 1, Intl: function () {} }; o.URL; o.Intl();',
          'function f(TextEncoder) { return new TextEncoder() }',
          'label: for (;;) { break label }',
        ].join('\n'),
      ),
    ).toEqual([])
    expect(check('function URL() {} new URL("x");')).toEqual([])
  })

  it('checks only the engines it is given', () => {
    const code = 'new URL("x"); structuredClone({});'
    expect(checkEngineSupport(code, { engines: [] })).toEqual([])
    expect(check(code)).toHaveLength(2)
  })

  it('reports nothing the engine has', () => {
    expect(
      check(
        'var a = /(?<y>x)/u; new Proxy({}, {}); Reflect.ownKeys({}); [].findLast(f); Promise.any([]);',
      ),
    ).toEqual([])
  })

  it('names the module from the bundle comment when there are no maps', () => {
    const code = [
      '// app/app.js',
      'var a = 1;',
      '// node_modules/lib/index.js',
      'new URL(a);',
    ].join('\n')
    expect(messages(code)[0]).toMatch(
      /\(line 4 of the bundle before minifying, in node_modules\/lib\/index\.js\)$/,
    )
  })

  it('formats a finding as wear sync prints it', () => {
    expect(formatEngineFinding({ message: 'm', file: 'app/app.js', line: 2, column: 5 })).toBe(
      'app/app.js:2:5: warning: m',
    )
    expect(formatEngineFinding({ message: 'm' })).toBe('warning: m')
  })
})

/** Copy a package's sources so the bundler resolves it without a build. */
function stagePackage(project: string, name: string, from: string): void {
  const target = path.join(project, 'node_modules', '@wearjs', name)
  fs.cpSync(path.join(root, 'packages', from, 'src'), target, {
    recursive: true,
    filter: source => !/\.(spec|type-test)\.ts$/.test(source),
  })
  fs.writeFileSync(
    path.join(target, 'package.json'),
    JSON.stringify({ name: `@wearjs/${name}`, version: '0.0.0', main: 'index.ts' }),
  )
}

const stageRuntime = (project: string): void => {
  stagePackage(project, 'core', 'core')
  stagePackage(project, 'wearx', 'wearx')
  stagePackage(project, 'ui', 'ui')
  for (const plugin of fs.readdirSync(path.join(root, 'packages/plugins'))) {
    stagePackage(project, `plugin-${plugin}`, `plugins/${plugin}`)
  }
}

describe('the bundles of the starter and the examples', () => {
  const projects: string[] = []
  afterAll(() => {
    for (const dir of projects) fs.rmSync(dir, { recursive: true, force: true })
  })
  const project = (example?: string): string => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wear-engine-'))
    projects.push(dir)
    if (example) {
      fs.cpSync(path.join(root, 'examples', example), dir, {
        recursive: true,
        filter: source => !/README\.md$/.test(source),
      })
    } else {
      initProject({ projectDir: dir, appName: 'Starter', appId: 'com.example.starter' })
    }
    stageRuntime(dir)
    return dir
  }

  it.each([undefined, 'workouts', 'tempo'])('use nothing the engines lack: %s', example => {
    const dir = project(example)
    for (const dev of [false, true]) {
      const build = buildDeviceBundleDetailed(dir, { dev, engines: ['quickjs'] })
      expect(build.code.length).toBeGreaterThan(20000)
      expect(build.engine).toEqual([])
    }
  })

  it("point into the developer's file in a development bundle", () => {
    const dir = project()
    fs.writeFileSync(
      path.join(dir, 'app', 'app.js'),
      'const list = [1, 2]\n\nexport const copy = structuredClone(list)\n',
    )
    const build = buildDeviceBundleDetailed(dir, { dev: true, engines: ['quickjs'] })
    expect(build.engine).toEqual([expect.objectContaining({ file: 'app/app.js', line: 3 })])
    expect(buildDeviceBundleDetailed(dir, { dev: true }).engine).toBeUndefined()
  })
})
