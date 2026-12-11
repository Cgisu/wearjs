import * as fs from 'fs'
import * as path from 'path'
import * as vm from 'vm'
import { starterAppJs } from '../commands/init'
import { cliVersion } from '../version'
import { stageProject } from '../../../../test-support/stage-project'
import { engineFloorScript } from './engine-floor'
import { launchApp } from './launch'
import { runScenario, runScenarioFiles, SCENARIO_IMPORT_NOTE, settleSnapshots } from './scenarios'

/**
 * Scenario files of the starter app run by the scripted shell on Node. These
 * files hand their definition to the driver directly (`__scenario`); the
 * vocabulary of @wearjs/testing is tested in its own package.
 */

const CONFIG = JSON.stringify({ appId: 'com.example.starter', appName: 'Starter', appDir: 'app' })

let project = ''

beforeAll(() => {
  project = stageProject({
    files: {
      'wear.config.json': CONFIG,
      'app/app.js': starterAppJs,
      // A plugin of a package, which the app itself does not call.
      'package.json': JSON.stringify({
        name: 'starter',
        dependencies: { '@wearjs/plugin-haptics': cliVersion() },
      }),
    },
    packages: ['@wearjs/plugin-haptics'],
  })
})

afterAll(() => fs.rmSync(project, { recursive: true, force: true }))

/** Writes a scenario file of the starter project and returns its path. */
const scenarioFile = (name: string, body: string): string => {
  const file = path.join(project, 'app', `${name}.scenario.js`)
  fs.writeFileSync(file, body)
  return file
}

const define = (definition: string): string =>
  `/* global __scenario */\n__scenario(${definition})\n`

