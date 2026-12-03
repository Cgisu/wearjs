import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'
import * as vm from 'vm'
import { initProject } from './commands/init'
import { buildDeviceBundle } from './commands/sync'

/**
 * A release bundle carries none of the developer-tools code: not the hook,
 * not the protocol, not the routes of development events. The runtime
 * packages publish an ES module build under the `module` export condition,
 * which `wear sync` resolves, and the code that only a development build
 * reaches sits behind `__WEAR_DEV__`, which the bundler folds.
 */
const root = path.resolve(__dirname, '../../..')

/** The runtime packages a watch bundle is made of, by their folder. */
const RUNTIME_PACKAGES = [
  'core',
  'wearx',
  'ui',
  ...fs
    .readdirSync(path.join(root, 'packages/plugins'))
    .sort()
    .map(name => `plugins/${name}`),
]

/** Text that only the developer-tools code contains. */
const MARKERS = [
  // The hook's global, and the globals of the device channel.
  '__WEAR_DEVTOOLS__',
  '__wearDevtoolsTransport',
  '__wearDevtoolsCommand',
  // Commands of the protocol: one routed by core, one handled by the UI runtime.
  'emitPluginEvent',
  'requestSnapshot',
  // The JSON conversion of events.
  '[Circular]',
]

/** Text of the CommonJS build that the staged packages offer beside the sources. */
const COMMONJS_MARKER = 'staged CommonJS build'

const readManifest = (dir: string): Record<string, any> =>
  JSON.parse(fs.readFileSync(path.join(root, 'packages', dir, 'package.json'), 'utf8'))

