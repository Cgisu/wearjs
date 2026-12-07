import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'
import { addPlatform, platformContext } from './commands/add'
import { checkBundle } from './commands/check'
import { createDeviceFrameResolver } from './commands/dev-frames'
import { recordingForm } from './commands/dev-record'
import { initProject } from './commands/init'
import {
  buildDeviceBundleDetailed,
  BUNDLE_ID_LINES,
  projectBundlePlan,
  syncProject,
} from './commands/sync'
import { loadConfig, writeConfig } from './config'
import { bundleFormOf, bundleFormsFor } from './engine-facts'
import { SHELL_FINGERPRINT_PATH, shellFingerprint } from './platforms/shell-fingerprint'
import { getPlatformDefinition } from './platforms'
import { composeBuildMaps, parseSourceMap } from './source-map'
import { installWorkspacePlugins } from '../test/workspace-plugins'

/**
 * The form of the script a shell loads: `es5` (lowered by the TypeScript
 * compiler) or `stage1` (esbuild's output as it is), chosen per platform by
 * the engine of its shell.
 */

const APP = [
  'class Greeter {',
  '  constructor(name) {',
  '    this.name = name',
  '  }',
  '  say(prefix = "hello") {',
  '    return `${prefix} ${this.name}`',
  '  }',
  '}',
  'globalThis.said = [1, 2].map(n => new Greeter("w" + n).say())',
  '',
].join('\n')

const dirs: string[] = []

const makeProject = (
  source = APP,
  engine?: 'rhino' | 'quickjs',
  platforms: string[] = [],
): string => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wear-form-'))
  dirs.push(dir)
  initProject({ projectDir: dir, appName: 'Form', appId: 'com.example.form' })
  installWorkspacePlugins(dir)
  fs.writeFileSync(path.join(dir, 'app/app.js'), source)
  if (engine !== undefined) {
    const config = loadConfig(dir)
    config.wearos = { ...config.wearos, engine }
    writeConfig(dir, config)
  }
  for (const name of platforms) addPlatform(dir, name)
  return dir
}