describe('a scenario file of the app', () => {
  it('runs its steps against the app, awaiting each action, and passes', () => {
    const file = scenarioFile(
      'list',
      define(`{
        name: 'the list opens the detail',
        steps: [
          async function (t) {
            t.equal(t.screen().title, 'Workouts')
            await t.select(t.get('list'), 'swim')
            t.equal(t.depth(), 1)
            t.equal(t.get('metric', 'Selected').value, 'swim')
            await t.back()
            t.equal(t.depth(), 0)
          },
        ],
      }`),
    )
    for (const platform of ['watchos', 'wearos'] as const) {
      const result = runScenario(project, file, platform)
      expect({ platform, status: result.status, message: result.message }).toEqual({
        platform,
        status: 'pass',
        message: undefined,
      })
      expect(result.name).toBe('the list opens the detail')
    }
  })

  it('fails with the step, the first difference, the screen and the last calls', () => {
    const file = scenarioFile(
      'wrong',
      define(`{
        name: 'wrong title',
        steps: [function (t) { t.equal(t.screen(), { title: 'Home' }, 'the first screen') }],
      }`),
    )
    const result = runScenario(project, file, 'watchos')
    expect(result.status).toBe('fail')
    expect(result.message).toBe(
      'step 1 of wrong title: the first screen: at .title, "Workouts" is not "Home"',
    )
    expect(result.tree?.split('\n')[0]).toBe('screen "Workouts" depth=0')
    expect(result.calls?.[0]).toMatch(/^Ui\.render /)
  })

  it('prints the screen as text, one node per line, without handler ids or render ids', () => {
    const file = scenarioFile(
      'tree',
      define(`{
        name: 'tree',
        steps: [function (t) { t.note('tree', t.tree()); t.note('texts', t.text()) }],
      }`),
    )
    const result = runScenario(project, file, 'watchos')
    expect(result.status).toBe('pass')
    expect(result.transcript.find(entry => 'tree' in entry)?.tree).toBe(
      [
        'screen "Workouts" depth=0',
        '  metric "Heart rate" value="72" unit="bpm" color="accent"',
        '  progressRing "Daily goal" value=0.65 color="positive"',
        '  list onSelect',
        '    - run "Outdoor Run"',
        '    - swim "Pool Swim"',
      ].join('\n'),
    )
  })

  it('names the candidates on the screen when get finds no node', () => {
    const file = scenarioFile(
      'missing',
      define(`{ name: 'missing', steps: [function (t) { t.get('metric', 'Pace') }] }`),
    )
    expect(runScenario(project, file, 'watchos').message).toBe(
      'step 1 of missing: no metric "Pace" on screen "Workouts" (metric there: "Heart rate")',
    )
  })

  it('fails a step that waits for something no action settles', () => {
    const file = scenarioFile(
      'stuck',
      define(`{
        name: 'stuck',
        steps: [function () { return new Promise(function (resolve) { setTimeout(resolve, 10) }) }],
      }`),
    )
    expect(runScenario(project, file, 'wearos').message).toBe(
      'step 1 of stuck waits for something that no action of t settles: await the actions of t, and t.advance(ms) for time to pass',
    )
  })

  it('reads the virtual clock and the seeded generator, and keeps data across a relaunch', () => {
    const file = scenarioFile(
      'time',
      define(`{
        name: 'time',
        clock: 1000,
        seed: 3,
        steps: [
          function (t) {
            t.note('first', [Date.now(), new Date().getTime(), Math.random()])
            t.keep('random', Math.random())
            return t.advance(500)
          },
          function (t) {
            t.note('second', [Date.now(), t.now()])
            return t.relaunch()
          },
          function (t) {
            t.note('kept', t.kept('random'))
            t.note('after', Math.random())
          },
        ],
      }`),
    )
    const runs = ['watchos', 'wearos'].map(platform =>
      runScenario(project, file, platform as 'watchos'),
    )
    expect(runs.map(run => run.status)).toEqual(['pass', 'pass'])
    const notes = (run: (typeof runs)[0]) =>
      Object.fromEntries(
        run.transcript
          .filter(entry => ['first', 'second', 'kept', 'after'].some(key => key in entry))
          .map(entry => Object.entries(entry)[0]),
      ) as Record<string, unknown>
    const first = notes(runs[0])
    expect((first.first as number[]).slice(0, 2)).toEqual([1000, 1000])
    expect(first.second).toEqual([1500, 1500])
    // The generator goes on after the relaunch, and is the same on each platform.
    expect(first.after).not.toBe(first.kept)
    expect(notes(runs[1])).toEqual(first)
  })

  it('lacks what the engine of the platform lacks', () => {
    const file = scenarioFile(
      'floor',
      define(`{
        name: 'floor',
        steps: [function (t) {
          t.note('library', [typeof Proxy, typeof [].findLast, typeof Promise.any, typeof Intl])
        }],
      }`),
    )
    const library = (platform: 'watchos' | 'wearos') =>
      runScenario(project, file, platform).transcript.find(entry => 'library' in entry)?.library
    expect(library('watchos')).toEqual(['function', 'function', 'function', 'undefined'])
    // Wear OS runs QuickJS unless the project chooses Rhino.
    expect(library('wearos')).toEqual(['function', 'function', 'function', 'undefined'])
    const config = path.join(project, 'wear.config.json')
    fs.writeFileSync(config, JSON.stringify({ ...JSON.parse(CONFIG), wearos: { engine: 'rhino' } }))
    try {
      expect(library('wearos')).toEqual(['undefined', 'undefined', 'undefined', 'undefined'])
    } finally {
      fs.writeFileSync(config, CONFIG)
    }
  })

  it('sends commands of the tools, opens a screen, and lists nodes and requests', () => {
    const file = scenarioFile(
      'tools',
      define(`{
        name: 'tools',
        fetch: { 'https://api.example.com/goal': { status: 200, body: '{"goal":5}' } },
        steps: [
          async function (t) {
            await t.command({ type: 'setState', partial: { heartRate: 80 } })
            t.equal(t.get('metric', 'Heart rate').value, '80')
            t.equal(t.state().heartRate, 80)
            t.equal(t.all('metric').length, 1)
            t.equal(t.all('list')[0].items.length, 2)
            await t.navigate('detail', { workout: 'run' })
            t.equal([t.depth(), t.get('metric', 'Selected').value], [1, 'run'])
            fetch('https://api.example.com/goal')
            await t.advance(0)
            t.equal(t.fetches()[0].url, 'https://api.example.com/goal')
            t.equal(t.store('none'), undefined)
          },
        ],
      }`),
    )
    expect(runScenario(project, file, 'watchos')).toMatchObject({ status: 'pass' })
  })

  it('sets TZ to the time zone the scenario names for the run, and gives it back', () => {
    const zone = process.env.TZ
    // Whether setting TZ moves the zone of this process: in a child process
    // of the test runner it does, in a worker thread (a copy of process.env)
    // it does not.
    process.env.TZ = 'Asia/Tokyo'
    const applies = new Date(0).getHours() === 9
    if (zone === undefined) delete process.env.TZ
    else process.env.TZ = zone
    const hour = new Date(0).getHours()
    const file = scenarioFile(
      'zone',
      define(`{
        name: 'zone',
        timeZone: 'Asia/Tokyo',
        clock: 0,
        steps: [function (t) { t.note('hour', new Date().getHours()) }],
      }`),
    )
    expect(runScenario(project, file, 'watchos').transcript).toContainEqual({
      hour: applies ? 9 : hour,
    })
    expect(process.env.TZ).toBe(zone)
  })

  it('runs the release bundle when the scenario names it', () => {
    const file = scenarioFile(
      'release',
      define(`{ name: 'release', bundle: 'release', steps: [function (t) { t.state() }] }`),
    )
    expect(runScenario(project, file, 'wearos').message).toBe(
      'step 1 of release: t.state() needs a development bundle, whose developer-tools hook reports it; this run has a release bundle',
    )
  })

  it('is skipped on a platform it does not name', () => {
    const file = scenarioFile(
      'only',
      define(`{ name: 'wear os only', platforms: ['wearos'], steps: [] }`),
    )
    expect(runScenario(project, file, 'watchos').status).toBe('skip')
    expect(runScenario(project, file, 'wearos').status).toBe('pass')
  })

  it('stops at an import of a Node module with the bundler error and the reason', () => {
    const file = scenarioFile('node', "import * as fs from 'fs'\nconsole.log(fs)\n")
    const result = runScenario(project, file, 'watchos')
    expect(result.status).toBe('fail')
    expect(result.message).toContain('Could not resolve "fs"')
    expect(result.message).toContain(SCENARIO_IMPORT_NOTE)
  })

  it('says when a file defines no scenario', () => {
    const file = scenarioFile('empty', 'var nothing = 1\n')
    expect(runScenario(project, file, 'watchos').message).toBe(
      'app/empty.scenario.js defines no scenario: it calls scenario() of @wearjs/testing, as in export default scenario({ … })',
    )
  })
})

