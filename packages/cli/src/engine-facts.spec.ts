import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'
import { initProject } from './commands/init'
import { buildDeviceBundleDetailed, lowerToEs5 } from './commands/sync'
import {
  checkEngineSupport,
  ENGINE_FACTS,
  ENGINE_MEMORY,
  ENGINE_MEMORY_MESSAGE,
  engineLabels,
  enginesFor,
  formatEngineFinding,
  platformEngine,
  QUICKJS_MEMORY_LIMIT_BYTES,
  regexpSyntaxOf,
  wearosEngine,
} from './engine-facts'
import type { EngineFinding } from './engine-facts'

const root = path.resolve(__dirname, '../../..')

const check = (code: string, engines: ('quickjs' | 'rhino')[] = ['rhino']): EngineFinding[] =>
  checkEngineSupport(code, { engines })
const messages = (code: string): string[] => check(code).map(finding => finding.message)

describe('ENGINE_FACTS', () => {
  // The facts the probes of the conformance set measured; conformance.spec.ts
  // checks each entry against the probe results (expected/facts.*.json).
  it('holds what the probes showed missing', () => {
    expect(ENGINE_FACTS.map(fact => `${fact.kind} ${fact.name}`)).toEqual([
      'global Proxy',
      'global Reflect',
      'global queueMicrotask',
      'global structuredClone',
      'global Intl',
      'global TextEncoder',
      'global URL',
      'static Symbol.asyncIterator',
      'static Promise.any',
      'method findLast',
      'method matchAll',
      'regexp-flag u',
      'regexp-syntax named-group',
      'regexp-syntax lookbehind',
    ])
    const lackedByEach = ['queueMicrotask', 'structuredClone', 'Intl', 'TextEncoder', 'URL']
    for (const fact of ENGINE_FACTS) {
      expect(fact.missing).toEqual(
        lackedByEach.includes(fact.name) ? ['quickjs', 'rhino'] : ['rhino'],
      )
    }
  })

  it('maps each platform to the engine of its shell', () => {
    expect(enginesFor(['watchos', 'wearos', 'wearos', 'other'])).toEqual(['quickjs'])
    expect(enginesFor(['watchos', 'wearos'], { wearos: { engine: 'rhino' } })).toEqual([
      'quickjs',
      'rhino',
    ])
    expect(enginesFor([])).toEqual([])
  })

  it('follows wearos.engine for the Wear OS shell, with QuickJS when it is not set', () => {
    const quickjs = { wearos: { engine: 'quickjs' as const } }
    expect(wearosEngine(undefined)).toBe('quickjs')
    expect(wearosEngine({ wearos: {} })).toBe('quickjs')
    expect(wearosEngine({ wearos: { engine: 'rhino' } })).toBe('rhino')
    expect(platformEngine('wearos', quickjs)).toBe('quickjs')
    expect(platformEngine('watchos', quickjs)).toBe('quickjs')
    expect(enginesFor(['watchos', 'wearos'], quickjs)).toEqual(['quickjs'])
    expect(enginesFor(['wearos'], { wearos: { engine: 'rhino' } })).toEqual(['rhino'])
  })

  it('names each engine with the platforms that run it', () => {
    expect(engineLabels(['watchos', 'wearos'], { wearos: { engine: 'rhino' } })).toEqual({
      quickjs: 'QuickJS (watchOS)',
      rhino: 'Rhino (Wear OS)',
    })
    expect(engineLabels(['watchos', 'wearos'])).toEqual({
      quickjs: 'QuickJS (watchOS, Wear OS)',
    })
    const labelled = checkEngineSupport('[1].findLast(function (n) { return n > 0 })', {
      engines: ['rhino'],
      labels: { rhino: 'Rhino (Wear OS)' },
    })
    expect(labelled.map(entry => entry.message).join('\n')).toContain('Rhino (Wear OS)')
    const named = checkEngineSupport('queueMicrotask(() => {})', {
      engines: ['quickjs'],
      labels: { quickjs: 'QuickJS (watchOS, Wear OS)' },
    })
    expect(named.map(entry => entry.message).join('\n')).toContain('QuickJS (watchOS, Wear OS)')
  })
})

describe('ENGINE_MEMORY', () => {
  const native = (file: string): string =>
    fs.readFileSync(path.join(__dirname, '..', 'native', file), 'utf8')

  it('states the cap each shell sets', () => {
    expect(QUICKJS_MEMORY_LIMIT_BYTES).toBe(64 * 1024 * 1024)
    expect(ENGINE_MEMORY.quickjs.rule).toContain('64 MB')
    expect(native('watchos/Sources/WearShim.c')).toContain(
      '#define WEAR_MEMORY_LIMIT_BYTES ((size_t)64 * 1024 * 1024)',
    )
    expect(native('wearos/quickjs/WearEngine.kt')).toContain(
      'const val MEMORY_LIMIT_BYTES = 64L * 1024 * 1024',
    )
    expect(ENGINE_MEMORY.rhino.rule).toContain('three quarters')
    expect(native('wearos/main/WearEngine.kt')).toContain(
      'val limitBytes: Long = Runtime.getRuntime().maxMemory() / 4 * 3,',
    )
  })

  it('gives one message for an entry over the cap, with either engine', () => {
    for (const file of ['wearos/main/WearEngine.kt', 'wearos/quickjs/WearEngine.kt']) {
      expect(native(file)).toContain(`const val MEMORY_MESSAGE = "${ENGINE_MEMORY_MESSAGE}"`)
    }
    expect(native('watchos/Sources/WearShim.c')).toContain(
      `#define WEAR_MEMORY_MESSAGE "${ENGINE_MEMORY_MESSAGE}"`,
    )
  })
})