/** What the lowering removes: a class, an arrow function, a template literal. */
const NOT_ES5 = /\bclass\b|=>|`/
/** The text without its comments, which may say these words. */
const code = (text: string): string => text.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, '')

const read = (dir: string, file: string): string => fs.readFileSync(path.join(dir, file), 'utf8')
const WATCHOS_APP = 'platforms/watchos/app/app.js'
const WEAROS_APP = 'platforms/wearos/app/src/main/assets/app/app.js'

afterAll(() => {
  for (const dir of dirs) fs.rmSync(dir, { recursive: true, force: true })
})

describe('the form of the script of each shell', () => {
  it('is the lowered one only on Wear OS with Rhino', () => {
    expect(bundleFormOf('watchos')).toBe('stage1')
    expect(bundleFormOf('wearos')).toBe('stage1')
    expect(bundleFormOf('wearos', { wearos: { engine: 'rhino' } })).toBe('es5')
    expect(bundleFormOf('wearos', { wearos: { engine: 'quickjs' } })).toBe('stage1')
    expect(bundleFormOf('watchos', { wearos: { engine: 'rhino' } })).toBe('stage1')
  })

  it('lists each form once, the lowered one first', () => {
    const quickjs = { wearos: { engine: 'quickjs' as const } }
    const rhino = { wearos: { engine: 'rhino' as const } }
    expect(bundleFormsFor(['wearos', 'watchos'], quickjs)).toEqual(['stage1'])
    expect(bundleFormsFor(['wearos', 'watchos'])).toEqual(['stage1'])
    expect(bundleFormsFor(['wearos', 'watchos'], rhino)).toEqual(['es5', 'stage1'])
    expect(bundleFormsFor(['wearos'], rhino)).toEqual(['es5'])
    expect(bundleFormsFor([], quickjs)).toEqual([])
  })

  it('is planned from the platforms a project has added', () => {
    const none = makeProject(APP, 'quickjs')
    expect(projectBundlePlan(none)).toEqual({ formOf: {}, forms: ['es5'], checkForm: 'es5' })
    const wearos = makeProject(APP, 'quickjs', ['wearos'])
    expect(projectBundlePlan(wearos)).toEqual({
      formOf: { wearos: 'stage1' },
      forms: ['stage1'],
      checkForm: 'stage1',
    })
    const both = makeProject(APP, 'quickjs', ['watchos', 'wearos'])
    expect(projectBundlePlan(both)).toEqual({
      formOf: { watchos: 'stage1', wearos: 'stage1' },
      forms: ['stage1'],
      checkForm: 'stage1',
    })
    // A project that does not set wearos.engine.
    expect(projectBundlePlan(makeProject(APP, undefined, ['wearos'])).forms).toEqual(['stage1'])
    // Rhino is the only shell that loads the lowered script, and it is the one the check reads.
    const rhino = makeProject(APP, 'rhino', ['watchos', 'wearos'])
    expect(projectBundlePlan(rhino)).toEqual({
      formOf: { watchos: 'stage1', wearos: 'es5' },
      forms: ['es5', 'stage1'],
      checkForm: 'es5',
    })
  })
})

describe('the stage 1 form of the device bundle', () => {
  it('keeps what the lowering rewrites, and drops the lowering helpers', () => {
    const dir = makeProject()
    const lowered = buildDeviceBundleDetailed(dir, { minify: false }).code
    const stage1 = buildDeviceBundleDetailed(dir, { form: 'stage1', minify: false })
    expect(stage1.form).toBe('stage1')
    expect(code(lowered)).not.toMatch(NOT_ES5)
    expect(stage1.code).toMatch(/Greeter = class/)
    expect(stage1.code).toContain('=>')
    expect(stage1.code).toContain('`')
    expect(lowered).toContain('__wearBuiltin')
    expect(stage1.code).not.toContain('__wearBuiltin')
    expect(stage1.code.length).toBeLessThan(lowered.length)
  })

  it('is minified as ES2017 in a release, and the lowered one as ES5', () => {
    const dir = makeProject()
    const stage1 = buildDeviceBundleDetailed(dir, { form: 'stage1' }).code
    const es5 = buildDeviceBundleDetailed(dir, { form: 'es5' }).code
    expect(stage1).toMatch(/class \w+|=>/)
    expect(code(es5)).not.toMatch(NOT_ES5)
    expect(stage1.length).toBeLessThan(es5.length)
  })

  it('has the maps of a development bundle without the lowering one', () => {
    const dir = makeProject()
    const es5 = buildDeviceBundleDetailed(dir, { dev: true })
    const stage1 = buildDeviceBundleDetailed(dir, { dev: true, form: 'stage1' })
    expect(es5.maps?.lowering).toEqual(expect.any(String))
    expect(stage1.maps).toBeDefined()
    expect(stage1.maps?.lowering).toBeUndefined()
    expect(stage1.contentId).toMatch(/^[0-9a-f]{16}$/)
    expect(stage1.contentId).not.toBe(es5.contentId)
    expect(stage1.code.startsWith(`var __WEAR_BUNDLE_ID__ = "${stage1.contentId}";\n`)).toBe(true)
    expect(stage1.code.slice(stage1.code.indexOf('\n') + 1)).toBe(stage1.stage1)
  })

  it('composes the one map of its text with the lines in front of it', () => {
    const dir = makeProject()
    const stage1 = buildDeviceBundleDetailed(dir, { dev: true, form: 'stage1' })
    const map = composeBuildMaps(stage1.maps!, { lineOffset: BUNDLE_ID_LINES })
    const index = parseSourceMap(map!)!
    const lines = stage1.code.split('\n')
    const line = lines.findIndex(text => text.includes('Greeter = class')) + 1
    expect(line).toBeGreaterThan(BUNDLE_ID_LINES)
    expect(index.lookup(line, 1)).toMatchObject({ source: 'app/app.js', line: 1 })
  })

  it('places an error position of the device through the one map', () => {
    const dir = makeProject()
    const stage1 = buildDeviceBundleDetailed(dir, { dev: true, form: 'stage1' })
    const resolver = createDeviceFrameResolver({ code: stage1.code, maps: stage1.maps! }, dir)
    const lines = stage1.code.split('\n')
    const line = lines.findIndex(text => text.includes('Greeter = class')) + 1
    const column = lines[line - 1].indexOf('Greeter') + 1
    expect(resolver.resolve([{ file: 'app/app.js', line, column }])).toEqual([
      expect.objectContaining({ file: 'app/app.js', line: 1, inProject: true }),
    ])
    // An engine that prints a line only: the first mapping of the line.
    expect(resolver.resolve([{ file: 'app.js', line }])).toEqual([
      expect.objectContaining({ file: 'app/app.js', line: 1 }),
    ])
    expect(resolver.projectFiles().has('app/app.js')).toBe(true)
  })

  it('checks the engines against the script and places the findings in the source', () => {
    const dir = makeProject(
      'class Later {\n  go() {\n    queueMicrotask(() => {})\n  }\n}\nglobalThis.later = new Later()\nglobalThis.re = /x/u\n',
    )
    const build = buildDeviceBundleDetailed(dir, {
      dev: true,
      form: 'stage1',
      engines: ['quickjs'],
      labels: { quickjs: 'QuickJS (Wear OS)' },
    })
    expect(build.engine).toEqual([
      expect.objectContaining({
        level: 'warning',
        file: 'app/app.js',
        line: 3,
        message: expect.stringContaining('QuickJS (Wear OS) has no queueMicrotask'),
      }),
    ])
  })

  it('reports no class the lowering cannot keep, since it does not lower', () => {
    const dir = makeProject('class Day extends Date {}\nglobalThis.day = new Day()\n')
    const lowered = buildDeviceBundleDetailed(dir, { engines: ['quickjs'] })
    const stage1 = buildDeviceBundleDetailed(dir, { form: 'stage1', engines: ['quickjs'] })
    expect(lowered.engine).toEqual([
      expect.objectContaining({
        level: 'warning',
        message: expect.stringContaining('extends Date'),
      }),
    ])
    expect(stage1.engine).toEqual([])
  })
})