describe('answers', () => {
  // The starter app makes no plugin call; these scenarios make one through
  // the bridge the app's runtime created.
  const calling = (plugins: string, call: string, extra = ''): string =>
    define(`{
      name: 'calls',
      plugins: ${plugins},
      ${extra}
      steps: [
        function (t) {
          ${call}
          return t.advance(0)
        },
      ],
    }`)

  it('fails a call that the scenario does not answer, and names the key', () => {
    const file = scenarioFile(
      'unanswered',
      calling('{}', "WearWatchosBridge.postMessage('Health.read.1', 'Health', 'read', '{}')"),
    )
    expect(runScenario(project, file, 'watchos').message).toBe(
      "the scenario has no answer for Health.read; add it to `plugins`, for example `'Health.read': ok()`",
    )
  })

  it('answers a plugin whose capability is off as the shell does', () => {
    const file = scenarioFile(
      'off',
      calling(
        '{}',
        "WearAndroidBridge.postMessage('Haptics.play.1', 'Haptics', 'play', '{}')",
        'capabilities: { haptics: false },',
      ),
    )
    const result = runScenario(project, file, 'wearos')
    expect(result.status).toBe('pass')
    expect(result.transcript).toContainEqual({ call: 'Haptics.play' })
  })

  it('refuses a failure written by hand for a plugin of a package', () => {
    const file = scenarioFile(
      'plain',
      calling(
        "{ 'Haptics.play': { fail: ['UNAVAILABLE', 'no motor'] } }",
        "WearWatchosBridge.postMessage('Haptics.play.1', 'Haptics', 'play', '{}')",
      ),
    )
    expect(runScenario(project, file, 'watchos').message).toBe(
      'the answer for Haptics.play: a failure written by hand; Haptics is a plugin of @wearjs/plugin-haptics, so answer it with an entry of its failure table (@wearjs/plugin-haptics/failures)',
    )
  })

  it('lists a failure written by hand for a plugin of the app, and the answers no call used', () => {
    const file = scenarioFile(
      'app-plugin',
      calling(
        "{ 'Vault.open': { fail: ['UNAVAILABLE', 'Vault.open failed: locked'] }, 'Vault.close': { ok: {} } }",
        "WearWatchosBridge.postMessage('Vault.open.1', 'Vault', 'open', '{}')",
      ),
    )
    const result = runScenario(project, file, 'watchos')
    expect(result.status).toBe('pass')
    expect(result.notFromTable).toEqual(['Vault.open'])
    expect(result.unused).toEqual(['Vault.close'])
  })

  it('answers one call per entry of a list, keeps a held call waiting, and answers it later', () => {
    const file = scenarioFile(
      'held',
      define(`{
        name: 'held',
        plugins: {
          'Vault.read': [{ ok: { n: 1 } }, { ok: { n: 2 } }],
          'Vault.wait': { hold: true },
        },
        steps: [
          async function (t) {
            var post = function (id, method) { WearWatchosBridge.postMessage(id, 'Vault', method, '{}') }
            var answers = []
            globalThis.__wearNativeResponse = function (id, data) { answers.push(id + ' ' + data) }
            post('r1', 'read'); post('r2', 'read'); post('r3', 'read'); post('w1', 'wait')
            await t.advance(0)
            t.equal(t.calls('Vault.wait')[0].held, true)
            await t.answer(t.calls('Vault.wait')[0], { ok: { late: true } })
            t.note('answers', answers)
          },
        ],
      }`),
    )
    const result = runScenario(project, file, 'watchos')
    expect(result.status).toBe('pass')
    expect(result.transcript.find(entry => 'answers' in entry)?.answers).toEqual([
      'r1 {"n":1}',
      'r2 {"n":2}',
      'r3 {"n":2}',
      'w1 {"late":true}',
    ])
  })

  it('fails a fetch that the scenario does not answer', () => {
    const file = scenarioFile(
      'fetch',
      define(
        `{ name: 'fetch', steps: [function (t) { fetch('https://api.example.com/x'); return t.advance(0) }] }`,
      ),
    )
    expect(runScenario(project, file, 'watchos').message).toBe(
      'the scenario has no answer for GET https://api.example.com/x; add it to `fetch`, for example `"https://api.example.com/x": { status: 200, body: "{}" }`',
    )
  })
})

