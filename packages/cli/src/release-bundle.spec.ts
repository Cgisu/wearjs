import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'
import * as vm from 'vm'
import { recordingForm } from './commands/dev-record'
import { initProject } from './commands/init'
import { buildDeviceBundle, buildDeviceBundleDetailed } from './commands/sync'
import { makeBootstrapJs } from './platforms/shell-bootstrap'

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
  // The answers the tools give to plugin calls: their commands and events.
  'setPluginAnswer',
  'clearPluginAnswers',
  'requestFailures',
  'pluginAnswers',
  'failureTables',
  // The JSON conversion of events.
  '[Circular]',
  // The trace of the app's fetch calls.
  'TOO_MANY_REDIRECTS',
  'proxy-authorization',
]

/**
 * Text that only the recorder of `wear dev --record` contains
 * (testing/trace.js and testing/recorder.js): the dev server puts it in
 * front of a development bundle, and no build of the CLI does.
 */
const RECORDER_MARKERS = ['__wearRecorder', '__wearTrace', 'virtualDate']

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

/** The development holder of open requests (`dev-open.ts` of @wearjs/core), which the app uses. */
const DEV_OPEN = /function (listenDevOpen|takeDevOpen)\b/

describe('a release bundle', () => {
  let bundle: string
  /** The release bundle of each form: the script QuickJS loads, and the one lowered for Rhino. */
  const forms: Partial<Record<'stage1' | 'es5', string>> = {}
  const releaseBundle = (form: 'stage1' | 'es5'): string =>
    (forms[form] ??= buildDeviceBundle(project, { form }))
  beforeAll(() => {
    bundle = buildDeviceBundle(project)
  })

  it('is the ES5 form by default', () => {
    expect(bundle).toBe(releaseBundle('es5'))
  })

  it.each(['stage1', 'es5'] as const)('contains no developer-tools code (%s)', form => {
    const text = releaseBundle(form)
    for (const marker of MARKERS) {
      expect({ marker, found: text.includes(marker) }).toEqual({ marker, found: false })
    }
  })

  it('is built from the ES module build of the packages', () => {
    expect(bundle).not.toContain(COMMONJS_MARKER)
  })

  it.each(['stage1', 'es5'] as const)('holds no development holder of open requests (%s)', form => {
    expect(releaseBundle(form)).not.toMatch(DEV_OPEN)
  })

  it('holds no text of the recorder, and no recording is made of it', () => {
    for (const marker of RECORDER_MARKERS) {
      expect({ marker, found: bundle.includes(marker) }).toEqual({ marker, found: false })
    }
    expect(() => recordingForm(buildDeviceBundleDetailed(project), project)).toThrow(
      'a recording needs a development build',
    )
  })

  it('is still ES5 and runs the app', () => {
    expect(bundle).not.toMatch(/=>/)
    expect(bundle).not.toMatch(/\bclass\s/)
    const { titles, context } = boot(bundle)
    expect(titles).toEqual(['Pulse'])
    expect(context.__WEAR_DEVTOOLS__).toBeUndefined()
  })
})