describe('wear sync with the forms', () => {
  it('writes the script of stage 1 to watchOS and to Wear OS with QuickJS, the same one', () => {
    const dir = makeProject(APP, 'quickjs', ['watchos', 'wearos'])
    const results = syncProject(dir)
    expect(read(dir, WATCHOS_APP)).toMatch(/class \w+|=>/)
    expect(read(dir, WEAROS_APP)).toBe(read(dir, WATCHOS_APP))
    expect(results.map(result => result.bundleBytes)).toEqual([
      Buffer.byteLength(read(dir, WATCHOS_APP)),
      Buffer.byteLength(read(dir, WEAROS_APP)),
    ])
  })

  it('writes the lowered script to a Rhino shell alone', () => {
    const dir = makeProject(APP, 'rhino', ['watchos', 'wearos'])
    const [watchos, wearos] = syncProject(dir)
    expect(read(dir, WATCHOS_APP)).toMatch(/class \w+|=>/)
    expect(read(dir, WEAROS_APP)).not.toMatch(/\bclass\b|=>|`/)
    expect(wearos.bundleBytes).toBeGreaterThan(watchos.bundleBytes)
  })

  it('writes the script of stage 1 for a Wear OS sync alone, and the check still reads both engines', () => {
    const dir = makeProject(
      'globalThis.found = [1].findLast(n => n)\nglobalThis.t = queueMicrotask\n',
      'quickjs',
      ['watchos', 'wearos'],
    )
    const [result] = syncProject(dir, 'wearos')
    // Only QuickJS is among the engines: findLast exists there, queueMicrotask does not.
    expect(result.engineWarnings).toEqual([
      expect.stringContaining('QuickJS (watchOS, Wear OS) has no queueMicrotask'),
    ])
    expect(read(dir, WEAROS_APP)).toContain('findLast')
  })

  it('reports a class of the lowering only for a project that has a lowered shell', () => {
    const source = 'class Day extends Date {}\nglobalThis.day = new Day()\n'
    const wearosOnly = makeProject(source, 'quickjs', ['wearos'])
    expect(syncProject(wearosOnly)[0].engineWarnings).toEqual([])
    const both = makeProject(source, 'quickjs', ['watchos', 'wearos'])
    expect(syncProject(both)[0].engineWarnings).toEqual([])
    const rhino = makeProject(source, 'rhino', ['watchos', 'wearos'])
    expect(syncProject(rhino)[0].engineWarnings).toEqual([expect.stringContaining('extends Date')])
  })

  it('stops for an engine error found in the checked script, and writes nothing', () => {
    const dir = makeProject('globalThis.re = /x/u\n', 'rhino', ['wearos'])
    expect(() => syncProject(dir)).toThrow(/cannot parse the regular expression/)
    expect(fs.existsSync(path.join(dir, WEAROS_APP))).toBe(false)
    const quickjs = makeProject('globalThis.re = /x/u\n', 'quickjs', ['wearos'])
    expect(() => syncProject(quickjs)).not.toThrow()
  })

  it('checks the script of the form the project loads (wear sync --check)', () => {
    const rhino = makeProject('globalThis.found = [1].findLast(n => n)\n', 'rhino', ['wearos'])
    expect(checkBundle(rhino).warnings).toEqual([
      expect.objectContaining({ message: expect.stringContaining('Rhino (Wear OS) has no') }),
    ])
    const quickjs = makeProject('globalThis.found = [1].findLast(n => n)\n', 'quickjs', ['wearos'])
    expect(checkBundle(quickjs)).toEqual({ errors: [], warnings: [] })
  })

  it('gives the two engines different shell fingerprints', () => {
    const fingerprint = (engine: 'rhino' | 'quickjs'): string => {
      const dir = makeProject(APP, engine, ['wearos'])
      const definition = getPlatformDefinition('wearos')
      const files = definition.generate(platformContext(dir, definition))
      expect(files.some(file => file.path === SHELL_FINGERPRINT_PATH.wearos)).toBe(true)
      return shellFingerprint(files, 'wearos')
    }
    expect(fingerprint('rhino')).not.toBe(fingerprint('quickjs'))
  })
})

describe('the recording form of the script of stage 1', () => {
  it('has no stage-one file, since app.js is that script, and its recorder names QuickJS', () => {
    const dir = makeProject()
    const es5 = recordingForm(buildDeviceBundleDetailed(dir, { dev: true }), dir)
    const stage1 = recordingForm(buildDeviceBundleDetailed(dir, { dev: true, form: 'stage1' }), dir)
    expect(Object.keys(es5.files).sort()).toEqual(['app.js', 'app.js.map', 'app.stage1.js'])
    expect(Object.keys(stage1.files).sort()).toEqual(['app.js', 'app.js.map'])
    expect(stage1.code).toContain('globalThis.__wearRecordForm = "stage1"\n')
    expect(es5.code).not.toContain('__wearRecordForm = ')
    expect(stage1.contentId).not.toBe(es5.contentId)
    const map = JSON.parse(stage1.files['app.js.map']) as {
      sources: string[]
      sourcesContent: string[]
    }
    expect(map.sources).toContain('app/app.js')
    expect(map.sourcesContent.some(text => text?.includes('class Greeter'))).toBe(true)
  })
})