describe('snapshots', () => {
  const shot = (): string =>
    scenarioFile('shot', define(`{ name: 'shot', steps: [function (t) { t.snapshot('home') }] }`))
  const stored = (): string => path.join(project, 'app', '__snapshots__', 'shot.scenario.js')

  afterEach(() => fs.rmSync(stored(), { recursive: true, force: true }))

  it('writes a missing one, one file when every platform has the same text', () => {
    const [watchos, wearos] = runScenarioFiles(project, [shot()], {
      platforms: ['watchos', 'wearos'],
    })
    expect([watchos.status, wearos.status]).toEqual(['pass', 'pass'])
    expect(fs.readFileSync(path.join(stored(), 'home.txt'), 'utf8')).toBe(
      `${watchos.snapshots[0].text}\n`,
    )
  })

  it('fails a missing one under CI, and a changed one, and rewrites it with update', () => {
    const file = shot()
    const [missing] = runScenarioFiles(project, [file], { platforms: ['watchos'], ci: true })
    expect(missing.message).toBe(
      'the snapshot "home" is not stored (app/__snapshots__/shot.scenario.js/home.txt), and CI is set: run wear test --update and commit it',
    )
    runScenarioFiles(project, [file], { platforms: ['watchos'] })
    fs.writeFileSync(path.join(stored(), 'home.txt'), 'screen "Old" depth=0\n')
    const [changed] = runScenarioFiles(project, [file], { platforms: ['watchos'] })
    expect(changed.message?.split('\n').slice(0, 3)).toEqual([
      'the snapshot "home" differs from app/__snapshots__/shot.scenario.js/home.txt:',
      '- screen "Old" depth=0',
      '+ screen "Workouts" depth=0',
    ])
    const [updated] = runScenarioFiles(project, [file], { platforms: ['watchos'], update: true })
    expect(updated.status).toBe('pass')
    expect(runScenarioFiles(project, [file], { platforms: ['watchos'] })[0].status).toBe('pass')
  })

  it('stores one file per platform when the texts differ', () => {
    const results = [
      { platform: 'watchos', text: 'screen "A" depth=0' },
      { platform: 'wearos', text: 'screen "B" depth=0' },
    ].map(({ platform, text }) => ({
      file: 'app/shot.scenario.js',
      platform: platform as 'watchos' | 'wearos',
      name: 'shot',
      status: 'pass' as const,
      transcript: [],
      snapshots: [{ name: 'home', text }],
      unused: [],
      notFromTable: [],
    }))
    settleSnapshots(project, results)
    expect(fs.readFileSync(path.join(stored(), 'watchos', 'home.txt'), 'utf8')).toBe(
      'screen "A" depth=0\n',
    )
    expect(fs.readFileSync(path.join(stored(), 'wearos', 'home.txt'), 'utf8')).toBe(
      'screen "B" depth=0\n',
    )
  })
})