describe('regexpSyntaxOf', () => {
  it('finds named groups and lookbehind, outside character classes and escapes', () => {
    expect(regexpSyntaxOf('(?<year>\\d{4})')).toEqual(['named-group'])
    expect(regexpSyntaxOf('(?<=a)b(?<!c)')).toEqual(['lookbehind'])
    expect(regexpSyntaxOf('[(?<x>]\\(?<y>(?:z)')).toEqual([])
    expect(regexpSyntaxOf('a(?=b)(?!c)')).toEqual([])
  })
})

describe('checkEngineSupport', () => {
  it('refuses a regular-expression literal the engine cannot parse', () => {
    expect(check('var a = /x/gu;')).toEqual([
      {
        level: 'error',
        message:
          'Rhino (Wear OS) cannot parse the regular expression /x/gu: it uses the "u" flag. The engine refuses the whole script. (line 1 of the bundle before minifying)',
      },
    ])
    expect(check('var a = /(?<y>1)/;')[0]).toMatchObject({ level: 'error' })
    expect(check('var a = /a\\/(?<y)/g; var b = /[a-z]+/gim;')[0].message).toContain('named groups')
  })

  it('warns about a RegExp built from a string the engine does not support', () => {
    expect(
      check('var a = new RegExp("(?<=a)b"); var b = RegExp("x", "u"); var c = new RegExp(p);'),
    ).toEqual([
      expect.objectContaining({
        level: 'warning',
        message: expect.stringContaining('does not support lookbehind in regular expressions'),
      }),
      expect.objectContaining({
        level: 'warning',
        message: expect.stringContaining('the "u" flag'),
      }),
    ])
  })

  it('warns about a missing global unless a typeof test guards it or the bundle declares it', () => {
    expect(messages('var p = new Proxy({}, {});')).toEqual([
      'Rhino (Wear OS) has no Proxy; this fails when it runs there. Guard it with a typeof test or leave it out. (line 1 of the bundle before minifying)',
    ])
    expect(
      check(
        [
          'if (typeof Proxy !== "undefined") { new Proxy({}, {}) } else { other() }',
          'var r = typeof Reflect === "object" ? Reflect.ownKeys(o) : Object.keys(o);',
          'var q = typeof queueMicrotask === "function" && queueMicrotask(f);',
          'var o = { URL: 1, Intl: function () {} }; o.URL; o.Intl();',
          'function f(TextEncoder) { return new TextEncoder() }',
          'label: for (;;) { break label }',
        ].join('\n'),
      ),
    ).toEqual([])
    expect(check('function URL() {} new URL("x");')).toEqual([])
  })

  it('warns about a missing static unless it is tested first', () => {
    expect(messages('Promise.any([a, b]);')).toEqual([
      'Rhino (Wear OS) has no Promise.any; this fails when it runs there. (line 1 of the bundle before minifying)',
    ])
    expect(
      check(
        [
          'if (typeof Promise.any === "function") Promise.any([a]);',
          'if (!Symbol.asyncIterator) throw new TypeError("no");',
          'var it = Symbol.asyncIterator ? o[Symbol.asyncIterator] : undefined;',
        ].join('\n'),
      ),
    ).toEqual([])
  })

  it("warns about a call of a missing method, which may be the app's own", () => {
    expect(messages('list.findLast(f); text.matchAll(re); list.find(f);')).toEqual([
      'Rhino (Wear OS) has no built-in findLast method; this call fails when it runs there. If this is a method of your own, ignore it. (line 1 of the bundle before minifying)',
      'Rhino (Wear OS) has no built-in matchAll method; this call fails when it runs there. If this is a method of your own, ignore it. (line 1 of the bundle before minifying)',
    ])
  })

  it('checks only the engines it is given', () => {
    const code = 'var a = /x/u; new Proxy({}, {}); [].findLast(f);'
    expect(check(code, ['quickjs'])).toEqual([])
    expect(check(code, [])).toEqual([])
    expect(check(code, ['quickjs', 'rhino'])).toHaveLength(3)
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
    expect(
      formatEngineFinding({ level: 'error', message: 'm', file: 'app/app.js', line: 2, column: 5 }),
    ).toBe('app/app.js:2:5: error: m')
    expect(formatEngineFinding({ level: 'warning', message: 'm' })).toBe('warning: m')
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
      const build = buildDeviceBundleDetailed(dir, { dev, engines: ['quickjs', 'rhino'] })
      expect(build.code.length).toBeGreaterThan(20000)
      expect(build.engine).toEqual([])
    }
  })

  it("point into the developer's file in a development bundle", () => {
    const dir = project()
    fs.writeFileSync(
      path.join(dir, 'app', 'app.js'),
      'const list = [1, 2]\n\nexport const last = list.findLast(n => n > 1)\n',
    )
    const build = buildDeviceBundleDetailed(dir, { dev: true, engines: ['rhino'] })
    expect(build.engine).toEqual([
      expect.objectContaining({ level: 'warning', file: 'app/app.js', line: 3 }),
    ])
    expect(buildDeviceBundleDetailed(dir, { dev: true }).engine).toBeUndefined()
  })

  it('keep a u-flag literal as a literal through both stages, and refuse it', () => {
    const lowered = lowerToEs5('var a = /x/u;\n').outputText
    expect(check(lowered)[0]).toMatchObject({ level: 'error' })
  })
})
