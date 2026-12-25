import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'
import { addPlatform } from './commands/add'
import { createDeviceFrameResolver } from './commands/dev-frames'
import { recordingForm } from './commands/dev-record'
import { initProject } from './commands/init'
import {
  buildDeviceBundleDetailed,
  BUNDLE_ID_LINES,
  projectBundlePlan,
  syncProject,
} from './commands/sync'
import { bundleFormOf, bundleFormsFor } from './engine-facts'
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

const makeProject = (source = APP, platforms: string[] = []): string => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wear-form-'))
  dirs.push(dir)
  initProject({ projectDir: dir, appName: 'Form', appId: 'com.example.form' })
  installWorkspacePlugins(dir)
  fs.writeFileSync(path.join(dir, 'app/app.js'), source)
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
  it("is the bundler's output on each platform", () => {
    expect(bundleFormOf('watchos')).toBe('stage1')
    expect(bundleFormOf('wearos')).toBe('stage1')
    expect(bundleFormsFor(['wearos', 'watchos'])).toEqual(['stage1'])
    expect(bundleFormsFor([])).toEqual([])
  })

  it('is planned from the platforms a project has added', () => {
    expect(projectBundlePlan(makeProject())).toEqual({
      formOf: {},
      forms: ['es5'],
      checkForm: 'es5',
    })
    expect(projectBundlePlan(makeProject(APP, ['wearos']))).toEqual({
      formOf: { wearos: 'stage1' },
      forms: ['stage1'],
      checkForm: 'stage1',
    })
    expect(projectBundlePlan(makeProject(APP, ['watchos', 'wearos']))).toEqual({
      formOf: { watchos: 'stage1', wearos: 'stage1' },
      forms: ['stage1'],
      checkForm: 'stage1',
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

describe('wear sync', () => {
  it('writes the same script to each shell', () => {
    const dir = makeProject(APP, ['watchos', 'wearos'])
    const results = syncProject(dir)
    expect(read(dir, WATCHOS_APP)).toMatch(/class \w+|=>/)
    expect(read(dir, WEAROS_APP)).toBe(read(dir, WATCHOS_APP))
    expect(results.map(result => result.bundleBytes)).toEqual([
      Buffer.byteLength(read(dir, WATCHOS_APP)),
      Buffer.byteLength(read(dir, WEAROS_APP)),
    ])
  })

  it('names every added platform in the findings of a sync of one', () => {
    const dir = makeProject(
      'globalThis.found = [1].findLast(n => n)\nglobalThis.t = queueMicrotask\n',
      ['watchos', 'wearos'],
    )
    const [result] = syncProject(dir, 'wearos')
    // findLast exists in QuickJS, queueMicrotask does not.
    expect(result.engineWarnings).toEqual([
      expect.stringContaining('QuickJS (watchOS, Wear OS) has no queueMicrotask'),
    ])
    expect(read(dir, WEAROS_APP)).toContain('findLast')
  })

  it('reports nothing for a class that extends a built-in', () => {
    const source = 'class Day extends Date {}\nglobalThis.day = new Day()\n'
    expect(syncProject(makeProject(source, ['wearos']))[0].engineWarnings).toEqual([])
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