describe('dimming', () => {
  const dimmingApp = `import { defineApp, WMetric, WScreen, WText } from '@wearjs/ui'

const app = defineApp({
  state: { dimmed: false, updates: '' },
  restore: true,
  onDim: ({ set }, details) => set({ dimmed: true, updates: details.updates }),
  onWake: ({ set }) => set({ dimmed: false }),
  screens: {
    home: ({ state }) =>
      WScreen({
        title: 'Dim',
        body: [
          WText(state.dimmed ? 'Dimmed ' + state.updates : 'Awake'),
          WMetric({ label: 'HR', value: 72, dimmed: 'placeholder' }),
        ],
      }),
  },
})
app.start()
`
  let dimProject = ''

  beforeAll(() => {
    dimProject = stageProject({
      files: {
        'wear.config.json': JSON.stringify({
          appId: 'com.example.dim',
          appName: 'Dim',
          appDir: 'app',
        }),
        'app/app.js': dimmingApp,
      },
    })
  })

  afterAll(() => fs.rmSync(dimProject, { recursive: true, force: true }))

  it('dims and wakes the app as a shell does, and a relaunch after a dim wakes it once active', () => {
    const file = path.join(dimProject, 'app', 'dim.scenario.js')
    fs.writeFileSync(
      file,
      define(`{
        name: 'dim',
        steps: [
          async function (t) {
            await t.phase('active')
            t.equal(t.text(), ['Awake'])
            // The hint travels in the payload; the renderers apply it.
            t.equal(t.get('metric').dimmed, 'placeholder')
            t.equal(t.tree().split('\\n')[2], '  metric "HR" value="72" dimmed="placeholder"')
            await t.dim()
            t.equal(t.text(), ['Dimmed minute'])
            await t.wake()
            t.equal(t.text(), ['Awake'])
            await t.dim({ updates: 'second' })
            t.equal(t.text(), ['Dimmed second'])
            await t.relaunch()
          },
          async function (t) {
            t.equal(t.text(), ['Dimmed second'])
            await t.phase('active')
            t.equal(t.text(), ['Awake'])
          },
        ],
      }`),
    )
    const runs = ['watchos', 'wearos'].map(platform =>
      runScenario(dimProject, file, platform as 'watchos'),
    )
    expect(runs.map(run => [run.status, run.message])).toEqual([
      ['pass', undefined],
      ['pass', undefined],
    ])
  })
})