describe('the release bundle of an app without a store', () => {
  it('builds without @wearjs/wearx installed, so it holds none of its code', () => {
    // The UI runtime reaches state through the slot of @wearjs/core only.
    const plain = fs.mkdtempSync(path.join(os.tmpdir(), 'wear-no-store-'))
    try {
      initProject({ projectDir: plain, appName: 'Plain', appId: 'com.example.plain' })
      for (const dir of ['core', 'ui']) stagePackage(plain, dir)
      expect(fs.existsSync(path.join(plain, 'node_modules/@wearjs/wearx'))).toBe(false)
      const bundle = buildDeviceBundle(plain)
      expect(bundle).toContain('__WEAR_STATE__')
      expect(boot(bundle).titles.length).toBeGreaterThan(0)
    } finally {
      fs.rmSync(plain, { recursive: true, force: true })
    }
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
    expect(bundle).toMatch(DEV_OPEN)
  })

  it('keeps the developer-tools code in the form QuickJS loads', () => {
    const stage1 = buildDeviceBundle(project, { dev: true, form: 'stage1' })
    for (const marker of MARKERS) {
      expect({ marker, found: stage1.includes(marker) }).toEqual({ marker, found: true })
    }
    expect(stage1).toMatch(DEV_OPEN)
  })

  it('holds the recorder only in the form that wear dev --record sends', () => {
    for (const marker of RECORDER_MARKERS) {
      expect({ marker, found: bundle.includes(marker) }).toEqual({ marker, found: false })
    }
    const form = recordingForm(buildDeviceBundleDetailed(project, { dev: true }), project)
    for (const marker of RECORDER_MARKERS) {
      expect({ marker, found: form.code.includes(marker) }).toEqual({ marker, found: true })
    }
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

/**
 * The development fallback of each built-in plugin, by the plugin's folder:
 * the API the plugin exports, the fallback's class, and text that only the
 * fallback has (a string or a property name, which minifying keeps).
 */
const FALLBACKS: Record<string, { api: string; fallback: string; text: string }> = {
  attestation: { api: 'Attestation', fallback: 'DevAttestation', text: 'ZGV2LWF0dGVzdGF0aW9u' },
  buttons: { api: 'Buttons', fallback: 'DevButtons', text: 'this.buttons' },
  haptics: { api: 'Haptics', fallback: 'DevHaptics', text: 'this.played' },
  health: { api: 'Health', fallback: 'DevHealth', text: 'lastWorkoutSaved' },
  location: { api: 'Location', fallback: 'DevLocation', text: 'requireGranted' },
  motion: { api: 'Motion', fallback: 'DevMotion', text: 'this.running' },
  notifications: { api: 'Notifications', fallback: 'DevNotifications', text: 'dev-push-token' },
  'phone-link': { api: 'PhoneLink', fallback: 'DevPhoneLink', text: 'transferred' },
  'secure-storage': {
    api: 'SecureStorage',
    fallback: 'DevSecureStorage',
    text: 'this.values.forEach',
  },
  sessions: { api: 'Sessions', fallback: 'DevSessions', text: 'this.finish' },
  'sign-in': { api: 'SignIn', fallback: 'DevSignIn', text: 'dev-authorization-code' },
  speech: { api: 'Speech', fallback: 'DevSpeech', text: 'msPerCharacter' },
  storage: { api: 'Storage', fallback: 'DevStorage', text: 'this.values' },
}

/** Text of the Health fallback's own failure table. */
const FALLBACK_TABLE_TEXT = 'Health.pauseWorkout failed: no workout is running'

/** The fixture of a plugin package outside the built-in table, a CommonJS package. */
const THIRD_PARTY = path.join(root, '.github/fixtures/third-party-plugin')

/** The development fallback of the fixture, as the bundler writes it unminified and minified. */
const THIRD_PARTY_FALLBACK = /say:\s*async/

/** An app that uses every built-in plugin and the fixture's plugin. */
const EVERY_PLUGIN_APP = [
  ...Object.entries(FALLBACKS).map(
    ([dir, { api }]) => `import { ${api} } from '@wearjs/plugin-${dir}'`,
  ),
  `import { Echo } from 'wear-plugin-echo'`,
  `import { defineApp, WScreen, WButton } from '@wearjs/ui'`,
  `const plugins = [${Object.values(FALLBACKS)
    .map(({ api }) => api)
    .join(', ')}, Echo]`,
  `globalThis.plugins = plugins`,
  `defineApp({ state: {}, screens: { home: () => WScreen({ title: 'Every plugin', body: [WButton({ label: 'Say', onTap: () => Echo.say({ text: 'hi' }) })] }) } }).start()`,
].join('\n')

/**
 * A release bundle leaves out the plugins' development fallbacks: each
 * plugin writes its `dev` entry under a `__WEAR_DEV__` condition, which the
 * bundler folds to false in a release bundle, and then drops the fallback's
 * code, which nothing else uses. A development bundle and the packages under
 * Node, where `__WEAR_DEV__` is not defined, keep them.
 */
describe("the plugins' development fallbacks", () => {
  let everyPlugin: string
  let entry: string
  beforeAll(() => {
    everyPlugin = fs.mkdtempSync(path.join(os.tmpdir(), 'wear-release-fallbacks-'))
    initProject({ projectDir: everyPlugin, appName: 'Every', appId: 'com.example.every' })
    for (const dir of RUNTIME_PACKAGES) stagePackage(everyPlugin, dir)
    fs.cpSync(THIRD_PARTY, path.join(everyPlugin, 'node_modules/wear-plugin-echo'), {
      recursive: true,
    })
    entry = path.join(everyPlugin, 'app/app.js')
    fs.writeFileSync(entry, EVERY_PLUGIN_APP)
  })

  afterAll(() => {
    fs.rmSync(everyPlugin, { recursive: true, force: true })
  })

  it('are listed for every built-in plugin', () => {
    expect(Object.keys(FALLBACKS).sort()).toEqual(
      RUNTIME_PACKAGES.filter(dir => dir.startsWith('plugins/'))
        .map(dir => dir.slice('plugins/'.length))
        .sort(),
    )
  })

  it.each(['stage1', 'es5'] as const)(
    'are not in a release bundle (%s), nor the fallback table of Health',
    form => {
      const bundle = buildDeviceBundle(everyPlugin, { entry, form })
      for (const { text } of Object.values(FALLBACKS)) {
        expect({ text, found: bundle.includes(text) }).toEqual({ text, found: false })
      }
      expect(bundle).not.toContain(FALLBACK_TABLE_TEXT)
      expect(bundle).not.toMatch(THIRD_PARTY_FALLBACK)
      // The watch implementations are there.
      expect(bundle).toContain('"SecureStorage"')
      expect(bundle).toContain('"Echo"')
    },
  )

  it('leave no class behind in an unminified release bundle', () => {
    const bundle = buildDeviceBundle(everyPlugin, { entry, form: 'stage1', minify: false })
    for (const { fallback } of Object.values(FALLBACKS)) {
      const declared = new RegExp(`\\b(class ${fallback}\\b|${fallback} = class\\b)`)
      expect({ fallback, declared: declared.test(bundle) }).toEqual({
        fallback,
        declared: false,
      })
    }
  })

  it('are in a development bundle, with their text and classes', () => {
    const bundle = buildDeviceBundle(everyPlugin, { entry, form: 'stage1', dev: true })
    for (const { fallback, text } of Object.values(FALLBACKS)) {
      expect({
        fallback,
        found: bundle.includes(text) && bundle.includes(`${fallback} = class`),
      }).toEqual({ fallback, found: true })
    }
    expect(bundle).toContain(FALLBACK_TABLE_TEXT)
    expect(bundle).toMatch(THIRD_PARTY_FALLBACK)
  })

  it('answer in a development bundle without a watch, and a release bundle on a watch uses the bridge', async () => {
    const quiet = (): undefined => undefined
    const run = (bundle: string, extra: Record<string, unknown>): Record<string, any> => {
      const context: Record<string, any> = {
        console: { log: quiet, info: quiet, warn: quiet, debug: quiet, error: quiet },
        setTimeout,
        clearTimeout,
        __WEAR_HOST__: { render: quiet, onAction: () => () => undefined },
        ...extra,
      }
      context.globalThis = context
      vm.runInNewContext(bundle, context)
      return context
    }

    const development = run(
      buildDeviceBundle(everyPlugin, { entry, form: 'stage1', dev: true }),
      {},
    )
    const storage = development.plugins[Object.keys(FALLBACKS).indexOf('storage')]
    await storage.set({ key: 'k', value: 'v' })
    expect(await storage.get({ key: 'k' })).toEqual({ value: 'v' })
    expect(await development.plugins.at(-1).say({ text: 'hi' })).toEqual({ text: 'hi' })

    const posted: string[] = []
    run(buildDeviceBundle(everyPlugin, { entry }), {
      WearWatchosBridge: {
        version: 2,
        postMessage: (_id: string, plugin: string, method: string) =>
          posted.push(`${plugin}.${method}`),
      },
    })
      .plugins.at(-1)
      .say({ text: 'hi' })
    expect(posted).toContain('Echo.say')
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
      // In a development build the hook attaches, and the event route and the
      // handlers of the tools' answers are installed, at load.
      expect(manifest.sideEffects).toEqual([
        './dist/dev-events.js',
        './dist/devtools/answers.js',
        './dist/devtools/hook.js',
        './dist/esm/dev-events.js',
        './dist/esm/devtools/answers.js',
        './dist/esm/devtools/hook.js',
      ])
    } else {
      expect(manifest.sideEffects).toBe(false)
    }
  })
})

/**
 * A plugin call that the developer tools answer, on a watch: the app below
 * reads the heart rate when the test asks and keeps what the call settled
 * with. The tools' commands arrive the way a shell hands them over, through
 * `__wearDevtoolsCommand`.
 */
const ANSWERED_APP = `
import { Health } from '@wearjs/plugin-health'

globalThis.settled = []
globalThis.readNow = () =>
  Health.readHeartRate().then(
    () => globalThis.settled.push('ok'),
    error => globalThis.settled.push(error.code + ': ' + error.message),
  )
globalThis.askNow = () =>
  Health.requestPermissions({ read: ['heartRate'] }).then(
    status => globalThis.settled.push('heartRate ' + status.heartRate),
    error => globalThis.settled.push(error.code + ': ' + error.message),
  )
`

/** Text of the Health plugin's failure table that no other code of the plugin has. */
const TABLE_TEXT = 'this watch cannot measure heart rate'

interface AnyEvent {
  type: string
  [key: string]: any
}

describe("the tools' answers to plugin calls", () => {
  let entry: string
  beforeAll(() => {
    entry = path.join(project, 'app/answered.js')
    fs.writeFileSync(entry, ANSWERED_APP)
  })

  it('leave no failure table and none of their code in a release bundle', () => {
    const bundle = buildDeviceBundle(project, { entry })
    expect(bundle).not.toContain(TABLE_TEXT)
    expect(bundle).not.toContain('setPluginAnswer')
    expect(bundle).not.toContain('is not raised on')
  })

  it('answer a call in a development bundle on a watch, before it reaches the shell', async () => {
    const bundle = buildDeviceBundle(project, { dev: true, entry })
    expect(bundle).toContain(TABLE_TEXT)
    const posted: string[] = []
    const quiet = (): undefined => undefined
    const context: Record<string, any> = {
      console: { log: quiet, info: quiet, warn: quiet, debug: quiet, error: quiet },
      setTimeout,
      clearTimeout,
      WearWatchosBridge: {
        version: 2,
        postMessage: (_id: string, plugin: string, method: string) =>
          posted.push(`${plugin}.${method}`),
      },
      __wearDevtoolsTransport: { post: quiet },
    }
    context.globalThis = context
    vm.runInNewContext(bundle, context)
    const events: AnyEvent[] = []
    context.__WEAR_DEVTOOLS__.subscribe((event: AnyEvent) => events.push(event))
    const command = (value: object): void => context.__wearDevtoolsCommand(JSON.stringify(value))
    const answers = (): AnyEvent | undefined =>
      events.filter(event => event.type === 'pluginAnswers').pop()

    command({ type: 'requestFailures' })
    const tables = events.find(event => event.type === 'failureTables')
    expect(tables).toMatchObject({ platform: 'watchos', plugins: ['Health'] })
    expect(tables?.tables.map((table: { plugin: string }) => table.plugin)).toEqual(['Health'])

    // Only the Wear OS shell raises this one.
    command({
      type: 'setPluginAnswer',
      plugin: 'Health',
      method: 'readHeartRate',
      answer: { kind: 'failure', failure: 'noHeartRateSensor' },
    })
    expect(answers()?.refused).toBe('Health.noHeartRateSensor is not raised on watchOS.')

    command({
      type: 'setPluginAnswer',
      plugin: 'Health',
      method: 'readHeartRate',
      answer: {
        kind: 'failure',
        failure: 'readHeartRateFailed',
        params: { reason: 'sensor busy' },
      },
    })
    expect(answers()?.answers).toHaveLength(1)

    await context.readNow()
    expect(context.settled).toEqual(['NATIVE_ERROR: Health.readHeartRate failed: sensor busy'])
    expect(posted).not.toContain('Health.readHeartRate')
    expect(events.filter(event => event.type === 'bridge').pop()).toMatchObject({
      phase: 'response',
      code: 'NATIVE_ERROR',
      simulated: true,
    })

    // The answer was for the next call only.
    void context.readNow()
    expect(posted).toContain('Health.readHeartRate')
  })

  it('resolve a permission request as the Wear OS shell answers a denial, in a development bundle', async () => {
    const bundle = buildDeviceBundle(project, { dev: true, entry })
    const posted: string[] = []
    const quiet = (): undefined => undefined
    const context: Record<string, any> = {
      console: { log: quiet, info: quiet, warn: quiet, debug: quiet, error: quiet },
      setTimeout,
      clearTimeout,
      WearAndroidBridge: {
        version: 2,
        postMessage: (_id: string, plugin: string, method: string) =>
          posted.push(`${plugin}.${method}`),
      },
      __wearDevtoolsTransport: { post: quiet },
    }
    context.globalThis = context
    vm.runInNewContext(bundle, context)
    const events: AnyEvent[] = []
    context.__WEAR_DEVTOOLS__.subscribe((event: AnyEvent) => events.push(event))
    context.__wearDevtoolsCommand(
      JSON.stringify({
        type: 'setPluginAnswer',
        plugin: 'Health',
        method: 'requestPermissions',
        answer: { kind: 'permissionsDenied' },
      }),
    )
    expect(events.filter(event => event.type === 'pluginAnswers').pop()?.refused).toBeUndefined()

    await context.askNow()
    // The plugin reads the shell's denial as it reads the shell's answer.
    expect(context.settled).toEqual(['heartRate denied'])
    expect(posted).not.toContain('Health.requestPermissions')
    expect(events.filter(event => event.type === 'bridge').pop()).toMatchObject({
      phase: 'response',
      data: { granted: [], daily: [] },
      simulated: true,
    })
  })
})

/**
 * The app's fetch calls in a development bundle on a watch: the bundle, lowered
 * to ES5, runs after the shell's bootstrap.js, whose fetch goes to the shell
 * through `__wearHost` and settles through `__wearFetchDone`. The hook lists
 * each call from the script's side, with no change to the shell.
 */
const FETCHING_APP = `
import { defineApp, WScreen, WText } from '@wearjs/ui'

globalThis.outcomes = []
globalThis.load = url =>
  fetch(url, { headers: { Authorization: 'Bearer secret', Accept: 'application/json' } }).then(
    response => response.text().then(text => globalThis.outcomes.push(response.status + ' ' + text)),
    error => globalThis.outcomes.push('rejected: ' + error.message),
  )
defineApp({ state: {}, screens: { home: () => WScreen({ title: 'Data', body: [WText('-')] }) } }).start()
`

describe('fetch in a development bundle on a watch', () => {
  it('lists each call with its status, or with the refusal the shell gave', async () => {
    const entry = path.join(project, 'app/fetching.js')
    fs.writeFileSync(entry, FETCHING_APP)
    const bundle = buildDeviceBundle(project, { dev: true, entry })
    expect(bundle).not.toMatch(/=>/)
    const requests: { id: number; url: string }[] = []
    const quiet = (): undefined => undefined
    const context: Record<string, any> = {
      __wearHost: (op: string, payload: string) => {
        if (op === 'fetch') requests.push(JSON.parse(payload))
      },
      __wearDevtoolsTransport: { post: quiet },
    }
    context.globalThis = context
    vm.runInNewContext(makeBootstrapJs('wearos'), context)
    vm.runInNewContext(bundle, context)
    const events: AnyEvent[] = []
    context.__WEAR_DEVTOOLS__.subscribe((event: AnyEvent) => {
      if (event.type === 'request') events.push(event)
    })
    const flush = (): Promise<void> => new Promise(resolve => setImmediate(resolve))

    const first = context.load('https://api.example.com/items?page=2')
    context.__wearFetchDone(requests[0].id, 200, '{"items":[]}', '')
    await first
    await flush()
    const second = context.load('https://evil.test/')
    context.__wearFetchDone(
      requests[1].id,
      0,
      '',
      'blocked by network policy: host evil.test is not in network.allow',
    )
    await second
    await flush()

    expect(context.outcomes).toEqual([
      '200 {"items":[]}',
      'rejected: blocked by network policy: host evil.test is not in network.allow',
    ])
    expect(requests[0]).toMatchObject({
      url: 'https://api.example.com/items?page=2',
      method: 'GET',
      headers: { Authorization: 'Bearer secret', Accept: 'application/json' },
    })
    const shown = events.map(event => {
      const { at, durationMs, ...rest } = event
      expect(typeof at).toBe('number')
      if (rest.phase === 'response') expect(typeof durationMs).toBe('number')
      return rest
    })
    expect(shown).toEqual([
      {
        type: 'request',
        phase: 'request',
        id: 1,
        method: 'GET',
        url: 'https://api.example.com/items?page=2',
        headers: { Authorization: '[redacted]', Accept: 'application/json' },
      },
      {
        type: 'request',
        phase: 'response',
        id: 1,
        method: 'GET',
        url: 'https://api.example.com/items?page=2',
        status: 200,
        responseBytes: 12,
      },
      {
        type: 'request',
        phase: 'request',
        id: 2,
        method: 'GET',
        url: 'https://evil.test/',
        headers: { Authorization: '[redacted]', Accept: 'application/json' },
      },
      {
        type: 'request',
        phase: 'response',
        id: 2,
        method: 'GET',
        url: 'https://evil.test/',
        error: 'blocked by network policy: host evil.test is not in network.allow',
        code: 'BLOCKED',
        refused: 'host evil.test is not in network.allow',
      },
    ])
  })
})
