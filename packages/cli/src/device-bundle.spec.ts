import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'
import { addPlatform } from './commands/add'
import { createDeviceFrameResolver } from './commands/dev-frames'
import { recordingForm } from './commands/dev-record'
import { initProject } from './commands/init'
import { buildDeviceBundleDetailed, BUNDLE_ID_LINES, syncProject } from './commands/sync'
import { offsetMap, parseSourceMap } from './source-map'
import { installWorkspacePlugins } from '../test/workspace-plugins'

/**
 * The script the shells load: the bundler's output, with the classes, arrow
 * functions and template literals of the app, since the engine parses them.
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
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wear-bundle-'))
  dirs.push(dir)
  initProject({ projectDir: dir, appName: 'Bundle', appId: 'com.example.bundle' })
  installWorkspacePlugins(dir)
  fs.writeFileSync(path.join(dir, 'app/app.js'), source)
  for (const name of platforms) addPlatform(dir, name)
  return dir
}

const read = (dir: string, file: string): string => fs.readFileSync(path.join(dir, file), 'utf8')
const WATCHOS_APP = 'platforms/watchos/app/app.js'
const WEAROS_APP = 'platforms/wearos/app/src/main/assets/app/app.js'

afterAll(() => {
  for (const dir of dirs) fs.rmSync(dir, { recursive: true, force: true })
})

describe('the device bundle', () => {
  it('keeps the syntax the engine parses', () => {
    const { code } = buildDeviceBundleDetailed(makeProject(), { minify: false })
    expect(code).toMatch(/Greeter = class/)
    expect(code).toContain('=>')
    expect(code).toContain('`')
  })

  it('keeps it in a release, which is minified', () => {
    const dir = makeProject()
    const { code } = buildDeviceBundleDetailed(dir)
    expect(code).toMatch(/class \w+|=>/)
    expect(code.length).toBeLessThan(buildDeviceBundleDetailed(dir, { minify: false }).code.length)
  })

  it('rewrites syntax newer than ES2017', () => {
    const dir = makeProject('globalThis.size = globalThis.list?.length ?? 0\n')
    expect(buildDeviceBundleDetailed(dir, { minify: false }).code).not.toMatch(/\?\.|\?\?/)
  })

  it('has a map that holds with the line in front of it', () => {
    const dir = makeProject()
    const build = buildDeviceBundleDetailed(dir, { dev: true })
    const map = offsetMap(build.maps!.bundle, BUNDLE_ID_LINES)
    const index = parseSourceMap(map!)!
    const lines = build.code.split('\n')
    const line = lines.findIndex(text => text.includes('Greeter = class')) + 1
    expect(line).toBeGreaterThan(BUNDLE_ID_LINES)
    expect(index.lookup(line, 1)).toMatchObject({ source: 'app/app.js', line: 1 })
  })

  it('places an error position of the device through its map', () => {
    const dir = makeProject()
    const build = buildDeviceBundleDetailed(dir, { dev: true })
    const resolver = createDeviceFrameResolver({ code: build.code, maps: build.maps! }, dir)
    const lines = build.code.split('\n')
    const line = lines.findIndex(text => text.includes('Greeter = class')) + 1
    const column = lines[line - 1].indexOf('Greeter') + 1
    expect(resolver.resolve([{ file: 'app/app.js', line, column }])).toEqual([
      expect.objectContaining({ file: 'app/app.js', line: 1, inProject: true }),
    ])
    // A position without a column: the first mapping of the line.
    expect(resolver.resolve([{ file: 'app.js', line }])).toEqual([
      expect.objectContaining({ file: 'app/app.js', line: 1 }),
    ])
    expect(resolver.projectFiles().has('app/app.js')).toBe(true)
  })

  it('checks the engines against the script and places the findings in the source', () => {
    const dir = makeProject(
      'class Later {\n  go() {\n    queueMicrotask(() => {})\n  }\n}\nglobalThis.later = new Later()\n',
    )
    const build = buildDeviceBundleDetailed(dir, {
      dev: true,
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

describe('the recording form of the script', () => {
  it('is app.js with its map, and carries the sources', () => {
    const dir = makeProject()
    const build = buildDeviceBundleDetailed(dir, { dev: true })
    const form = recordingForm(build, dir)
    expect(Object.keys(form.files).sort()).toEqual(['app.js', 'app.js.map'])
    expect(form.contentId).not.toBe(build.contentId)
    const map = JSON.parse(form.files['app.js.map']) as {
      sources: string[]
      sourcesContent: string[]
    }
    expect(map.sources).toContain('app/app.js')
    expect(map.sourcesContent.some(text => text?.includes('class Greeter'))).toBe(true)
  })
})