describe('open requests', () => {
  const openingApp = `import { defineApp, WScreen, WText } from '@wearjs/ui'

const app = defineApp({
  state: {},
  restore: true,
  screens: {
    home: () => WScreen({ title: 'Home', body: [WText('home')] }),
    run: {
      open: raw => (typeof raw.id === 'string' ? { id: raw.id } : undefined),
      render: ({ params }) => WScreen({ title: 'Run ' + params.id, body: [WText('run')] }),
    },
  },
})
app.start()
`
  let openProject = ''

  beforeAll(() => {
    openProject = stageProject({
      files: {
        'wear.config.json': JSON.stringify({
          appId: 'com.example.open',
          appName: 'Open',
          appDir: 'app',
        }),
        'app/app.js': openingApp,
      },
    })
  })

  afterAll(() => fs.rmSync(openProject, { recursive: true, force: true }))

  it('opens the first start at the screen of the scenario field, and a plain relaunch does not get it again', () => {
    const file = path.join(openProject, 'app', 'open.scenario.js')
    fs.writeFileSync(
      file,
      define(`{
        name: 'open',
        open: { route: 'run', params: { id: 'r1' } },
        steps: [
          async function (t) {
            t.equal(t.screen().title, 'Run r1')
            t.equal(t.depth(), 1)
            await t.back()
            t.equal(t.screen().title, 'Home')
            await t.open({ route: 'run', params: { id: 'r2' } })
            t.equal(t.screen().title, 'Run r2')
            await t.relaunch()
          },
          async function (t) {
            // No snapshot was saved: home, without the request of the first start.
            t.equal(t.screen().title, 'Home')
            t.equal(t.depth(), 0)
          },
        ],
      }`),
    )
    const runs = ['watchos', 'wearos'].map(platform =>
      runScenario(openProject, file, platform as 'watchos'),
    )
    expect(runs.map(run => [run.status, run.message])).toEqual([
      ['pass', undefined],
      ['pass', undefined],
    ])
  })

  it('launches the app with a request and drops one that fails its checks', async () => {
    const t = launchApp(
      { open: { route: 'run', params: { id: 'r3' } } },
      {
        project: openProject,
        platform: 'wearos',
      },
    )
    expect((t.screen() as { title: string }).title).toBe('Run r3')
    await t.open({ route: 'run', params: {} })
    expect((t.screen() as { title: string }).title).toBe('Run r3')
    await t.relaunch({ open: { route: 'run', params: { id: 'r4' } }, late: true })
    expect((t.screen() as { title: string }).title).toBe('Run r4')
    expect(t.depth()).toBe(1)
  })
})

describe('launchApp', () => {
  it('runs the app until it is idle and drives it from this process', async () => {
    const t = launchApp({}, { project, platform: 'wearos' })
    expect(t.platform).toBe('wearos')
    expect((t.screen() as { title: string }).title).toBe('Workouts')
    await t.select(t.get('list'), 'run')
    expect(t.depth()).toBe(1)
    expect(t.state()).toEqual({ heartRate: 72, goal: 0.65 })
    // Reads are values of this process.
    expect(Object.getPrototypeOf(t.get('metric', 'Selected'))).toBe(Object.prototype)
    expect(() => t.equal(t.depth(), 0)).toThrow('1 is not 0')
    expect(() => t.get('button', 'Start')).toThrow(
      'no button "Start" on screen "Workout" (button there: "Done")',
    )
    await t.tap(t.get('button', 'Done'))
    expect(t.depth()).toBe(0)
    await t.relaunch()
    expect(t.renders()).toHaveLength(1)
    expect(() => t.snapshot()).toThrow('t.snapshot(name) stores a file when a scenario file runs')
  })
})

describe('engineFloorScript', () => {
  it('removes the globals, statics and methods an engine lacks, and nothing else', () => {
    const context = vm.createContext({})
    vm.runInContext(engineFloorScript('rhino'), context)
    expect(
      vm.runInContext(
        '[typeof Proxy, typeof Reflect, typeof Promise.any, typeof [].findLast, typeof "".matchAll, typeof [].find]',
        context,
      ),
    ).toEqual(['undefined', 'undefined', 'undefined', 'undefined', 'undefined', 'function'])
    // Not configurable: the language keeps it.
    expect(vm.runInContext('typeof Symbol.asyncIterator', context)).toBe('symbol')
    const quickjs = vm.createContext({})
    vm.runInContext(engineFloorScript('quickjs'), quickjs)
    expect(vm.runInContext('[typeof Proxy, typeof Intl, typeof [].findLast]', quickjs)).toEqual([
      'function',
      'undefined',
      'function',
    ])
  })
})