/** A `./dist/esm/…js` path of a manifest as the matching path of the sources. */
const toSource = (file: string): string =>
  file.replace(/^(\.\/)?dist\/esm\//, './src/').replace(/\.js$/, '.ts')

/**
 * Put a package into `node_modules` the way an install does, with its own
 * manifest, except that its ES module paths lead to a copy of its sources and
 * its CommonJS paths to a file that marks the CommonJS build.
 */
function stagePackage(project: string, dir: string): void {
  const manifest = readManifest(dir)
  const target = path.join(project, 'node_modules', manifest.name)
  fs.cpSync(path.join(root, 'packages', dir, 'src'), path.join(target, 'src'), {
    recursive: true,
    filter: source => !/\.(spec|type-test)\.ts$/.test(source),
  })
  fs.writeFileSync(path.join(target, 'commonjs.js'), `exports.marker = '${COMMONJS_MARKER}'\n`)
  const exportsMap: Record<string, Record<string, string>> = {}
  for (const [subpath, conditions] of Object.entries<Record<string, string>>(manifest.exports)) {
    exportsMap[subpath] = { module: toSource(conditions.module), default: './commonjs.js' }
  }
  fs.writeFileSync(
    path.join(target, 'package.json'),
    JSON.stringify({
      name: manifest.name,
      main: './commonjs.js',
      exports: exportsMap,
      sideEffects: Array.isArray(manifest.sideEffects)
        ? manifest.sideEffects.filter((file: string) => file.includes('/esm/')).map(toSource)
        : manifest.sideEffects,
    }),
  )
}

const APP = `
import { defineApp, WScreen, WText, WButton } from '@wearjs/ui'
import { Health } from '@wearjs/plugin-health'
import { Buttons } from '@wearjs/plugin-buttons'

const app = defineApp({
  state: { beats: 0 },
  screens: {
    home: ({ state, set }) =>
      WScreen({
        title: 'Pulse',
        body: [
          WText('beats ' + state.beats),
          WButton({
            label: 'Read',
            onTap: () => {
              Health.readHeartRate().then(reading => set({ beats: reading ? reading.bpm : 0 }))
              Buttons.addListener('press', () => set({ beats: 0 }))
            },
          }),
        ],
      }),
  },
})
app.start()
`

let project: string

beforeAll(() => {
  project = fs.mkdtempSync(path.join(os.tmpdir(), 'wear-release-bundle-'))
  initProject({ projectDir: project, appName: 'Pulse', appId: 'com.example.pulse' })
  fs.writeFileSync(path.join(project, 'app/app.js'), APP)
  for (const dir of ['core', 'wearx', 'ui', 'plugins/health', 'plugins/buttons']) {
    stagePackage(project, dir)
  }
})

afterAll(() => {
  fs.rmSync(project, { recursive: true, force: true })
})

/** Run a bundle the way the browser-less tests of the runtime do: an injected host, no bridge. */
function boot(bundle: string): { titles: string[]; context: Record<string, unknown> } {
  const titles: string[] = []
  const quiet = (): undefined => undefined
  const context: Record<string, unknown> = {
    console: { log: quiet, info: quiet, warn: quiet, debug: quiet, error: quiet },
    setTimeout,
    clearTimeout,
    __WEAR_HOST__: {
      render: (payload: { screen: { title?: string } }) => titles.push(payload.screen.title ?? ''),
      onAction: () => () => undefined,
    },
  }
  context.globalThis = context
  vm.runInNewContext(bundle, context)
  return { titles, context }
}

describe('a release bundle', () => {
  let bundle: string
  beforeAll(() => {
    bundle = buildDeviceBundle(project)
  })

  it('contains no developer-tools code', () => {
    for (const marker of MARKERS) {
      expect({ marker, found: bundle.includes(marker) }).toEqual({ marker, found: false })
    }
  })

  it('is built from the ES module build of the packages', () => {
    expect(bundle).not.toContain(COMMONJS_MARKER)
  })

  it('is still ES5 and runs the app', () => {
    expect(bundle).not.toMatch(/=>/)
    expect(bundle).not.toMatch(/\bclass\s/)
    const { titles, context } = boot(bundle)
    expect(titles).toEqual(['Pulse'])
    expect(context.__WEAR_DEVTOOLS__).toBeUndefined()
  })
})

describe('a development bundle', () => {
  let bundle: string
  beforeAll(() => {
    bundle = buildDeviceBundle(project, { dev: true })
  })

  it('keeps the developer-tools code', () => {
    for (const marker of MARKERS) {
      expect({ marker, found: bundle.includes(marker) }).toEqual({ marker, found: true })
    }
    expect(bundle).not.toContain(COMMONJS_MARKER)
  })

  it('exposes the hook from load and reports the app', () => {
    const { titles, context } = boot(bundle)
    expect(titles).toEqual(['Pulse'])
    const hook = context.__WEAR_DEVTOOLS__ as { buffered(): { type: string }[] }
    expect(hook.buffered().map(event => event.type)).toEqual(
      expect.arrayContaining(['hello', 'navigation', 'state', 'render']),
    )
  })
})

describe('the manifests of the runtime packages', () => {
  it.each(RUNTIME_PACKAGES)('%s offers its ES module build under the module condition', dir => {
    const manifest = readManifest(dir)
    expect(manifest.module).toBe(manifest.main.replace(/^dist\//, 'dist/esm/'))
    for (const [subpath, conditions] of Object.entries<Record<string, string>>(manifest.exports)) {
      // `types` first, `default` last; Node never selects `module`.
      expect({ subpath, keys: Object.keys(conditions) }).toEqual({
        subpath,
        keys: ['types', 'module', 'default'],
      })
      expect(conditions.module).toBe(conditions.default.replace(/^\.\/dist\//, './dist/esm/'))
      expect(fs.existsSync(path.join(root, 'packages', dir, toSource(conditions.module)))).toBe(
        true,
      )
    }
    expect(manifest.scripts.build).toBe('tsc -p tsconfig.json && tsc -p tsconfig.esm.json')
    const esm = JSON.parse(
      fs.readFileSync(path.join(root, 'packages', dir, 'tsconfig.esm.json'), 'utf8'),
    )
    expect(esm.compilerOptions).toEqual(
      expect.objectContaining({ outDir: 'dist/esm', module: 'esnext', declaration: false }),
    )
  })

  it.each(RUNTIME_PACKAGES)('%s lists the modules that run code at load', dir => {
    const manifest = readManifest(dir)
    if (dir === 'core') {
      // In a development build the hook attaches and the event route is installed at load.
      expect(manifest.sideEffects).toEqual([
        './dist/dev-events.js',
        './dist/devtools/hook.js',
        './dist/esm/dev-events.js',
        './dist/esm/devtools/hook.js',
      ])
    } else {
      expect(manifest.sideEffects).toBe(false)
    }
  })
})
